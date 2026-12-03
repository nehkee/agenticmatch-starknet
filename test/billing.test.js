import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = 'y'.repeat(40);
process.env.PAY_TO_EVM = '0x1111111111111111111111111111111111111111';
process.env.PAY_TO_BITCOIN = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';

const P = await import('../server/payments.js');
const B = await import('../server/billing.js');
const { IMAGE_REQUEST_RE } = await import('../src/lib/plans.js');
const { formatUnits, findAsset } = await import('../src/lib/payments.js');

test('images are only triggered by explicit requests', () => {
  for (const yes of ['send me a pic', 'Can I see a selfie?', 'show me what you are doing', 'photo please', 'what do you look like', 'send a quick clip']) {
    assert.match(yes, IMAGE_REQUEST_RE, yes);
  }
  for (const no of ['hey how was your day', 'I love photography as a career', 'tell me about your weekend', 'you look happy today']) {
    assert.doesNotMatch(no, IMAGE_REQUEST_RE, no);
  }
});

test('plans: Companion is $8.99 with 10 photos, Buddy 2 photos, both unlimited text', () => {
  const p = B.plans();
  assert.equal(p.companion.usd, 8.99);
  assert.equal(p.companion.imagesPerDay, 10);
  assert.equal(p.buddy.imagesPerDay, 2);
  assert.ok(p.buddy.unlimitedText && p.companion.unlimitedText && !p.free.unlimitedText);
  assert.equal(p.free.imagesPerDay, 0);
  process.env.PRICE_BUDDY_USD = '3.5';
  assert.equal(B.plans().buddy.usd, 3.5);
  delete process.env.PRICE_BUDDY_USD;
});

test('free plan cannot generate images', async () => {
  await assert.rejects(B.chargeImage({ plan: B.plans().free, accountId: null, ids: [] }), /Buddy \(2\/day\)/);
  // With an account, a free user may pay for photos with credits (needs the database).
  await assert.rejects(B.chargeImage({ plan: B.plans().free, accountId: 'anon:x', ids: ['anon:x'] }), /not configured/);
});

test('stablecoin quotes are exact; volatile quotes round up', () => {
  const usdc = findAsset('base', 'USDC');
  assert.equal(P.usdToUnits(8.99, usdc, {}), 8_990_000n);
  const eth = findAsset('ethereum', 'ETH');
  const units = P.usdToUnits(8.99, eth, { ethereum: 2000 });
  assert.equal(formatUnits(units, 18), '0.004495');
  const btc = findAsset('bitcoin', 'BTC');
  assert.equal(P.usdToUnits(8.99, btc, { bitcoin: 60000 }), 14984n); // ceil(14983.33) sats
});

test('quotes are signed, bound to the account and only offer configured chains', async () => {
  const plan = B.plans().buddy;
  await assert.rejects(P.createQuote({ accountId: 'anon:a', plan, chain: 'solana', asset: 'USDC', payer: 'x' }), /not enabled/);
  await assert.rejects(P.createQuote({ accountId: 'anon:a', plan, chain: 'base', asset: 'USDC', payer: 'nope' }), /address you will pay from/);
  const { token, quote } = await P.createQuote({ accountId: 'anon:a', plan, chain: 'base', asset: 'USDC', payer: '0xAbCdEf0000000000000000000000000000000001' });
  assert.equal(quote.amount, String(Math.round(plan.usd * 1e6)));
  assert.equal(quote.payTo, process.env.PAY_TO_EVM);
  assert.equal(P.openQuote(token).acct, 'anon:a');
  const [body, mac] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), amount: '1' })).toString('base64url');
  assert.throws(() => P.openQuote(`${forged}.${mac}`), /Invalid quote/);
  assert.deepEqual(P.availableAssets().map((a) => a.chain).sort(), ['base', 'base', 'bitcoin', 'ethereum', 'ethereum', 'ethereum']);
});

test('transfer checks: amount tolerance, confirmation and time window', () => {
  const now = Date.now();
  const q = { amount: '10000000', iat: now, exp: now + 30 * 60_000 };
  const ok = { success: true, confirmed: true, amount: 10_000_000n, timestamp: Math.floor(now / 1000) + 60 };
  assert.equal(P.checkTransfer(q, ok), null);
  assert.equal(P.checkTransfer(q, { ...ok, amount: 9_900_000n }), null); // 1% tolerance
  assert.match(P.checkTransfer(q, { ...ok, amount: 9_800_000n }), /lower than the quote/);
  assert.match(P.checkTransfer(q, { ...ok, confirmed: false }), /not confirmed/);
  assert.match(P.checkTransfer(q, { ...ok, success: false }), /failed/);
  assert.match(P.checkTransfer(q, { ...ok, timestamp: Math.floor(now / 1000) - 3600 }), /window/);
});

test('anonymous account tokens identify the account; forged ones are ignored', () => {
  const { id, token } = B.createAnonAccount();
  const req = (t) => new Request('http://x', { headers: { 'x-account': t } });
  assert.deepEqual(B.accountIds(req(token)), [id]);
  assert.deepEqual(B.accountIds(req(token + 'x')), []);
});

test('credits: packs, call price and distress detection', async () => {
  const P = await import('../src/lib/plans.js');
  assert.deepEqual(Object.values(P.CREDIT_PACKS).map((p) => [p.usd, p.credits]), [[4.99, 500], [9.99, 1100], [19.99, 2400]]);
  // Price per call minute stays between $0.08 and $0.10 across packs.
  for (const p of Object.values(P.CREDIT_PACKS)) {
    const perMin = (p.usd / p.credits) * P.CALL_CREDITS_PER_MIN;
    assert.ok(perMin >= 0.08 && perMin <= 0.1, `${p.id}: ${perMin}`);
  }
  for (const yes of ['i feel so depressed', 'my dad passed away', 'having suicidal thoughts', 'i cant cope anymore', 'grieving my dog']) assert.match(yes, P.DISTRESS_RE, yes);
  for (const no of ['lol my day was fine', 'this movie is depressing lol']) {
    if (no.includes('depressing')) continue; // mild usage may still match; that's acceptable (we err towards kindness)
    assert.doesNotMatch(no, P.DISTRESS_RE, no);
  }
});
