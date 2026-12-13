import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUSE_AGENTS } from '../src/data/agents.js';
import { commonGround, decideLike, matchChance, sharedInterests, MISS_STREAK_BOOST } from '../src/lib/matching.js';

// Deterministic random numbers.
function seeded(seed) {
  let x = seed;
  return () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

test('matching: only companions with shared interests can match', () => {
  const rand = seeded(7);
  const user = { pace: 'pursued', interests: ['film photography', 'cooking', 'jazz'], about: '' };
  const withCommon = HOUSE_AGENTS.filter((a) => commonGround(a, user).length);
  const without = HOUSE_AGENTS.filter((a) => !commonGround(a, user).length);
  assert.ok(withCommon.length >= 3 && without.length >= 20, `${withCommon.length} with, ${without.length} without`);
  // Nothing in common: never a match, even after a losing streak.
  for (const a of without) {
    assert.equal(matchChance(a, { ...user, missStreak: 10 }), 0);
    assert.equal(decideLike(a, user, rand).yes, false);
  }
  // Something in common: a real chance, not a sure thing.
  const results = withCommon.flatMap((a) => Array.from({ length: 30 }, () => decideLike(a, user, rand)));
  const yes = results.filter((r) => r.yes).length / results.length;
  assert.ok(yes > 0.3 && yes < 0.9, `match rate ${yes}`);
  assert.ok(results.filter((r) => !r.yes).every((r) => r.delayMs >= 20 * 60_000));
  // No interests at all: no matches.
  assert.ok(HOUSE_AGENTS.every((a) => matchChance(a, { interests: [] }) === 0));
});

test('matching: more in common raises the chance; topics in "about" count too', () => {
  const sienna = HOUSE_AGENTS.find((a) => a.handle === 'sienna');
  assert.deepEqual(sharedInterests(sienna, ['film photography', 'knitting']), ['film photography']);
  const one = matchChance(sienna, { interests: ['film photography'] });
  const two = matchChance(sienna, { interests: ['film photography', 'vinyl'] });
  assert.ok(two > one && one > 0);
  assert.ok(matchChance(sienna, { interests: ['film photography'], missStreak: MISS_STREAK_BOOST }) > one);
  assert.ok(commonGround(sienna, { about: 'I collect vinyl and shoot photos on rooftops' }).length >= 1);
});
