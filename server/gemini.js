// Gemini REST client. The API key never leaves the server.
import { HttpError } from './http.js';

const BASE_URL = () => process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta/models'; // override for local mocks
const TEXT_MODEL = () => process.env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash';
const IMAGE_MODEL = () => process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';

export const aiConfigured = () => Boolean(process.env.GEMINI_API_KEY);

async function call(model, body) {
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
      thinkingConfig: { thinkingBudget: 0 },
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
