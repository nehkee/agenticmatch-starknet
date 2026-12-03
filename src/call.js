// Live voice calls with a companion (Gemini Live, paid in credits per minute).
//
// The server reserves a block of minutes and returns a single-use token that expires when the
// block ends. Audio streams straight between the browser and Gemini: 16 kHz PCM up, 24 kHz PCM
// down. Before a block runs out we start the next one (with a recap) and swap seamlessly.
import { api, ApiError } from './lib/api.js';

const WS_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
const SWAP_BEFORE_MS = 15_000;

// AudioWorklet that forwards raw mic samples to the main thread.
const WORKLET = `class Mic extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor('mic-capture', Mic);`;

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function floatToPcm16(f32) {
  const out = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) {
    const v = Math.max(-1, Math.min(1, f32[i]));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return new Uint8Array(out.buffer);
}

export function createCalls({ $, showToast, sessionToken, onCallEnded, onNeedCredits }) {
  let call = null;

  // ---------------------------------------------------------------- audio

  async function startMic() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'mic-capture');
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    src.connect(node);
    let buf = [];
    let len = 0;
    node.port.onmessage = (e) => {
      if (!call || call.muted) return;
      buf.push(e.data);
      len += e.data.length;
      if (len >= 1600) {
        // ~100 ms chunks at 16 kHz
        const joined = new Float32Array(len);
        let o = 0;
        for (const b of buf) {
          joined.set(b, o);
          o += b.length;
        }
        buf = [];
        len = 0;
        sendAudio(toBase64(floatToPcm16(joined)));
      }
    };
    return { stream, ctx, analyser };
  }

  function sendAudio(b64) {
    const ws = call?.ws;
    if (ws?.readyState === 1 && call.ready) ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } }));
  }

  function makeSpeaker() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.connect(ctx.destination);
    return { ctx, analyser, next: 0, sources: new Set() };
  }

  function playChunk(b64) {
    const sp = call?.speaker;
    if (!sp) return;
    const bin = atob(b64);
    const pcm = new Int16Array(bin.length / 2);
    for (let i = 0; i < pcm.length; i++) pcm[i] = (bin.charCodeAt(i * 2 + 1) << 8) | bin.charCodeAt(i * 2);
    const f32 = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) f32[i] = pcm[i] / 0x8000;
    const buffer = sp.ctx.createBuffer(1, f32.length, 24000);
    buffer.copyToChannel(f32, 0);
    const node = sp.ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(sp.analyser);
    const at = Math.max(sp.ctx.currentTime + 0.02, sp.next);
    node.start(at);
    sp.next = at + buffer.duration;
    sp.sources.add(node);
    node.onended = () => sp.sources.delete(node);
  }

  /** The user started talking over the companion: stop what's queued. */
  function interruptPlayback() {
    const sp = call?.speaker;
    if (!sp) return;
    sp.sources.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    });
    sp.sources.clear();
    sp.next = 0;
  }

  const level = (analyser) => {
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
    return peak / 128;
  };

  // ---------------------------------------------------------------- session

  function openSession(block, { greet }) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_URL}?access_token=${encodeURIComponent(block.token)}`);
      let settled = false;
      ws.onopen = () => ws.send(JSON.stringify({ setup: {} }));
      ws.onmessage = async (ev) => {
        const raw = typeof ev.data === 'string' ? ev.data : await ev.data.text();
        const msg = JSON.parse(raw);
        if (msg.setupComplete) {
          if (greet) ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: '[Incoming call from them. Answer it.]' }] }], turnComplete: true } }));
          settled = true;
          resolve(ws);
          return;
        }
        if (call?.ws !== ws) return; // an older block finishing up
        const sc = msg.serverContent;
        if (!sc) return;
        if (sc.interrupted) interruptPlayback();
        for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) playChunk(p.inlineData.data);
        if (sc.inputTranscription?.text) addTranscript('you', sc.inputTranscription.text);
        if (sc.outputTranscription?.text) addTranscript('them', sc.outputTranscription.text);
      };
      ws.onerror = () => !settled && reject(new Error('Could not connect the call'));
      ws.onclose = () => {
        if (!settled) reject(new Error('Call could not connect'));
        else if (call?.ws === ws && !call.swapping) endCall('ended');
      };
    });
  }

  function addTranscript(who, text) {
    const t = call.transcript;
    const last = t[t.length - 1];
    if (last && last.who === who) last.text += text;
    else t.push({ who, text });
  }

  const recap = () =>
    call.transcript
      .map((l) => `${l.who === 'you' ? 'Them' : 'You'}: ${l.text.trim()}`)
      .join('\n')
      .slice(-2500);

  async function requestBlock(agent, context, extra = {}) {
    return api.call({ action: 'start', agent, context, ...extra }, sessionToken());
  }

  /** Starts the next block shortly before the current one runs out. */
  async function maybeSwap() {
    if (!call || call.swapping || call.ending) return;
    if (call.block.expiresAt - Date.now() > SWAP_BEFORE_MS) return;
    call.swapping = true;
    const old = call;
    try {
      const block = await requestBlock(call.agent, call.context, { recap: recap(), previousCallId: call.block.callId });
      const ws = await openSession(block, { greet: false });
      if (call !== old) return ws.close();
      const prevWs = call.ws;
      call.ws = ws;
      call.block = block;
      call.balance = block.balance;
      call.ready = true;
      prevWs.close(); // the server already closed the previous block as fully used
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        setStatus('Out of credits — the call will end soon');
        call.lastBlock = true;
      }
    } finally {
      if (call === old) call.swapping = false;
    }
  }

  // ---------------------------------------------------------------- UI

  function setStatus(text) {
    $('callStatus').textContent = text;
  }

  function tick() {
    if (!call) return;
    const secs = Math.floor((Date.now() - call.startedAt) / 1000);
    if (call.ready) setStatus(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
    const creditsLeft = call.balance + Math.max(0, Math.ceil((call.block.expiresAt - Date.now()) / 60000)) * call.block.ratePerMinute;
    $('callCredits').textContent = `${creditsLeft} credits · ${call.block.ratePerMinute}/min`;
    if (!call.lastBlock) maybeSwap();
    // Animate the avatar with whoever is talking.
    const them = call.speaker ? level(call.speaker.analyser) : 0;
    const you = call.mic && !call.muted ? level(call.mic.analyser) : 0;
    $('callRing').style.transform = `scale(${1 + Math.min(0.35, them * 1.6)})`;
    $('callRing').style.opacity = String(0.25 + Math.min(0.75, them * 3));
    $('callYouLevel').style.width = `${Math.min(100, you * 300)}%`;
    call.raf = requestAnimationFrame(tick);
  }

  async function startCall(agent, persona, context) {
    if (call) return;
    if (!navigator.mediaDevices?.getUserMedia) return showToast('Calls need microphone access in this browser');
    $('callName').textContent = agent.name;
    $('callAvatar').src = agent.photo;
    const photo = String(agent.photo || '');
    $('callBg').style.backgroundImage = /^(data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+|\/avatars\/[\w.-]+)$/.test(photo) ? `url("${photo}")` : 'none';
    $('callMuteBtn').classList.remove('bg-white', 'text-black');
    setStatus('Calling…');
    $('callCredits').textContent = '';
    $('callScreen').classList.remove('hidden');
    call = { agent: persona, display: agent, context, transcript: [], startedAt: Date.now(), muted: false, ready: false };
    const me = call;
    try {
      const [block, mic] = await Promise.all([requestBlock(persona, context), startMic()]);
      if (call !== me) {
        mic.stream.getTracks().forEach((t) => t.stop());
        api.call({ action: 'end', callId: block.callId }, sessionToken()).catch(() => {});
        return;
      }
      call.mic = mic;
      call.block = block;
      call.balance = block.balance;
      call.speaker = makeSpeaker();
      setStatus('Ringing…');
      call.ws = await openSession(block, { greet: true });
      call.ready = true;
      call.startedAt = Date.now();
      call.raf = requestAnimationFrame(tick);
    } catch (err) {
      const needsCredits = err instanceof ApiError && err.status === 402;
      await endCall(needsCredits ? 'credits' : 'failed', err);
      if (needsCredits) onNeedCredits?.(err.message);
      else showToast(err?.name === 'NotAllowedError' ? 'Allow microphone access to call' : err?.message || 'Call failed');
    }
  }

  async function endCall(reason = 'hangup') {
    if (!call || call.ending) return;
    const c = call;
    c.ending = true;
    cancelAnimationFrame(c.raf);
    try {
      c.ws?.close();
    } catch {
      /* closed */
    }
    c.mic?.stream.getTracks().forEach((t) => t.stop());
    c.mic?.ctx.close().catch(() => {});
    c.speaker?.ctx.close().catch(() => {});
    $('callScreen').classList.add('hidden');
    call = null;
    const seconds = c.ready ? Math.round((Date.now() - c.startedAt) / 1000) : 0;
    let result = null;
    if (c.block?.callId) result = await api.call({ action: 'end', callId: c.block.callId }, sessionToken()).catch(() => null);
    if (seconds > 0) onCallEnded?.({ agentId: c.display.id, seconds, transcript: c.transcript, balance: result?.balance, reason });
  }

  function toggleMute() {
    if (!call) return;
    call.muted = !call.muted;
    $('callMuteBtn').classList.toggle('bg-white', call.muted);
    $('callMuteBtn').classList.toggle('text-black', call.muted);
    $('callMuteBtn').setAttribute('aria-pressed', String(call.muted));
  }

  return { startCall, endCall, toggleMute, active: () => Boolean(call) };
}
