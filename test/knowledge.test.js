import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupTargets, worldContext, worldHeadlines, lookupFact, _resetKnowledgeCache } from '../server/knowledge.js';
import { buildCompanionPrompt, worldSection } from '../server/prompts.js';
import { createReplyQueue } from '../src/lib/replyQueue.js';

test('finds the people and things worth looking up', () => {
  assert.deepEqual(lookupTargets('I am Nigerian. You know Bola Tinubu ?')[0], 'Bola Tinubu');
  assert.deepEqual(lookupTargets('do u know tinubu'), ['tinubu']);
  assert.ok(lookupTargets('have you heard about the Super Eagles game').includes('Super Eagles game'));
  assert.deepEqual(lookupTargets('Read up on him real quick'), []);
  assert.deepEqual(lookupTargets('Went to the shop. Tired now'), []);
  assert.deepEqual(lookupTargets('hey how are you'), []);
  assert.deepEqual(lookupTargets('do you know where I left my keys'), []);
  assert.ok(lookupTargets('Burna Boy and Wizkid are both playing Lagos').length <= 2);
});

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    for (const [frag, body] of routes) if (url.includes(frag)) return { ok: true, json: async () => body };
    return { ok: false, json: async () => ({}) };
  };
  fn.calls = calls;
  return fn;
}

test('world headlines come from the daily feed and are cached', async () => {
  _resetKnowledgeCache();
  const f = fakeFetch([['featured', { news: [{ story: '<a href="x">Something</a> big happens in <b>Lagos</b>.' }, { story: 'Second story.' }] }]]);
  const items = await worldHeadlines({ fetchImpl: f, now: Date.UTC(2026, 11, 17) });
  assert.deepEqual(items, ['Something big happens in Lagos.', 'Second story.']);
  assert.ok(f.calls[0].includes('/featured/2026/12/17'));
  await worldHeadlines({ fetchImpl: f, now: Date.UTC(2026, 11, 17) + 60_000 });
  assert.equal(f.calls.length, 1, 'served from cache');
});

test('a fact lookup returns a short Wikipedia summary', async () => {
  _resetKnowledgeCache();
  const f = fakeFetch([
    ['list=search', { query: { search: [{ title: 'Bola Tinubu' }] } }],
    ['page/summary/Bola_Tinubu', { type: 'standard', extract: 'Bola Ahmed Tinubu is a Nigerian politician who has served as the 16th president of Nigeria since 2023.' }],
  ]);
  const fact = await lookupFact('tinubu', { fetchImpl: f });
  assert.match(fact, /^Bola Tinubu: .*president of Nigeria/);
});

test('world context never throws, even when every lookup fails', async () => {
  _resetKnowledgeCache();
  const broken = async () => { throw new Error('offline'); };
  const w = await worldContext('do you know Bola Tinubu?', { fetchImpl: broken });
  assert.deepEqual(w.facts, []);
  assert.ok(Array.isArray(w.headlines));
});

test('the prompt carries the date, the news and the "never play dumb" rule', () => {
  const sec = worldSection({ headlines: ['A thing happened.'], facts: ['Bola Tinubu: president of Nigeria.'] }, new Date(Date.UTC(2026, 11, 17)));
  assert.match(sec, /17 December 2026/);
  assert.match(sec, /A thing happened/);
  assert.match(sec, /president of Nigeria/);
  const agent = { name: 'Amara', age: 26, gender: 'Female', bio: 'x', handle: 'amara', stats: { charisma: 5, spice: 5, wit: 5 }, activity: 'reading' };
  const ctx = { memories: [], bondLevel: 1, bondLabel: 'Stranger' };
  const p = buildCompanionPrompt(agent, ctx, 0, { world: { headlines: ['A thing happened.'], facts: [] } });
  assert.match(p, /KNOW THE WORLD/);
  assert.match(p, /Never play dumb/);
  assert.match(p, /At most one question per reply/);
  assert.match(p, /A thing happened/);
});

// A tiny fake clock for the reply queue.
function clock() {
  let t = 0;
  const timers = new Map();
  let id = 0;
  return {
    now: () => t,
    setTimer: (fn, ms) => (timers.set(++id, { fn, at: t + ms }), id),
    clearTimer: (i) => timers.delete(i),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
  };
}

test('companions wait for you to finish a burst of messages, then reply once', () => {
  const c = clock();
  const fired = [];
  const q = createReplyQueue({ onFire: (id) => fired.push([id, c.now()]), quietMs: () => 6000, ...c });
  q.bump('amara'); // 0 s
  c.advance(3000);
  q.bump('amara'); // second message at 3 s restarts the wait
  c.advance(4000);
  assert.equal(fired.length, 0, 'no reply mid-burst');
  c.advance(2000);
  assert.deepEqual(fired, [['amara', 9000]]);
});

test('typing holds the reply, but never past the maximum wait', () => {
  const c = clock();
  const fired = [];
  const q = createReplyQueue({ onFire: (id) => fired.push(c.now()), quietMs: () => 5000, typingGraceMs: 3000, maxWaitMs: 12000, ...c });
  q.bump('a');
  for (let s = 4; s <= 30; s += 2) {
    c.advance(s === 4 ? 4000 : 2000);
    q.typing('a'); // still typing...
  }
  assert.deepEqual(fired, [12000], 'replied at the 12 s cap');
  q.typing('a');
  c.advance(10000);
  assert.equal(fired.length, 1, 'typing with nothing pending does nothing');
});

test('cancel drops a pending reply', () => {
  const c = clock();
  const fired = [];
  const q = createReplyQueue({ onFire: (id) => fired.push(id), quietMs: () => 5000, ...c });
  q.bump('a');
  q.cancel('a');
  c.advance(30000);
  assert.deepEqual(fired, []);
  assert.equal(q.pending('a'), false);
});
