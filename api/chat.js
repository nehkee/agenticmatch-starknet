import { aiConfigured, generateSpeech, generateText } from '../server/gemini.js';
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import {
  buildCompanionPrompt,
  chooseStyle,
  resolveAgent,
  sanitizeContext,
  sanitizeHistory,
} from '../server/prompts.js';
import { readSession } from '../server/session.js';
import { unlockedTier } from '../server/chain.js';
import { chargeMessage, entitlement } from '../server/billing.js';
import { IMAGE_REQUEST_RE } from '../src/lib/plans.js';

const chatLimit = rateLimiter({ limit: 30, windowMs: 60_000 });

const clip = (v, n) => String(v ?? '').trim().slice(0, n);

/** Breaks paragraph-style bubbles into short texts and removes punctuation people don't text with. */
export function humanizeBubbles(bubbles, style = 'casual') {
  const out = [];
  for (let b of bubbles) {
    b = b.replace(/\s*[—–]\s*/g, ', ').replace(/;\s*/g, ', ').replace(/\*[^*]{1,40}\*/g, '').replace(/\s{2,}/g, ' ').trim();
    if (!b) continue;
    const words = b.split(/\s+/).length;
    if (words <= 18) {
      out.push(b);
      continue;
    }
    // Split at sentence ends, then pack sentences back into bubbles of ~18 words.
    const sentences = b.match(/[^.!?]+[.!?]*\s*/g) || [b];
    let cur = '';
    for (const sent of sentences) {
      const next = (cur + ' ' + sent).trim();
      if (cur && next.split(/\s+/).length > 18) {
        out.push(cur.trim());
        cur = sent.trim();
      } else cur = next;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  // A trailing period reads stiff in casual chat; conventional texters keep their punctuation.
  return out.map((b) => (style === 'casual' ? b.replace(/(?<![.!?])\.$/, '') : b)).filter(Boolean).slice(0, 5);
}

const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];

/** Age stated outright in the user's message ("I'm 62 years old", "62 yo"), as a fallback. */
export function statedAge(text) {
  const m = String(text || '').match(/\b(\d{2,3})\s*(?:years?\s*old|yrs?\s*old|y\/o|yo)\b/i);
  const n = m ? Number(m[1]) : NaN;
  return n >= 13 && n <= 110 ? n : null;
}

function parseCompanionReply(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
  } catch {
    // Model ignored JSON mode; treat the whole thing as one bubble.
    parsed = { bubbles: [raw] };
  }
  const bubbles = (Array.isArray(parsed.bubbles) ? parsed.bubbles : [parsed.reply || '...'])
    .map((b) => clip(b && typeof b === 'object' ? b.text ?? b.content ?? '' : b, 800))
    .filter(Boolean)
    .slice(0, 3);
  const media =
    parsed.media && parsed.media.scene
      ? { type: parsed.media.type === 'clip' ? 'clip' : 'photo', scene: clip(parsed.media.scene, 300) }
      : null;
  const age = Math.round(Number(parsed.user_age));
  return {
    react: REACTIONS.includes(parsed.react) ? parsed.react : null,
    styleSignal: ['casual', 'classic'].includes(parsed.style_signal) ? parsed.style_signal : null,
    userAge: age >= 13 && age <= 110 ? age : null,
    heard: parsed.heard ? clip(parsed.heard, 1000) : null,
    replyAs: parsed.reply_as === 'voice' ? 'voice' : 'text',
    posture: clip(parsed.posture, 30) || null,
    bubbles: bubbles.length ? bubbles : ['...'],
    media,
    new_activity: parsed.new_activity ? clip(parsed.new_activity, 160) : null,
    new_memories: Array.isArray(parsed.new_memories)
      ? parsed.new_memories.map((m) => clip(m, 160)).filter(Boolean).slice(0, 5)
      : [],
  };
}

const AUDIO_TYPES = ['audio/wav', 'audio/mp3', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/aac', 'audio/flac'];

function sanitizeAudio(a) {
  if (!a) return null;
  const mimeType = String(a.mimeType || '').split(';')[0].toLowerCase();
  const data = String(a.data || '');
  if (!AUDIO_TYPES.includes(mimeType)) throw new HttpError(400, 'Unsupported audio format');
  if (!/^[A-Za-z0-9+/=]+$/.test(data) || data.length > 3_500_000) throw new HttpError(413, 'Voice note too long (max 60 seconds)');
  return { mimeType, data };
}

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  // Voice notes are sent as 16 kHz mono WAV (≤ 60 s ≈ 2.6 MB base64).
  const body = await readJson(request, 4 * 1024 * 1024);
  const ip = clientIp(request);
  if (!chatLimit(ip)) throw new HttpError(429, 'Slow down a little and try again in a minute');
  if (!aiConfigured()) throw new HttpError(503, 'AI is not configured on this deployment');

  const agent = resolveAgent(body.agent);
  const session = readSession(request);

  // Free users have a daily message allowance; subscribers are unlimited.
  const ent = await entitlement(request);
  const lastText = [...(Array.isArray(body.history) ? body.history : [])].reverse().find((m) => m?.role !== 'model')?.text || '';
  await chargeMessage(request, ent, String(lastText));

  // The tier comes from the chain, never from the client.
  const tier = session ? await unlockedTier(session, agent.handle) : 0;
  const history = sanitizeHistory(body.history);
  const audio = sanitizeAudio(body.audio);
  if (audio) {
    // The user's latest turn is a voice note: let the model hear it.
    history[history.length - 1].parts.push({ inlineData: audio });
  }
  const ctx = sanitizeContext(body.context);
  const userTexts = history.filter((m) => m.role === 'user').map((m) => m.parts[0].text);
  // Pick up an age stated in this very message so the first reply already fits.
  ctx.userAge ||= statedAge(userTexts.at(-1));
  const style = chooseStyle(ctx, userTexts);
  const prompt = buildCompanionPrompt(agent, ctx, tier, { voiceIn: Boolean(audio), style });
  const raw = await generateText(prompt, history, { json: true });
  const reply = parseCompanionReply(raw);
  if (!audio) reply.heard = null;
  reply.userAge ||= statedAge(reply.heard || userTexts.at(-1));
  // Confusion about our wording always means: switch to conventional texting for good.
  if (style === 'classic' && !ctx.detectedStyle && ctx.userAge == null && ctx.userStyle === 'auto') reply.styleSignal = 'classic';

  // Images only when the user explicitly asked, and only if their plan includes them.
  const lastUser = reply.heard || [...history].reverse().find((m) => m.role === 'user')?.parts[0].text || '';
  let imageNote = null;
  if (!IMAGE_REQUEST_RE.test(lastUser)) reply.media = null;
  else if (reply.media && ent.plan.imagesPerDay <= 0) {
    reply.media = null;
    imageNote = 'Photos are included with Buddy (2/day) and Companion (10/day) subscriptions.';
  }
  // Voice replies: the model chooses (usually voice when it was spoken to). Text is the fallback.
  let voice = null;
  if (reply.replyAs === 'voice' || body.wantVoice) {
    try {
      voice = await generateSpeech(agent, reply.bubbles.join(' '));
    } catch (err) {
      console.error('tts failed:', err?.message);
    }
  }
  if (!voice) reply.bubbles = humanizeBubbles(reply.bubbles, style);
  return json({ ...reply, style, voice, tier, imageNote, plan: ent.plan.id });
});
