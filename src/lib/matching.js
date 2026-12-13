// Whether a house companion likes the user back, and when they answer.
// Pure functions (randomness is passed in) so the rules are testable.

const BASE = { pursued: 0.45, slow: 0.35, talk: 0.5 };
const FLOOR = 0.2;
const CEIL = 0.85;
/** After this many "no"s in a row, the next like gets a boost so nobody is left with nothing. */
export const MISS_STREAK_BOOST = 4;
/** A companion who didn't like you back won't be asked again for this long. */
export const DECLINE_COOLDOWN_MS = 3 * 864e5;

const words = (s) => String(s || '').toLowerCase().match(/[a-zÀ-ɏ]{4,}/g) || [];

/** The user's interests that overlap with the companion's interests, bio or daily life. */
export function sharedInterests(agent, userInterests = []) {
  const theirs = new Set(words([...(agent.persona?.interests || []), agent.bio, agent.persona?.life].join(' ')));
  return userInterests.filter((i) => words(i).some((w) => theirs.has(w) || [...theirs].some((t) => t.startsWith(w) || w.startsWith(t))));
}

const STOP = new Set(['about', 'really', 'things', 'thing', 'people', 'person', 'love', 'like', 'just', 'with', 'from', 'that', 'this', 'have', 'into', 'your', 'when', 'what', 'they', 'them', 'there', 'their', 'would', 'could', 'should', 'being', 'some', 'much', 'very', 'also', 'good', 'great', 'night', 'work', 'life', 'time', 'here']);

/** Interests the user shares with this companion: their listed interests plus topics in their "about" line. */
export function commonGround(agent, { interests = [], about = '' } = {}) {
  const listed = sharedInterests(agent, interests);
  const aboutTopics = (String(about).toLowerCase().match(/[a-z\u00c0-\u024f]{5,}/g) || []).filter((w) => !STOP.has(w));
  const fromAbout = sharedInterests(agent, aboutTopics).filter((w) => !listed.some((l) => l.toLowerCase().includes(w)));
  return [...listed, ...fromAbout.slice(0, 2)];
}

/**
 * Chance (0–1) that the companion likes the user back. Matches are built on common interests:
 * with nothing in common it's 0 (only a super like gets through). Each shared interest adds more.
 */
export function matchChance(agent, { pace = 'pursued', interests = [], about = '', missStreak = 0 } = {}) {
  const shared = commonGround(agent, { interests, about }).length;
  if (!shared) return 0;
  const t = agent.persona?.traits || {};
  let chance = (BASE[pace] ?? BASE.pursued) - 0.1 + 0.15 * Math.min(3, shared);
  chance += 0.04 * (t.warmth || 0) - 0.03 * Math.max(0, t.directness || 0);
  if (missStreak >= MISS_STREAK_BOOST) chance += 0.2;
  return Math.max(FLOOR, Math.min(CEIL, chance));
}

/**
 * The companion's answer to a right swipe: { yes, delayMs }.
 * A "yes" is sometimes instant, usually a little later; a "no" is never announced.
 */
export function decideLike(agent, opts = {}, rand = Math.random) {
  const yes = rand() < matchChance(agent, opts);
  const shy = (agent.persona?.traits?.confidence || 0) < 0;
  const slow = opts.pace === 'slow';
  if (yes && rand() < (shy ? 0.15 : 0.3)) return { yes, delayMs: 0 };
  const [lo, hi] = yes ? (slow ? [10, 90] : [2, 45]) : [20, 120];
  return { yes, delayMs: Math.round((lo + rand() * (hi - lo)) * 60_000) };
}
