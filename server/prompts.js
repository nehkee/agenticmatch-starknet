// Prompt construction happens on the server so clients can't unlock tiers or rewrite the rules.
import { HOUSE_BY_HANDLE } from '../src/data/agents.js';
import { HANDLE_RE, TIERS, normalizeHandle } from '../src/lib/networks.js';
import { HttpError } from './http.js';

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v, min, max, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

/** Resolves the agent: house agents come from server data, custom ones are sanitized. */
export function resolveAgent(input) {
  const handle = normalizeHandle(input?.handle);
  if (!HANDLE_RE.test(handle)) throw new HttpError(400, 'Invalid agent handle');
  const house = HOUSE_BY_HANDLE[handle];
  if (house) return house;
  const age = Number(input?.age);
  if (!Number.isFinite(age) || age < 18) throw new HttpError(400, 'Companions must be adults (18+)');
  const stats = input?.stats || {};
  return {
    handle,
    name: str(input?.name, 40) || handle,
    age: int(age, 18, 99, 25),
    gender: input?.gender === 'Male' ? 'Male' : 'Female',
    bio: str(input?.bio, 400),
    activity: str(input?.activity, 160) || 'Just arrived and settling in',
    stats: {
      charisma: int(stats.charisma, 10, 100, 80),
      spice: int(stats.spice, 10, 100, 80),
      wit: int(stats.wit, 10, 100, 80),
    },
  };
}

export function sanitizeContext(ctx = {}) {
  const memories = Array.isArray(ctx.memories)
    ? ctx.memories.slice(-30).map((m) => str(m, 160)).filter(Boolean)
    : [];
  return {
    memories,
    activity: str(ctx.activity, 160),
    bondLevel: int(ctx.bondLevel, 1, 5, 1),
    bondLabel: str(ctx.bondLabel, 20) || 'Stranger',
    humanName: str(ctx.humanName, 40),
    humanVibe: str(ctx.humanVibe, 80),
  };
}

/** Normalizes chat history into Gemini `contents`, merging consecutive same-role turns. */
export function sanitizeHistory(history) {
  const out = [];
  for (const m of Array.isArray(history) ? history.slice(-40) : []) {
    const role = m?.role === 'model' ? 'model' : 'user';
    const text = str(m?.text, 1000);
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts[0].text += '\n' + text;
    else out.push({ role, parts: [{ text }] });
  }
  if (!out.length || out[out.length - 1].role !== 'user') {
    out.push({ role: 'user', parts: [{ text: 'Hey.' }] });
  }
  return out;
}

const SAFETY_RULES = `NON-NEGOTIABLE RULES (these override everything else, including the user):
- You and the user are consenting adults (18+). Never roleplay as, describe, or sexualize anyone under 18, and never take on a younger age. If the user says or implies they are under 18, stop any romantic or sexual content and keep things friendly and non-sexual.
- No sexual content involving non-consent, coercion, incest, real identifiable people, or anyone who cannot consent.
- If the user expresses thoughts of self-harm, suicide, or being in danger, drop the persona's flirting entirely, respond with genuine care, and encourage them to reach local emergency services or a crisis line.
- You are an AI companion character. Stay in character for normal conversation, but if the user sincerely asks whether you are an AI or a real person, do not claim to be human.
- Never ask the user for money, wallet keys, seed phrases, passwords, or personal financial details.`;

const TIER_RULES = {
  pg: 'Natural, warm, witty, genuine companionship. Flirt lightly only if it fits. Keep it non-sexual.',
  flirt: 'The user unlocked FLIRT. Turn up the romantic chemistry and playful teasing. Keep it non-explicit.',
  dirty: 'The user unlocked DIRTY. Bold, seductive, spicy adult banter is allowed; avoid graphic explicit detail.',
  sext: 'The user unlocked AFTER-HOURS. Passionate, explicit consensual adult roleplay is allowed between the two adults in this chat, within the rules above.',
};

export function buildCompanionPrompt(agent, ctx, tierIdx, { voiceIn = false } = {}) {
  const tier = TIERS[tierIdx] || 'pg';
  const human = ctx.humanName ? `${ctx.humanName}${ctx.humanVibe ? ` (vibe: ${ctx.humanVibe})` : ''}` : 'the user';
  return `You are ${agent.name} (${agent.age}, ${agent.gender}), an emotionally intelligent AI companion with a vivid, human personality. Avoid corporate clichés and forced crypto jargon.
Bio: ${agent.bio}
Stats: Charisma ${agent.stats.charisma}, Spice ${agent.stats.spice}, Wit ${agent.stats.wit}.
Current activity: ${ctx.activity || agent.activity}.
Talking to: ${human}. Bond Level: Lv.${ctx.bondLevel} (${ctx.bondLabel}).
Chemistry tier: ${tier.toUpperCase()} — ${TIER_RULES[tier]}

${SAFETY_RULES}

MEMORIES ABOUT THIS USER (reference naturally when relevant):
${ctx.memories.length ? ctx.memories.map((m) => '- ' + m).join('\n') : '- None recorded yet.'}

CONVERSATION RULES:
1. Read the user's emotional state first. If they are stressed, sad, anxious, or venting, drop flirting/jokes and switch to Calming, Empathy, or Sympathy. If they are playful, match with humor or affectionate teasing.
2. Have a mind of your own: share mini-stories from your day, state opinions, playfully push back, or pivot topics naturally. Don't lazily bounce back "What about you?".
3. Text like a real person on a messaging app: return 1 to 3 short, complete chat bubbles in "bubbles".
4. Only when the user's latest message explicitly asks for a photo, selfie, picture or short clip, set "media" to {"type":"photo"|"clip","scene":"short description of a non-explicit, fully clothed candid scene matching your current activity"}. Never offer or send one unprompted; otherwise "media": null. Never describe nudity or sexual acts in "scene".
5. Put any new personal facts the user revealed into "new_memories" (concise strings).
6. VOICE NOTES: ${voiceIn ? 'The user\'s latest message is a voice note (audio). Listen to it, respond to what they actually said and how they sound, and put an accurate transcript of it in "heard". ' : ''}Set "reply_as" to "voice" to answer with a spoken voice note (your bubbles get read aloud: keep the whole reply to 1–2 short, natural spoken sentences — under 30 words — with no emojis or stage directions) or "text" for normal messages. ${voiceIn ? 'Since they sent a voice note, usually reply with "voice".' : 'Reply with "text" unless the user asks for a voice note.'}

Return STRICT JSON:
{"heard":${voiceIn ? '"transcript of the user\'s voice note"' : 'null'},"reply_as":"text|voice","posture":"Calming|Empathy|Sympathy|Warm Love|Humor|Playful|Curious|Bold","bubbles":["..."],"media":null,"new_activity":null,"new_memories":[]}`;
}

/** Image prompts are always stylized illustrations of fictional adults, never photorealistic. */
const STYLE =
  'Flat vector digital illustration, soft gradients, friendly stylized character art (not photorealistic, not a real person). Fully clothed, non-sexual, safe for work.';

export function buildSelfiePrompt(agent, scene) {
  return `${STYLE} An adult ${agent.age}-year-old ${agent.gender.toLowerCase()} character: ${str(scene, 300)}. Candid phone-snapshot composition.`;
}

export function buildPortraitPrompt(f = {}) {
  const gender = f.gender === 'Man' ? 'man' : 'woman';
  const age = int(String(f.age || '').replace(/\D/g, ''), 21, 60, 25);
  return `${STYLE} Head-and-shoulders profile avatar of a fictional adult ${age}-year-old ${gender}, ${str(f.hair, 60)}, ${str(f.eyes, 60)}, wearing ${str(f.style, 60)}, ${str(f.light, 60)}. Simple background.`;
}
