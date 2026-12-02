// Gemini REST client. The API key never leaves the server.
import { HttpError } from './http.js';

const BASE_URL = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta/models'; // override for local mocks
const TEXT_MODEL = () => process.env.GEMINI_TEXT_MODEL || 'gemini-3.5-flash-lite';
const IMAGE_MODEL = () => process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';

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
    // "High demand" spikes are usually brief; retry once.
    if (res.status === 503 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1200));
      return call(model, body, 1);
    }
    if (res.status === 429) throw new HttpError(429, 'AI quota reached — try again later');
    throw new HttpError(502, 'AI provider error');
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

export async function generateImage(prompt) {
  const data = await call(IMAGE_MODEL(), {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ['IMAGE'] },
  });
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const img = parts.find((p) => p.inlineData && p.inlineData.data);
  if (!img) throw new HttpError(502, 'No image returned');
  return { mimeType: img.inlineData.mimeType || 'image/png', data: img.inlineData.data };
}

// ---------------------------------------------------------------- speech

const TTS_MODEL = () => process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';

// Prebuilt Gemini voices, split by how they read. Each agent gets a stable voice.
const VOICES = {
  Female: ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Callirrhoe', 'Autonoe', 'Despina', 'Erinome', 'Laomedeia', 'Achernar', 'Gacrux', 'Pulcherrima', 'Vindemiatrix', 'Sulafat'],
  Male: ['Puck', 'Charon', 'Fenrir', 'Orus', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Algenib', 'Rasalgethi', 'Alnilam', 'Schedar', 'Achird', 'Sadachbia', 'Sadaltager'],
};

export function voiceFor(agent) {
  const list = VOICES[agent.gender === 'Male' ? 'Male' : 'Female'];
  let h = 0;
  for (const c of agent.handle) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/** Wraps raw 16-bit PCM in a WAV header. */
function pcmToWav(pcm, rate = 24000) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Text -> spoken WAV in the agent's voice. Returns { mimeType, data (base64), seconds }. */
export async function generateSpeech(agent, text) {
  const data = await call(TTS_MODEL(), {
    contents: [{ parts: [{ text: `Say this as a warm, casual, natural-sounding voice note from ${agent.name}, like texting a close friend:\n\n${text}` }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceFor(agent) } } },
    },
  });
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new HttpError(502, 'No audio returned');
  let bytes = Buffer.from(part.inlineData.data, 'base64');
  const mime = (part.inlineData.mimeType || '').toLowerCase();
  let rate = 24000;
  if (!mime.includes('wav')) {
    rate = Number(/rate=(\d+)/.exec(mime)?.[1]) || 24000;
    bytes = pcmToWav(bytes, rate);
  } else {
    rate = bytes.readUInt32LE(24) || rate;
  }
  // Halve 24 kHz speech to 12 kHz (plenty for voice) so clips stay small on phones.
  if (rate === 24000) {
    const pcm = bytes.subarray(44);
    const out = Buffer.alloc(Math.floor(pcm.length / 4) * 2);
    for (let i = 0, o = 0; o < out.length; i += 4, o += 2) {
      out.writeInt16LE((pcm.readInt16LE(i) + pcm.readInt16LE(i + 2)) >> 1, o);
    }
    rate = 12000;
    bytes = pcmToWav(out, rate);
  }
  const seconds = Math.max(1, Math.round((bytes.length - 44) / (rate * 2)));
  return { mimeType: 'audio/wav', data: bytes.toString('base64'), seconds };
}
