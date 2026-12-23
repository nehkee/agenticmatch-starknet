// Spaces and browsing (Growth Pilot, phase 2).
// Three spaces, each with its own rules: Companions (18+, flirty at most), Legends (PG) and
// People (verified real humans; coming soon). Browsing inside a space: Trending, New,
// Categories, Following and Search. Nothing here reads chats.
import { commonGround } from '../lib/matching.js';

export const SPACES = [
  { id: 'companions', label: 'Companions', icon: '💘', blurb: 'AI companions · 18+ · friendly to flirty' },
  { id: 'legends', label: 'Legends', icon: '🏛️', blurb: 'Figures from history · PG · a Super Like to talk' },
  { id: 'people', label: 'People', icon: '✓', blurb: 'Verified real creators and hosts · coming soon' },
];
export const SPACE_IDS = SPACES.map((s) => s.id);

/** Which space an agent belongs to. Studio companions live with the companions. */
export const spaceOf = (a) => (a?.legend ? 'legends' : 'companions');

/** When a character joined discovery (for "New"). Anyone not listed counts as an original. */
const ADDED = {
  // Returned in the Growth Pilot, phase 1.
  rosa: '2026-12-20', mira: '2026-12-20', talia: '2026-12-20', ryan: '2026-12-20', samir: '2026-12-20', jun: '2026-12-20',
  // Philosophers and figures of scripture.
  adam: '2026-12-18', eve: '2026-12-18', seneca: '2026-12-18', epictetus: '2026-12-18', socrates: '2026-12-18',
  plato: '2026-12-18', jesus: '2026-12-18', peter: '2026-12-18', paul: '2026-12-18', john_baptist: '2026-12-18',
  // The first Legends.
  shakespeare: '2026-12-17', cleopatra: '2026-12-17', caesar: '2026-12-17', antony: '2026-12-17', nero: '2026-12-17',
  napoleon: '2026-12-17', alexander: '2026-12-17', genghis: '2026-12-17', kublai: '2026-12-17', washington: '2026-12-17',
};
export const addedOn = (a) => ADDED[a.handle] || a.createdAt?.slice?.(0, 10) || '2026-11-01';

/** Newest first; ties keep the original order. */
export function newest(list, n = 12) {
  return list
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (addedOn(y.a) > addedOn(x.a) ? 1 : addedOn(y.a) < addedOn(x.a) ? -1 : x.i - y.i))
    .slice(0, n)
    .map((x) => x.a);
}

const likes = (a, words) => a.house && words.some((w) => commonGround(a, { interests: [w] }).length);
const trait = (a, k) => a.persona?.traits?.[k] ?? 0;

const LEGEND_GROUPS = {
  philosophers: ['socrates', 'plato', 'seneca', 'epictetus'],
  rulers: ['cleopatra', 'caesar', 'antony', 'nero', 'napoleon', 'alexander', 'genghis', 'kublai', 'washington'],
  scripture: ['adam', 'eve', 'jesus', 'peter', 'paul', 'john_baptist'],
  writers: ['shakespeare', 'seneca', 'plato'],
};

export const CATEGORIES = {
  legends: [
    { id: 'philosophers', label: '🦉 Philosophers', match: (a) => LEGEND_GROUPS.philosophers.includes(a.handle) },
    { id: 'rulers', label: '👑 Rulers & generals', match: (a) => LEGEND_GROUPS.rulers.includes(a.handle) },
    { id: 'scripture', label: '📜 Scripture', match: (a) => LEGEND_GROUPS.scripture.includes(a.handle) },
    { id: 'writers', label: '✒️ Writers', match: (a) => LEGEND_GROUPS.writers.includes(a.handle) },
  ],
  companions: [
    { id: 'calm', label: '🌙 Calm & deep', match: (a) => trait(a, 'energy') <= -1 || trait(a, 'depth') >= 2 },
    { id: 'funny', label: '😂 Funny', match: (a) => trait(a, 'humour') >= 2 },
    { id: 'gamers', label: '🎮 Gamers', match: (a) => likes(a, ['gaming']) },
    { id: 'creative', label: '🎨 Creative', match: (a) => likes(a, ['music', 'art', 'photography', 'film']) },
    { id: 'active', label: '🏃 Active', match: (a) => likes(a, ['fitness', 'hiking']) },
    { id: 'foodies', label: '🍜 Foodies', match: (a) => likes(a, ['cooking', 'coffee']) },
    { id: 'bookish', label: '📚 Bookish', match: (a) => likes(a, ['reading']) },
    { id: 'travel', label: '✈️ Travellers', match: (a) => likes(a, ['travel']) },
  ],
};

/** Categories of a space that have at least one member, with their members. */
export function categoriesFor(space, list) {
  return (CATEGORIES[space] || []).map((c) => ({ ...c, members: list.filter(c.match) })).filter((c) => c.members.length);
}

/** Case-insensitive search over name, city/era, bio and interests. */
export function searchAgents(list, q) {
  const words = String(q || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const named = (a) => words.some((w) => `${a.name} ${a.short || ''}`.toLowerCase().includes(w));
  return list
    .filter((a) => {
      const hay = [a.name, a.short, a.era, a.bio, a.activity, ...(a.persona?.interests || []), a.persona?.life].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((x, y) => Number(named(y)) - Number(named(x))); // name matches first (stable otherwise)
}

/** Ranks by recent chat counts ({handle: n}); characters without counts keep their order after. */
export function trending(list, counts = {}, n = 12) {
  return list
    .map((a, i) => ({ a, i, c: Number(counts[a.handle]) || 0 }))
    .sort((x, y) => y.c - x.c || x.i - y.i)
    .slice(0, n)
    .map((x) => x.a);
}

/** "liam" → "https://host/@liam" (optionally with a referral code). */
export function profileLink(origin, handle, ref = '') {
  const r = String(ref || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
  return `${origin}/@${handle}${r ? `?ref=${r}` : ''}`;
}

/** Cleans a referral code from a URL: lowercase letters, digits, - and _, at most 32. */
export const cleanRef = (raw) => String(raw || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);

/**
 * A fresh random deck order. Each space is shuffled on its own and women and men take turns,
 * starting with either at random, so "Everyone" really shows everyone from the first few
 * swipes (the roster file lists the women first). Anyone else, or the leftovers when one side
 * runs out, is mixed in at random. `rand` is injectable for tests.
 */
export function mixDeck(list, rand = Math.random) {
  const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const out = [];
  for (const space of SPACE_IDS) {
    const inSpace = list.filter((a) => spaceOf(a) === space);
    const sides = shuffle([shuffle(inSpace.filter((a) => a.gender === 'Female')), shuffle(inSpace.filter((a) => a.gender === 'Male'))]);
    const others = shuffle(inSpace.filter((a) => a.gender !== 'Female' && a.gender !== 'Male'));
    const mixed = [];
    while (sides[0].length || sides[1].length) {
      for (const side of sides) if (side.length) mixed.push(side.shift());
    }
    for (const a of others) mixed.splice(Math.floor(rand() * (mixed.length + 1)), 0, a);
    out.push(...mixed);
  }
  return out;
}
