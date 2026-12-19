import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = 'z'.repeat(40);

const { HOUSE_AGENTS, RETIRED_AGENTS, HOUSE_BY_HANDLE, LEGENDS } = await import('../src/data/agents.js');
const { buildCompanionPrompt, buildCallPrompt, resolveAgent, sanitizeContext, adultWorkNotes } = await import('../server/prompts.js');
const { FREE_SWIPES_PER_DAY } = await import('../src/lib/plans.js');
const { requireLegendUnlock } = await import('../server/billing.js');
const { HttpError } = await import('../server/http.js');

const LEGEND_HANDLES = ['shakespeare', 'cleopatra', 'caesar', 'antony', 'nero', 'napoleon', 'alexander', 'genghis', 'kublai', 'washington',
  'adam', 'eve', 'seneca', 'epictetus', 'socrates', 'plato', 'jesus', 'peter', 'paul', 'john_baptist'];
const ADULT = ['valentina', 'jasmine', 'ruby', 'dante', 'jaxon', 'andre'];
const req = () => new Request('https://example.test/api/chat', { headers: {} });

test('roster: thirty regular companions plus the twenty Legends, untouched', () => {
  const regular = HOUSE_AGENTS.filter((a) => !a.legend);
  assert.equal(regular.length, 30);
  assert.deepEqual(HOUSE_AGENTS.filter((a) => a.legend).map((a) => a.handle).sort(), [...LEGEND_HANDLES].sort());
  assert.equal(LEGENDS.length, 20);
  for (const a of HOUSE_AGENTS.filter((x) => x.legend)) assert.ok(!a.adultWork, `${a.handle} must not carry adult work`);
});

test('roster: adult-work characters are in the thirty, adults, clothed in their portraits', () => {
  const adult = HOUSE_AGENTS.filter((a) => a.adultWork);
  assert.deepEqual(adult.map((a) => a.handle).sort(), [...ADULT].sort());
  for (const a of adult) {
    assert.ok(!a.legend);
    assert.ok(a.age >= 26, `${a.handle} is ${a.age}`);
    assert.ok(a.adultWork.length > 10);
  }
  assert.equal(adult.filter((a) => a.gender === 'Female').length, 3);
  assert.equal(adult.filter((a) => a.gender === 'Male').length, 3);
});

test('roster: retired companions leave discovery but old chats still resolve', () => {
  assert.equal(RETIRED_AGENTS.length, 48);
  for (const a of RETIRED_AGENTS) {
    assert.ok(a.retired);
    assert.ok(!HOUSE_AGENTS.some((x) => x.handle === a.handle), `${a.handle} still in the deck`);
    assert.equal(HOUSE_BY_HANDLE[a.handle], a);
    assert.equal(resolveAgent({ handle: a.handle }).handle, a.handle);
  }
});

test('roster: adult-work notes forbid selling anything real and leave the tier rules alone', () => {
  const a = resolveAgent({ handle: 'valentina' });
  const notes = adultWorkNotes(a);
  assert.match(notes, /Never promote, sell, price or arrange anything real/);
  assert.match(notes, /under 18/);
  assert.match(notes, /doesn't change the chemistry tier/);
  const p = buildCompanionPrompt(a, sanitizeContext({}), 0);
  assert.ok(p.includes(notes));
  const plain = buildCompanionPrompt(resolveAgent({ handle: 'liam' }), sanitizeContext({}), 0);
  assert.doesNotMatch(plain, /YOUR WORK:/);
  assert.equal(adultWorkNotes(resolveAgent({ handle: 'socrates' })), '');
  assert.match(buildCallPrompt(a, sanitizeContext({}), 0), /YOUR WORK:/);
});

test('free plan: ten swipes a day', () => {
  assert.equal(FREE_SWIPES_PER_DAY, 10);
});

test('legend lock: only Legends are gated, and a missing database fails closed in production only', async () => {
  const saved = { ...process.env };
  delete process.env.SUPABASE_URL;
  try {
    await requireLegendUnlock(req(), resolveAgent({ handle: 'liam' }));
    await requireLegendUnlock(req(), resolveAgent({ handle: 'socrates' }));
    process.env.VERCEL_ENV = 'production';
    await requireLegendUnlock(req(), resolveAgent({ handle: 'liam' }));
    await assert.rejects(requireLegendUnlock(req(), resolveAgent({ handle: 'socrates' })), (e) => e instanceof HttpError && e.status === 503);
  } finally {
    process.env = saved;
  }
});

test('legend lock: errors carry a machine-readable code', () => {
  const e = new HttpError(402, 'locked', { code: 'legend_locked' });
  assert.equal(e.status, 402);
  assert.equal(e.code, 'legend_locked');
  assert.equal(new HttpError(400, 'x').code, undefined);
});
