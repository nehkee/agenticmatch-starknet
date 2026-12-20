import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SESSION_SECRET = 'z'.repeat(40);

const { cleanCreator, AUDIENCE } = await import('../api/intro.js');
const { HttpError } = await import('../server/http.js');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const billingSrc = readFileSync(new URL('../src/billing.js', import.meta.url), 'utf8');

test('creator waitlist: fields are cleaned and bounded', () => {
  const c = cleanCreator({ action: 'join', consent: true, name: '  Ada\n<b>Love</b>  ', social: '@ada_on_ig', audience: 'large' });
  assert.equal(c.name, 'Ada bLove/b');
  assert.equal(c.social, '@ada_on_ig');
  assert.equal(c.audience, 'large');
  assert.equal(cleanCreator({ action: 'join', consent: true, name: 'x'.repeat(99) }).name.length, 40);
  assert.equal(cleanCreator({ action: 'join', consent: true, name: 'Ada', audience: 'galactic' }).audience, 'small');
  assert.equal(cleanCreator({ action: 'join', consent: true, name: 'Ada', social: '   ' }).social, null);
  assert.deepEqual(AUDIENCE, ['small', 'mid', 'large', 'huge']);
});

test('creator waitlist: joining needs a name and explicit 18+/own-likeness consent', () => {
  assert.throws(() => cleanCreator({ action: 'join', consent: true, name: '  ' }), (e) => e instanceof HttpError && e.status === 400);
  assert.throws(() => cleanCreator({ action: 'join', name: 'Ada' }), /18\+/);
  assert.throws(() => cleanCreator({ action: 'join', consent: 'yes', name: 'Ada' }), /18\+/);
  assert.doesNotThrow(() => cleanCreator({ action: 'status' }));
  assert.doesNotThrow(() => cleanCreator({ action: 'leave' }));
});

test('creator program is labelled as coming soon, and the blue check means verified identity', () => {
  const modal = html.slice(html.indexOf('id="creatorModal"'), html.indexOf('id="ageGate"'));
  assert.match(modal, /Coming soon/);
  assert.match(modal, /Not live yet/);
  assert.match(modal, /Founding creators keep 100% of their tips/);
  assert.match(modal, /first 90 days, then 90%/);
  assert.match(modal, /prove their identity/);
  // Subscribers get the gold star, never the blue check.
  assert.match(billingSrc, /sub-badge/);
  assert.doesNotMatch(billingSrc, /verified-tick/);
  // AI characters are labelled with a sparkle, not a check, so a check never means "AI" or "paid".
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(mainSrc, /bg-sky-400[^"]*">✓</);
});
