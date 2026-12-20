// Gemini REST client. The API key never leaves the server.
import { HttpError } from './http.js';
import { voiceProfile } from '../src/data/voices.js';
import { cleanSpeech } from './audio.js';

const BASE_URL = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta/models'; // override for local mocks
const TEXT_MODEL = () => process.env.GEMINI_TEXT_MODEL || 'gemini-3.5-flash-lite';
// The Lite image model costs about half as much per photo; the full model is the fallback.
const IMAGE_MODEL = () => process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-lite-image';
const IMAGE_FALLBACK_MODEL = 'gemini-3.1-flash-image';

export const aiConfigured = () => Boolean(process.env.GEMINI_API_KEY);

async function call(model, body, attempt = 0) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new HttpError(503, 'AI is not configured on this deployment (GEMINI_API_KEY)');
  const res = await fetch(`${BASE_URL()}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error(`Gemini ${model} HTTP ${res.status}: ${detail.slice(0, 500)}`);
    // "High demand" spikes are usually brief; retry twice, waiting a little longer each time.
    if (res.status === 503 && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1) + Math.random() * 400));
      return call(model, body, attempt + 1);
    }
    if (res.status === 429) throw new HttpError(429, 'AI quota reached — try again later');
    // 402: the Google project's prepaid credits ran out. That's ours to fix, never the user's, so it
    // must not look like a payment request (the app treats 402 from our API as "buy something").
    if (res.status === 402) throw new HttpError(503, 'Companions are taking a short break. Please try again in a little while.');
    const err = new HttpError(502, 'AI provider error');
    err.upstreamStatus = res.status;
    throw err;
  }
  return res.json();
}

export async function generateText(systemInstruction, contents, { json = false } = {}) {
  const data = await call(TEXT_MODEL(), {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents,
    generationConfig: {
      temperature: 0.88,
      topP: 0.95,
      maxOutputTokens: 2048,
      // Gemini 2.5 accepts thinkingBudget: 0 (faster replies); newer models reject it.
      ...(TEXT_MODEL().startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  });
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
  if (!text) throw new HttpError(502, 'Empty AI response');
  return text;
}

/** A short answer grounded in live Google Search (needs a billing-enabled key). */
export async function generateGrounded(prompt) {
  const data = await call(TEXT_MODEL(), {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 400 },
  });
  return (data?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
}

export async function generateImage(prompt) {
  const body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'] } };
  let data;
  try {
    data = await call(IMAGE_MODEL(), body);
  } catch (err) {
    // A model this key can't use (or a retired one): fall back to the full image model.
    if (![400, 403, 404].includes(err.upstreamStatus) || IMAGE_MODEL() === IMAGE_FALLBACK_MODEL) throw err;
    data = await call(IMAGE_FALLBACK_MODEL, body);
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const img = parts.find((p) => p.inlineData && p.inlineData.data);
  if (!img) throw new HttpError(502, 'No image returned');
  return { mimeType: img.inlineData.mimeType || 'image/png', data: img.inlineData.data };
}

// ---------------------------------------------------------------- speech

// The Lite speech model costs a third less than gemini-3.8-flash-tts (override: GEMINI_TTS_MODEL).
const TTS_MODEL = () => process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';

/** The agent's base voice name (kept for callers that only need the voice). */
export function voiceFor(agent) {
  return voiceProfile(agent).base;
}

/** Text -> spoken WAV in the agent's voice. Returns { mimeType, data (base64), seconds }. */
export async function generateSpeech(agent, text) {
  // Words spoken; Chinese/Japanese/Korean have no spaces, so count characters for those.
  const cjk = (String(text).match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  const words = Math.max(String(text).trim().split(/\s+/).length, Math.ceil(cjk / 2.5));
  // Speech runs ~2.5 words/s; anything much longer means the notes were read aloud.
  const maxSeconds = Math.max(5, Math.ceil(words * 0.5) + 2);
  const directed = `### DIRECTOR'S NOTES
Speaker: ${agent.name}, ${agent.age}. Voice: ${voiceProfile(agent).direction}.
Delivery: a casual, natural voice note to someone they like, in whatever language the transcript is in. Real breaths and pauses, no sound effects; let the last word land softly.

#### TRANSCRIPT
${text}`;
  let out = await synthesize(agent, directed);
  if (out.seconds > maxSeconds) out = await synthesize(agent, text); // fall back to the plain line
  return out;
}

async function synthesize(agent, prompt) {
  const data = await call(TTS_MODEL(), {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceFor(agent) } } },
    },
  });
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new HttpError(502, 'No audio returned');
  let bytes = Buffer.from(part.inlineData.data, 'base64');
  const mime = (part.inlineData.mimeType || '').toLowerCase();
  let rate = Number(/rate=(\d+)/.exec(mime)?.[1]) || 24000;
  if (mime.includes('wav')) {
    rate = bytes.readUInt32LE(24) || rate;
    bytes = bytes.subarray(44);
  }
  // Trim silence and end-of-clip noise, resample cleanly to 16 kHz, fade in/out.
  const { wav, seconds } = cleanSpeech(bytes, rate);
  return { mimeType: 'audio/wav', data: wav.toString('base64'), seconds };
}

// ---------------------------------------------------------------- live voice calls

export const LIVE_MODEL = () => process.env.GEMINI_LIVE_MODEL || 'gemini-4-live';
const AUTH_TOKENS_URL = () => (process.env.GEMINI_API_BASE ? null : 'https://generativelanguage.googleapis.com/v1alpha/auth_tokens');

/**
 * Mints a single-use, short-lived token for a Live session whose settings (model, voice,
 * instructions) are locked server-side. Google closes the session when the token expires,
 * which is what limits a call to the minutes the user paid for.
 */
export async function mintLiveToken({ agent, systemInstruction, seconds }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key || !AUTH_TOKENS_URL()) throw new HttpError(503, 'Voice calls are not configured on this deployment');
  const iso = (ms) => new Date(Date.now() + ms).toISOString();
  const setup = {
    model: `models/${LIVE_MODEL()}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceProfile(agent).base } } },
    },
    systemInstruction: { parts: [{ text: systemInstruction }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
  const res = await fetch(AUTH_TOKENS_URL(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ uses: 1, expireTime: iso(seconds * 1000), newSessionExpireTime: iso(60_000), bidiGenerateContentSetup: setup }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.name) {
    console.error('live token failed', res.status, JSON.stringify(data).slice(0, 300));
    throw new HttpError(502, 'Could not start the call, please try again');
  }
  return { token: data.name, model: LIVE_MODEL() };
}
