// Voice notes: recording in the browser, conversion for the AI, and encrypted on-device storage.
//
// Audio clips are kept in IndexedDB (localStorage is far too small), encrypted with the same
// AES-GCM key as the chat history. Chat messages only store the clip's id.

const DB_NAME = 'agenticmatch-audio';
const STORE = 'clips';
export const MAX_SECONDS = 60;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
  });
}

/** Stores a Blob under `id`, encrypted with `key` (CryptoKey) when available. */
export async function saveClip(id, blob, key) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let record = { type: blob.type, plain: bytes };
  if (key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
    record = { type: blob.type, iv, ct };
  }
  await tx('readwrite', (s) => s.put(record, id));
}

export async function loadClip(id, key) {
  const rec = await tx('readonly', (s) => s.get(id));
  if (!rec) return null;
  if (rec.plain) return new Blob([rec.plain], { type: rec.type });
  if (!key) return null;
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, key, rec.ct);
  return new Blob([bytes], { type: rec.type });
}

/** Re-encrypts every clip whose id starts with `prefix` after a key rotation. */
export async function reencryptAll(prefix, oldKey, newKey) {
  const keys = (await tx('readonly', (s) => s.getAllKeys())).filter((k) => String(k).startsWith(prefix));
  for (const id of keys) {
    const blob = await loadClip(id, oldKey).catch(() => null);
    if (blob) await saveClip(id, blob, newKey);
  }
}

/** Deletes every clip whose id starts with `prefix` (one vault's clips). */
export async function clearClips(prefix) {
  const keys = (await tx('readonly', (s) => s.getAllKeys())).filter((k) => String(k).startsWith(prefix));
  await tx('readwrite', (s) => keys.forEach((k) => s.delete(k)));
}

// ---------------------------------------------------------------- recording

function pickMime() {
  const options = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
  return options.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
}

export const recordingSupported = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

/**
 * Starts recording. Returns { stop(): Promise<{ blob, seconds }>, cancel(), elapsed() }.
 * Stops automatically at MAX_SECONDS (calling onLimit).
 */
export async function startRecording({ onLimit } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mimeType = pickMime();
  const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 24000 });
  const chunks = [];
  const started = Date.now();
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve) => {
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: rec.mimeType || mimeType || 'audio/webm' }));
    };
  });
  rec.start(250);
  const limit = setTimeout(() => onLimit?.(), MAX_SECONDS * 1000);
  return {
    elapsed: () => (Date.now() - started) / 1000,
    async stop() {
      clearTimeout(limit);
      if (rec.state !== 'inactive') rec.stop();
      const blob = await done;
      return { blob, seconds: Math.min(MAX_SECONDS, Math.round((Date.now() - started) / 1000)) };
    },
    cancel() {
      clearTimeout(limit);
      chunks.length = 0;
      if (rec.state !== 'inactive') rec.stop();
    },
  };
}

// ---------------------------------------------------------------- conversion for the AI

/**
 * Converts any recorded clip to 16 kHz mono 16-bit WAV, which the AI accepts from every
 * browser (Chrome records WebM, Safari MP4). Returns base64 without the data: prefix.
 */
export async function toWav16kBase64(blob) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close?.();
  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  const pcm = rendered.getChannelData(0);
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length * 2, true);
  w(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export const fmtDuration = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
