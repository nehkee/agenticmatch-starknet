import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUSE_AGENTS } from '../src/data/agents.js';
import { decideLike, matchChance, sharedInterests, MISS_STREAK_BOOST } from '../src/lib/matching.js';

// Deterministic random numbers.
function seeded(seed) {
  let x = seed;
  return () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

test('matching: a right swipe is not an automatic match', () => {
  const rand = seeded(7);
  const user = { pace: 'pursued', interests: ['hiking', 'cooking'], about: 'Nurse, night owl' };
  const results = HOUSE_AGENTS.flatMap((a) => Array.from({ length: 20 }, () => decideLike(a, user, rand)));
  const yes = results.filter((r) => r.yes).length / results.length;
  assert.ok(yes > 0.2 && yes < 0.7, `match rate ${yes}`);
  // Most matches are not instant, and a "no" always takes a while.
  assert.ok(results.filter((r) => r.yes && r.delayMs === 0).length < results.filter((r) => r.yes).length / 2);
  assert.ok(results.filter((r) => !r.yes).every((r) => r.delayMs >= 20 * 60_000));
});

test('matching: shared interests raise the chance; a losing streak gets a boost', () => {
  const sienna = HOUSE_AGENTS.find((a) => a.handle === 'sienna');
  assert.deepEqual(sharedInterests(sienna, ['film photography', 'knitting']), ['film photography']);
  const none = matchChance(sienna, { interests: ['knitting'] });
  const some = matchChance(sienna, { interests: ['film photography', 'vinyl'] });
  assert.ok(some > none);
  assert.ok(matchChance(sienna, { interests: ['knitting'], missStreak: MISS_STREAK_BOOST }) > none);
  for (const a of HOUSE_AGENTS) {
    const c = matchChance(a, {});
    assert.ok(c >= 0.12 && c <= 0.85);
  }
});
