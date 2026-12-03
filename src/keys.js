// Chat keys: one random 256-bit key per account ("vault"), created on the device.
//
// - Kept in IndexedDB as a CryptoKey (not in localStorage next to the data it protects).
// - Never sent to the server in readable form. For a new device, the server only holds copies
//   "wrapped" (encrypted) with either a recovery code the user saved (160 random bits) or a key
//   derived from a wallet signature. The server never sees the code or the signature.
// - From it we derive: the AES-GCM key that encrypts chats, sync records and follow-ups, and an
//   HMAC key that turns names ("chat:zara") into opaque record ids, so the server can't even tell
//   which companion a record is about.

const DB = 'agenticmatch-keys';
const STORE = 'keys';
const enc = new TextEncoder();

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbOp(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}

export const b64 = (bytes) => {
  let s = '';
  const u = new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
};
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** Builds the working keys from raw key bytes. Only `master` (used for wrapping) is extractable. */
async function deriveSet(raw) {
  const master = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const names = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('agenticmatch'), info: enc.encode('record names v1') },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
  // A non-extractable copy for decrypting (also what the service worker uses).
  const aes = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const fp = hex(await crypto.subtle.digest('SHA-256', raw)).toUpperCase().match(/.{4}/g).slice(0, 8).join(':');
  return { master, names, aes, fp };
}

/** Loads (or creates, or migrates from a legacy raw key) the key set of a vault. */
export async function loadKeys(vaultId, legacyRawB64 = null) {
  let set = await idbOp('readonly', (s) => s.get(`vault:${vaultId}`)).catch(() => null);
  if (set?.master) return set;
  const raw = legacyRawB64 ? unb64(legacyRawB64) : crypto.getRandomValues(new Uint8Array(32));
  set = await deriveSet(raw);
  raw.fill(0);
  await idbOp('readwrite', (s) => s.put(set, `vault:${vaultId}`));
  return set;
}

/** Replaces a vault's key (e.g. adopting the account key on a new device, or rotating). */
export async function setKeys(vaultId, rawBytes) {
  const set = await deriveSet(rawBytes);
  await idbOp('readwrite', (s) => s.put(set, `vault:${vaultId}`));
  return set;
}

/** Builds a key set without storing it (to test a recovered key, or when storage is unavailable). */
export const setKeysTemp = (rawBytes) => deriveSet(rawBytes);

export async function deleteKeys(vaultId) {
  await idbOp('readwrite', (s) => s.delete(`vault:${vaultId}`)).catch(() => {});
}

/**
 * Lets the service worker decrypt follow-ups for this server account id (non-extractable key).
 */
export async function shareWithServiceWorker(accountId, set) {
  if (!accountId) return;
  await idbOp('readwrite', (s) => s.put({ aes: set.aes }, `push:${accountId}`)).catch(() => {});
}

export const newRawKey = () => crypto.getRandomValues(new Uint8Array(32));
export const exportRaw = async (set) => new Uint8Array(await crypto.subtle.exportKey('raw', set.master));

// ---------------------------------------------------------------- encryption helpers

/** AES-GCM with associated data (binds a ciphertext to where it belongs). Returns base64(iv|ct). */
export async function seal(key, plaintext, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, data));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64(out);
}

export async function open(key, sealed, aad) {
  const all = unb64(sealed);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: enc.encode(aad) }, key, all.subarray(12)));
}

export const openText = async (key, sealed, aad) => new TextDecoder().decode(await open(key, sealed, aad));

/** Opaque, stable id for a name, e.g. recordId(set, 'chat:zara') -> 64 hex chars. */
export async function recordId(set, name, bytes = 32) {
  return hex(await crypto.subtle.sign('HMAC', set.names, enc.encode(name))).slice(0, bytes * 2);
}

// ---------------------------------------------------------------- recovery codes & wrapping

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 160 random bits as 32 Crockford base32 characters in groups of 4. */
export function newRecoveryCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g).join('-');
}

/** Normalises what the user typed (case, dashes, look-alike letters). Null if malformed. */
export function parseRecoveryCode(input) {
  const s = String(input || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(s)) return null;
  return s;
}

async function wrappingKey(secretBytes, accountId, purpose) {
  const base = await crypto.subtle.importKey('raw', secretBytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(`agenticmatch:${accountId}`), info: enc.encode(`${purpose} v1`) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function wrapWithCode(set, code, accountId) {
  const k = await wrappingKey(enc.encode(parseRecoveryCode(code)), accountId, 'recovery');
  return 'v1.' + (await seal(k, await exportRaw(set), `wrap:${accountId}`));
}

export async function unwrapWithCode(wrapped, code, accountId) {
  const norm = parseRecoveryCode(code);
  if (!norm || !wrapped?.startsWith('v1.')) throw new Error('bad code');
  const k = await wrappingKey(enc.encode(norm), accountId, 'recovery');
  return open(k, wrapped.slice(3), `wrap:${accountId}`);
}

export async function wrapWithSignature(set, signatureBytes, accountId) {
  const k = await wrappingKey(signatureBytes, accountId, 'wallet');
  return 'v1.' + (await seal(k, await exportRaw(set), `wrap:${accountId}`));
}

export async function unwrapWithSignature(wrapped, signatureBytes, accountId) {
  if (!wrapped?.startsWith('v1.')) throw new Error('bad key');
  const k = await wrappingKey(signatureBytes, accountId, 'wallet');
  return open(k, wrapped.slice(3), `wrap:${accountId}`);
}

/** The text a wallet signs to unlock chats. Shows the site, so it can't be reused elsewhere. */
export function walletUnlockMessage(accountId) {
  return [
    `${location.host}: unlock your encrypted chats`,
    '',
    'Sign to unlock your end-to-end encrypted chats on this device.',
    'This is free and does not send a transaction or move any funds.',
    'Only sign this on ' + location.host + '.',
    '',
    `Account: ${accountId}`,
    'Version: 1',
  ].join('\n');
}
