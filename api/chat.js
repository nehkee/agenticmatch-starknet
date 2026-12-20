import { aiConfigured, generateSpeech, generateText } from '../server/gemini.js';
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import {
  buildCompanionRequest,
  chooseStyle,
  resolveAgent,
  sanitizeContext,
  sanitizeHistory,
  withContext,
} from '../server/prompts.js';
import { accountIds, chargeMessage, chatTier, entitlement, requireLegendUnlock } from '../server/billing.js';
import { IMAGE_REQUEST_RE, photoAllowanceText } from '../src/lib/plans.js';
import { PERSONA_LIMITS } from '../src/lib/persona.js';
import { bumpAgent, dbConfigured, rateOk } from '../server/db.js';
import { chooseMedium, recentReplyMedia, userVoiceStreak, voicePreference } from '../server/medium.js';
import { worldContext } from '../server/knowledge.js';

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

// Gen-Z slang is seasoning. Keep at most one per reply, and none that was used in the last few replies.
const SLANG = ['ngl', 'fr', 'frfr', 'deadass', 'lowkey', 'highkey', 'no cap', 'bffr', "it's giving", 'istg', 'on god', 'omg'];
const slangRe = (w) => new RegExp(`(^|[\\s,(])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s,.!?)])`, 'gi');

export function limitSlang(bubbles, recentModelText = '') {
  const recent = String(recentModelText || '').toLowerCase();
  let used = false;
  const strip = (b, w) =>
    b
      .replace(slangRe(w), '$1')
      .replace(/^[\s,]+/, '')
      .replace(/\s+,/g, ',')
      .replace(/,\s*([.!?]|$)/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
  return bubbles
    .map((b) => {
      for (const w of SLANG) {
        if (!slangRe(w).test(b)) continue;
        const seenRecently = slangRe(w).test(recent);
        if (used || seenRecently) b = strip(b, w);
        else {
          used = true;
          // Keep only the first occurrence in this bubble.
          let first = true;
          b = b.replace(slangRe(w), (m) => (first ? ((first = false), m) : m.match(/^[\s,(]?/)[0]));
          b = b.replace(/\s{2,}/g, ' ').trim();
        }
      }
      return b;
    })
    .filter(Boolean);
}

const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];

/** Age stated outright in the user's message ("I'm 62 years old", "62 yo"), as a fallback. */
export function statedAge(text) {
  const m = String(text || '').match(/\b(\d{2,3})\s*(?:years?\s*old|yrs?\s*old|y\/o|yo)\b/i);
  const n = m ? Number(m[1]) : NaN;
  return n >= 13 && n <= 110 ? n : null;
}

/** The quoted strings in a malformed `"bubbles": [...]`, or the raw text when it isn't JSON at all. */
export function rescueBubbles(body) {
  const start = body.search(/"bubbles"\s*:\s*\[/);
  if (start < 0) return /^\s*[{[]/.test(body) ? ['...'] : [body];
  const rest = body.slice(start).replace(/^"bubbles"\s*:\s*\[/, '');
  const end = rest.search(/\]\s*,\s*"(?:media|new_activity|new_memories|follow_up|posture|react)"|\]\s*}\s*$/);
  const region = end >= 0 ? rest.slice(0, end) : rest;
  const out = [];
  // Quoted strings, plus lines whose opening quote went missing ("  text here",).
  for (const line of region.split(/\n/)) {
    const quoted = [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
    if (quoted.length) out.push(...quoted);
    else {
      const bare = line.replace(/^[\s{\[,]+|[\s}\],]+$/g, '').replace(/"$/, '');
      if (bare) out.push(bare);
    }
  }
  const clean = out.map((t) => { try { return JSON.parse(`"${t}"`); } catch { return t; } }).map((t) => t.trim()).filter((t) => t && !/^[{}[\],:]+$/.test(t));
  return clean.length ? clean : ['...'];
}

export function parseCompanionReply(raw) {
  let parsed;
  const body = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    parsed = JSON.parse(body);
  } catch {
    try {
      // A common slip: each bubble in its own array ("bubbles":["a"],["b"]). Join them back up.
      parsed = JSON.parse(body.replace(/"\]\s*,\s*\[\s*"/g, '","'));
    } catch {
      // Broken JSON: rescue the quoted strings inside "bubbles", or failing that, use the text.
      parsed = { bubbles: rescueBubbles(body) };
    }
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
    follow_up: parseFollowUp(parsed.follow_up),
    new_memories: Array.isArray(parsed.new_memories)
      ? parsed.new_memories.map((m) => clip(m, 160)).filter(Boolean).slice(0, 5)
      : [],
  };
}

/** A later message the companion wants to send on their own: { inHours, text } or null. */
export function parseFollowUp(f) {
  if (!f || typeof f !== 'object') return null;
  const hours = Number(f.in_hours ?? f.inHours);
  const text = clip(f.text, 300);
  if (!text || !(hours >= 0.5 && hours <= 72)) return null;
  // Never needy or guilt-tripping, whatever the model wrote.
  if (/why (haven'?t|didn'?t) you|where (are|r) (you|u)|ignor(e|ing) me|miss(ed)? you so much|forgot about me/i.test(text)) return null;
  return { inHours: hours, text };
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

/**
 * Studio helper: turns a rough personality description into a vivid, usable one. Never adds
 * anything sexual or about minors; the companion's safety rules apply regardless.
 */
async function improveDescription(request, body, ip) {
  const ids = accountIds(request);
  if (!ids.length) throw new HttpError(401, 'Sign in or start a chat first');
  if (!dbConfigured()) throw new HttpError(503, 'Not available on this deployment');
  if (!(await rateOk(`improve:${ids[0]}`, 86400, 15)) || !(await rateOk(`improve-ip:${ip}`, 3600, 20)) || !(await rateOk('improve-all', 86400, 5000))) {
    throw new HttpError(429, 'Try again in a little while');
  }
  const draft = clip(body.description, PERSONA_LIMITS.description);
  const name = clip(String(body.name || '').replace(/[\u0000-\u001f\u007f"`]+/g, ' '), 40) || 'this character';
  const gender = body.gender === 'Male' ? 'man' : 'woman';
  const age = Math.max(18, Math.min(99, Math.round(Number(body.age)) || 25));
  if (draft.length < 3) throw new HttpError(400, 'Write a few words about their personality first');
  const system = `You help people write the personality of a fictional adult AI companion for a chat app.
Rewrite the user's draft for ${name}, a ${age}-year-old ${gender}, into a vivid 80–140 word description in the second person ("You are..."): temperament, how they talk and text, what they care about, quirks, and how they show affection. Keep every idea the user wrote and stay faithful to their intent; add concrete, specific details only where the draft is thin.
Rules: plain text only, no lists or headings. Nothing sexual or explicit, no real people, no minors, nothing hateful or dangerous. If the draft asks for any of that, leave it out.
Return STRICT JSON: {"description":"..."}`;
  const raw = await generateText(system, [{ role: 'user', parts: [{ text: draft }] }], { json: true });
  let out = '';
  try {
    out = clip(JSON.parse(raw)?.description, PERSONA_LIMITS.description);
  } catch {
    /* fall through */
  }
  // Only accept something shaped like a character description, not arbitrary output.
  if (out && (!/^You('| a)re\b/i.test(out) || /https?:\/\/|```|<\w/.test(out))) out = '';
  if (!out) throw new HttpError(502, 'Could not improve that — try again');
  return { description: out };
}

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  // Voice notes are sent as 16 kHz mono WAV (≤ 60 s ≈ 2.6 MB base64).
  const body = await readJson(request, 4 * 1024 * 1024);
  const ip = clientIp(request);
  if (!chatLimit(ip)) throw new HttpError(429, 'Slow down a little and try again in a minute');
  if (!aiConfigured()) throw new HttpError(503, 'AI is not configured on this deployment');

  if (body.mode === 'improve') return json(await improveDescription(request, body, ip));

  const agent = resolveAgent(body.agent);
  // Legends talk only to people who unlocked them with a super like (checked before any charge).
  await requireLegendUnlock(request, agent);

  // Free users have a daily message allowance; subscribers are unlimited.
  const ent = await entitlement(request);
  // A companion's first message after a match is free, but only for an empty chat and only a
  // few times a day, so it can't be used as a way around the free allowance.
  const opener = body.event === 'opener' && !(Array.isArray(body.history) && body.history.length) && !body.audio;
  if (opener) {
    const who = ent.accountId || `ip:${ip}`;
    if (dbConfigured() && !(await rateOk(`opener:${who}`, 86400, 25))) throw new HttpError(429, 'Lots of new matches today — say hi yourself!');
  } else {
    const lastText = [...(Array.isArray(body.history) ? body.history : [])].reverse().find((m) => m?.role !== 'model')?.text || '';
    await chargeMessage(request, ent, String(lastText));
  }

  // The tier comes from the chain, never from the client.
  const tier = await chatTier(request, agent.handle);
  const history = opener ? [{ role: 'user', parts: [{ text: '(You two just matched. Send your first message.)' }] }] : sanitizeHistory(body.history);
  const audio = sanitizeAudio(body.audio);
  if (audio) {
    // The user's latest turn is a voice note: let the model hear it.
    history[history.length - 1].parts.push({ inlineData: audio });
  }
  const ctx = sanitizeContext(body.context);
  ctx.event = body.event === 'tip' ? 'tip' : opener ? 'opener' : null;
  const userTexts = history.filter((m) => m.role === 'user').map((m) => m.parts[0].text);
  // Pick up an age stated in this very message so the first reply already fits.
  ctx.userAge ||= statedAge(userTexts.at(-1));
  const style = chooseStyle(ctx, userTexts);
  // Text or voice: what they asked for, how the last few replies went, and whether they're talking.
  const rawHistory = opener ? [] : Array.isArray(body.history) ? body.history.slice(-40) : [];
  const recentMedia = recentReplyMedia(rawHistory);
  const preference = audio ? null : voicePreference(userTexts.at(-1));
  const userStreak = userVoiceStreak(rawHistory, Boolean(audio));
  // Headlines and quick facts about whatever they just mentioned (best-effort, ~2.5 s max).
  const world = await worldContext(opener ? '' : userTexts.at(-1) || '');
  // Stable instructions as the system prompt (cacheable); per-message details ride on the last turn.
  const { system, context } = buildCompanionRequest(agent, ctx, tier, { voiceIn: Boolean(audio), style, recentMedia, preference, world });
  const raw = await generateText(system, withContext(history, context), { json: true });
  const reply = parseCompanionReply(raw);
  if (!audio) reply.heard = null;
  reply.replyAs = chooseMedium({
    proposed: body.wantVoice ? 'voice' : reply.replyAs,
    preference: preference || (audio ? voicePreference(reply.heard) : null),
    recent: recentMedia,
    userStreak,
  });
  reply.userAge ||= statedAge(reply.heard || userTexts.at(-1));
  // Confusion about our wording always means: switch to conventional texting for good.
  if (style === 'classic' && !ctx.detectedStyle && ctx.userAge == null && ctx.userStyle === 'auto') reply.styleSignal = 'classic';

  // Images only when the user explicitly asked, and only if their plan includes them.
  const lastUser = reply.heard || [...history].reverse().find((m) => m.role === 'user')?.parts[0].text || '';
  let imageNote = null;
  if (!IMAGE_REQUEST_RE.test(lastUser)) reply.media = null;
  else if (reply.media && ent.plan.imagesPerDay <= 0) {
    reply.media = null;
    imageNote = `Photos are included with ${photoAllowanceText()} subscriptions.`;
  }
  // Recent companion messages (last 3 replies' worth) so slang isn't repeated.
  const recentModel = rawHistory.filter((m) => m?.role === 'model').slice(-6).map((m) => m.text).join(' ');
  reply.bubbles = limitSlang(reply.bubbles, recentModel);
  if (!reply.bubbles.length) reply.bubbles = ['haha'];
  // Voice replies (see server/medium.js for when). Text is the fallback if speech fails.
  let voice = null;
  if (reply.replyAs === 'voice') {
    try {
      voice = await generateSpeech(agent, reply.bubbles.join(' '));
    } catch (err) {
      console.error('tts failed:', err?.message);
    }
  }
  if (!voice) reply.bubbles = humanizeBubbles(reply.bubbles, style);
  if (reply.follow_up) reply.follow_up.text = humanizeBubbles([reply.follow_up.text], style)[0] || null;
  if (!reply.follow_up?.text) reply.follow_up = null;
  if (agent.house && dbConfigured()) await bumpAgent(agent.handle).catch(() => {}); // anonymous count for Trending
  return json({ ...reply, style, voice, tier, imageNote, plan: ent.plan.id });
});
