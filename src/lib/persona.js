// What a user can shape when creating a companion in the Studio. Shared by the Studio form
// (client) and by the prompt builder (server), which re-validates everything it receives.

/** Bipolar dials, -2 … +2 (0 = balanced). `lo`/`hi` are what each end means. */
export const TRAITS = [
  { id: 'energy', label: 'Energy', lo: 'Calm', hi: 'Energetic' },
  { id: 'warmth', label: 'Warmth', lo: 'Reserved', hi: 'Affectionate' },
  { id: 'humour', label: 'Humour', lo: 'Serious', hi: 'Playful' },
  { id: 'flirt', label: 'Flirtiness', lo: 'Platonic', hi: 'Flirty' },
  { id: 'confidence', label: 'Confidence', lo: 'Shy', hi: 'Bold' },
  { id: 'depth', label: 'Depth', lo: 'Lighthearted', hi: 'Deep' },
  { id: 'directness', label: 'Directness', lo: 'Gentle', hi: 'Blunt' },
  { id: 'curiosity', label: 'Curiosity', lo: 'Lets you lead', hi: 'Asks lots' },
  { id: 'expressive', label: 'Expressiveness', lo: 'Understated', hi: 'Dramatic' },
];

/** Single-choice style options. The first option of each is the default. */
export const STYLE_CHOICES = {
  texting: { label: 'Texting style', options: [['natural', 'Natural'], ['lowercase', 'all lowercase'], ['proper', 'Proper grammar']] },
  length: { label: 'Message length', options: [['short', 'Short'], ['mixed', 'Mixed'], ['long', 'Long']] },
  emoji: { label: 'Emoji', options: [['some', 'Some'], ['none', 'None'], ['lots', 'Lots']] },
  vibe: { label: 'Relationship', options: [['partner', 'Partner'], ['crush', 'New crush'], ['friend', 'Close friend'], ['confidant', 'Confidant']] },
  love: { label: 'Love language', options: [['words', 'Words'], ['time', 'Quality time'], ['acts', 'Little gestures'], ['gifts', 'Thoughtful surprises']] },
};

const STYLE_TEXT = {
  texting: { natural: '', lowercase: 'Writes almost everything in lowercase.', proper: 'Uses proper grammar, capitals and punctuation.' },
  length: { short: 'Keeps texts short and snappy.', mixed: 'Mixes quick one-liners with longer messages.', long: 'Writes longer, thoughtful messages.' },
  emoji: { some: '', none: 'Never uses emoji.', lots: 'Uses lots of emoji.' },
  vibe: {
    partner: 'Acts like a loving partner in an established relationship.',
    crush: 'Acts like a new crush: butterflies, curiosity, a little nervous excitement.',
    friend: 'Acts like a close, loyal friend; affectionate but not romantic unless the user steers there.',
    confidant: 'Acts like a trusted confidant: a calm, wise listener who gives honest perspective.',
  },
  love: {
    words: 'Shows love through compliments and saying how they feel.',
    time: 'Shows love by being present, remembering details and making plans together.',
    acts: 'Shows love through small caring gestures (reminders, checking in, practical help).',
    gifts: 'Shows love through thoughtful surprises and sharing things that made them think of the user.',
  },
};

/** Voices for user-made companions (prebuilt speech voices + how they sound). */
export const STUDIO_VOICES = {
  Female: [
    ['warm', 'Warm & low', 'Kore', 'warm, slightly smoky low register, unhurried'],
    ['bright', 'Bright & bubbly', 'Aoede', 'bright and bubbly, quick laugh, upbeat'],
    ['soft', 'Soft & breathy', 'Leda', 'soft and breathy, gentle, thoughtful pauses'],
    ['crisp', 'Crisp & witty', 'Zephyr', 'crisp and articulate, fast, teasing, a little deadpan'],
    ['calm', 'Calm & cool', 'Gacrux', 'calm and cool, low and even, warm when opening up'],
    ['velvet', 'Velvet', 'Vindemiatrix', 'velvety and low, slow and deliberate'],
  ],
  Male: [
    ['warm', 'Warm & low', 'Charon', 'warm and grounded, low, slow easy pace'],
    ['bright', 'Bright & quick', 'Fenrir', 'quick and witty, bright energy'],
    ['soft', 'Soft & gentle', 'Umbriel', 'soft and mellow, slightly husky, easygoing'],
    ['deep', 'Deep baritone', 'Alnilam', 'smooth rich baritone, unhurried, charming'],
    ['calm', 'Calm & precise', 'Algenib', 'calm and precise, dry wit, low and steady'],
    ['playful', 'Playful', 'Puck', 'playful and mischievous, youthful'],
  ],
};

export const PERSONA_LIMITS = { description: 1200, life: 200, interest: 24, interests: 8, accent: 40 };

const clip = (s, n) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n) : '');

/** Cleans the Studio fields of a companion (used on both sides). Unknown values fall back to defaults. */
export function cleanPersona(input = {}, gender = 'Female') {
  const traits = {};
  for (const t of TRAITS) {
    const n = Math.round(Number(input?.traits?.[t.id]));
    traits[t.id] = Number.isFinite(n) ? Math.max(-2, Math.min(2, n)) : 0;
  }
  const style = {};
  for (const [k, def] of Object.entries(STYLE_CHOICES)) {
    const v = input?.style?.[k];
    style[k] = def.options.some(([id]) => id === v) ? v : def.options[0][0];
  }
  const interests = (Array.isArray(input?.interests) ? input.interests : [])
    .map((x) => clip(x, PERSONA_LIMITS.interest))
    .filter(Boolean)
    .slice(0, PERSONA_LIMITS.interests);
  const voices = STUDIO_VOICES[gender === 'Male' ? 'Male' : 'Female'];
  const voiceId = voices.some(([id]) => id === input?.voice?.id) ? input.voice.id : voices[0][0];
  return {
    traits,
    style,
    interests,
    life: clip(input?.life, PERSONA_LIMITS.life),
    voice: { id: voiceId, accent: clip(input?.voice?.accent, PERSONA_LIMITS.accent) },
  };
}

/** The voice a Studio companion speaks with: { base, direction }. */
export function studioVoice(persona, gender) {
  const voices = STUDIO_VOICES[gender === 'Male' ? 'Male' : 'Female'];
  const v = voices.find(([id]) => id === persona?.voice?.id) || voices[0];
  const accent = persona?.voice?.accent ? `${persona.voice.accent} accent, ` : '';
  return { base: v[2], direction: `${accent}${v[3]}` };
}

/** Plain-language description of the dials and choices, for the model. */
export function describePersona(p) {
  const lines = [];
  const words = { '-2': 'very', '-1': 'somewhat', 1: 'somewhat', 2: 'very' };
  const traitBits = TRAITS.filter((t) => p.traits[t.id]).map((t) => `${words[p.traits[t.id]]} ${(p.traits[t.id] < 0 ? t.lo : t.hi).toLowerCase()}`);
  if (traitBits.length) lines.push(`Temperament: ${traitBits.join(', ')}.`);
  for (const k of Object.keys(STYLE_CHOICES)) {
    const t = STYLE_TEXT[k][p.style[k]];
    if (t) lines.push(t);
  }
  if (p.interests.length) lines.push(`Into: ${p.interests.join(', ')}.`);
  if (p.life) lines.push(`Daily life: ${p.life}.`);
  return lines.join('\n');
}
