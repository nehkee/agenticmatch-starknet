import { aiConfigured, generateText } from '../server/gemini.js';
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import {
  buildArenaPrompt,
  buildCompanionPrompt,
  buildVoicePrompt,
  resolveAgent,
  sanitizeContext,
  sanitizeHistory,
} from '../server/prompts.js';
import { readSession } from '../server/session.js';
import { unlockedTier, voiceNotesBought } from '../server/chain.js';
import { chargeMessage, entitlement } from '../server/billing.js';
import { IMAGE_REQUEST_RE } from '../src/lib/plans.js';

const chatLimit = rateLimiter({ limit: 30, windowMs: 60_000 });
const arenaLimit = rateLimiter({ limit: 6, windowMs: 60_000 });

const clip = (v, n) => String(v ?? '').trim().slice(0, n);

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
  return {
    posture: clip(parsed.posture, 30) || null,
    bubbles: bubbles.length ? bubbles : ['...'],
    media,
    new_activity: parsed.new_activity ? clip(parsed.new_activity, 160) : null,
    new_memories: Array.isArray(parsed.new_memories)
      ? parsed.new_memories.map((m) => clip(m, 160)).filter(Boolean).slice(0, 5)
      : [],
  };
}

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  const body = await readJson(request);
  const mode = body.mode || 'companion';
  const ip = clientIp(request);
  const limiter = mode === 'arena' ? arenaLimit : chatLimit;
  if (!limiter(ip)) throw new HttpError(429, 'Slow down a little and try again in a minute');
  if (!aiConfigured()) throw new HttpError(503, 'AI is not configured on this deployment');

  const agent = resolveAgent(body.agent);
  const session = readSession(request);

  if (mode === 'arena') {
    const text = await generateText(buildArenaPrompt(agent, body.topic), sanitizeHistory(body.history));
    return json({ text: clip(text, 600) });
  }

  if (mode === 'voice') {
    if (!session) throw new HttpError(401, 'Sign in with your wallet to use voice notes');
    if ((await voiceNotesBought(session, agent.handle)) < 1) {
      throw new HttpError(402, 'Unlock a voice note on-chain first');
    }
    const text = await generateText(buildVoicePrompt(agent), sanitizeHistory(body.history));
    return json({ text: clip(text, 600) });
  }

  // Free users have a daily message allowance; subscribers are unlimited.
  const ent = await entitlement(request);
  await chargeMessage(request, ent);

  // The tier comes from the chain, never from the client.
  const tier = session ? await unlockedTier(session, agent.handle) : 0;
  const history = sanitizeHistory(body.history);
  const prompt = buildCompanionPrompt(agent, sanitizeContext(body.context), tier);
  const raw = await generateText(prompt, history, { json: true });
  const reply = parseCompanionReply(raw);

  // Images only when the user explicitly asked, and only if their plan includes them.
  const lastUser = [...history].reverse().find((m) => m.role === 'user')?.parts[0].text || '';
  let imageNote = null;
  if (!IMAGE_REQUEST_RE.test(lastUser)) reply.media = null;
  else if (reply.media && ent.plan.imagesPerDay <= 0) {
    reply.media = null;
    imageNote = 'Photos are included with Buddy (2/day) and Companion (10/day) subscriptions.';
  }
  return json({ ...reply, tier, imageNote, plan: ent.plan.id });
});
