import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SESSION_SECRET = 'z'.repeat(40);

const { HOUSE_AGENTS, HOUSE_BY_HANDLE } = await import('../src/data/agents.js');
const S = await import('../src/data/spaces.js');
const { profilePage } = await import('../api/discover.js');

const companions = HOUSE_AGENTS.filter((a) => S.spaceOf(a) === 'companions');
const legends = HOUSE_AGENTS.filter((a) => S.spaceOf(a) === 'legends');

test('spaces: companions and Legends are split cleanly; People has no AI characters', () => {
  assert.deepEqual(S.SPACE_IDS, ['companions', 'legends', 'people']);
  assert.equal(companions.length, 30);
  assert.equal(legends.length, 20);
  assert.ok(legends.every((a) => a.legend) && companions.every((a) => !a.legend));
  assert.ok(!HOUSE_AGENTS.some((a) => S.spaceOf(a) === 'people'));
});

test('browse: every Legend sits in a category, and companion categories are non-empty', () => {
  const lc = S.categoriesFor('legends', legends);
  for (const a of legends) assert.ok(lc.some((c) => c.members.includes(a)), `${a.handle} has no category`);
  const cc = S.categoriesFor('companions', companions);
  assert.ok(cc.length >= 6, `only ${cc.length} companion categories`);
  for (const c of cc) assert.ok(c.members.length < companions.length, `${c.id} matches everyone`);
});

test('browse: New puts the latest arrivals first; Trending ranks by counts and fills from the deck', () => {
  const n = S.newest(companions, 6).map((a) => a.handle);
  assert.deepEqual([...n].sort(), ['jun', 'mira', 'rosa', 'ryan', 'samir', 'talia']);
  const t = S.trending(legends, { plato: 9, nero: 3 }, 5).map((a) => a.handle);
  assert.equal(t[0], 'plato');
  assert.equal(t[1], 'nero');
  assert.equal(t.length, 5);
});

test('browse: search matches name, city/era and interests, all words required', () => {
  assert.ok(S.searchAgents(legends, 'rome').length >= 2);
  assert.equal(S.searchAgents(legends, 'socrates')[0].handle, 'socrates'); // name first, then people who mention him
  assert.equal(S.searchAgents(companions, '').length, 0);
  assert.equal(S.searchAgents(companions, 'qwzxv').length, 0);
});

test('links: /@handle with a clean referral code', () => {
  assert.equal(S.profileLink('https://x.app', 'liam'), 'https://x.app/@liam');
  assert.equal(S.profileLink('https://x.app', 'liam', 'Anna B!'), 'https://x.app/@liam?ref=annab');
  assert.equal(S.cleanRef('<script>'), 'script');
  assert.equal(S.cleanRef('a'.repeat(50)).length, 32);
});

test('profile page: preview tags, forwards to the app, escapes text, refuses retired or unknown', () => {
  const html = profilePage('socrates', 'https://buddyandme.vercel.app', 'anna');
  assert.match(html, /og:image" content="https:\/\/buddyandme\.vercel\.app\/avatars\/socrates\.webp"/);
  assert.match(html, /og:title" content="Talk to Socrates on Buddy &amp; Me"/);
  assert.match(html, /\/\?u=socrates&ref=anna/);
  assert.match(html, /AI legend/);
  assert.doesNotMatch(html, /<script>[^<]*<\/script>[\s\S]*<script>/); // a single inline script
  assert.equal(profilePage('nobody_here', 'https://x.app'), null);
  const retired = Object.values(HOUSE_BY_HANDLE).find((a) => a.retired);
  assert.equal(profilePage(retired.handle, 'https://x.app'), null);
});

test('app wiring: /@ rewrite, space switcher, browse sheet, stats page', () => {
  const v = JSON.parse(readFileSync('vercel.json', 'utf8'));
  assert.ok(v.rewrites.some((r) => r.source === '/@:handle' && r.destination.startsWith('/api/discover')));
  const html = readFileSync('index.html', 'utf8');
  for (const s of ["setSpace('companions')", "setSpace('legends')", "setSpace('people')", 'id="browseModal"', "setBrowseTab('trending')", "setBrowseTab('search')", 'id="peoplePanel"']) assert.ok(html.includes(s), s);
  const stats = readFileSync('public/stats.html', 'utf8');
  assert.match(stats, /noindex/);
  assert.match(stats, /x-stats-key/);
  const fns = readFileSync('vercel.json', 'utf8');
  assert.ok(fns.includes('api/*.js'));
});

test('gemini: out-of-credits (402) becomes a friendly 503, never a payment prompt for the user', async () => {
  const { generateText } = await import('../server/gemini.js');
  const saved = { fetch: globalThis.fetch, key: process.env.GEMINI_API_KEY, err: console.error };
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = async () => new Response('{"error":{"code":402}}', { status: 402 });
  console.error = () => {};
  try {
    await assert.rejects(generateText('sys', [{ role: 'user', parts: [{ text: 'hi' }] }]), (e) => e.status === 503 && /short break/.test(e.message));
  } finally {
    globalThis.fetch = saved.fetch;
    console.error = saved.err;
    if (saved.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved.key;
  }
});

test('mixDeck: a random order where women and men take turns within each space', async () => {
  const { mixDeck, spaceOf } = await import('../src/data/spaces.js');
  const { HOUSE_AGENTS } = await import('../src/data/agents.js');
  const orders = new Set();
  for (const seed of [1, 42, 2026]) {
    let t = seed; // mulberry32
    const rand = () => {
      t = (t + 0x6d2b79f5) | 0;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
    const deck = mixDeck(HOUSE_AGENTS, rand);
    assert.equal(deck.length, HOUSE_AGENTS.length);
    assert.deepEqual(new Set(deck.map((a) => a.id)), new Set(HOUSE_AGENTS.map((a) => a.id)));
    const companions = deck.filter((a) => spaceOf(a) === 'companions');
    // The first 10 cards (a full old free-swipe allowance) show both women and men, alternating.
    const first10 = companions.slice(0, 10).map((a) => a.gender);
    assert.ok(first10.includes('Female') && first10.includes('Male'));
    for (let i = 1; i < first10.length; i++) assert.notEqual(first10[i], first10[i - 1]);
    orders.add(companions.map((a) => a.id).join());
  }
  assert.ok(orders.size > 1, 'different random numbers give different orders');
});
