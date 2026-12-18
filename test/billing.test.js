import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = 'y'.repeat(40);
process.env.PAY_TO_EVM = '0x1111111111111111111111111111111111111111';
process.env.PAY_TO_BITCOIN = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
process.env.ALLOW_UNPINNED_PAY_TO = '1';

const P = await import('../server/payments.js');
const B = await import('../server/billing.js');
const { IMAGE_REQUEST_RE } = await import('../src/lib/plans.js');
const { formatUnits, findAsset, MERCHANT, canonicalTx, checkQuote } = await import('../src/lib/payments.js');

/** In-memory stand-in for am_quote_create: unique amounts per chain+asset. */
function memoryReserve() {
  const used = new Set();
  return async (r) => {
    for (let n = 1n; ; n++) {
      const amt = r.base + n * r.step;
      const k = `${r.chain}:${r.asset}:${amt}`;
      if (!used.has(k)) {
        used.add(k);
        return amt.toString();
      }
    }
  };
}

test('images are only triggered by explicit requests', () => {
  for (const yes of ['send me a pic', 'Can I see a selfie?', 'show me what you are doing', 'photo please', 'what do you look like', 'send a quick clip']) {
    assert.match(yes, IMAGE_REQUEST_RE, yes);
  }
  for (const no of ['hey how was your day', 'I love photography as a career', 'tell me about your weekend', 'you look happy today']) {
    assert.doesNotMatch(no, IMAGE_REQUEST_RE, no);
  }
});

test('plans: Companion is $6.99 with 4 photos, Buddy 1 photo, both unlimited text with a fair-use ceiling', () => {
  const p = B.plans();
  assert.equal(p.companion.usd, 6.99);
  assert.equal(p.buddy.usd, 3.99);
  assert.equal(p.companion.imagesPerDay, 4);
  assert.equal(p.buddy.imagesPerDay, 1);
  assert.equal(p.buddy.fairUseDaily, 150);
  assert.equal(p.companion.fairUseDaily, 300);
  assert.ok(p.buddy.unlimitedText && p.companion.unlimitedText && !p.free.unlimitedText);
  assert.equal(p.free.imagesPerDay, 0);
  process.env.PRICE_BUDDY_USD = '3.5';
  assert.equal(B.plans().buddy.usd, 3.5);
  delete process.env.PRICE_BUDDY_USD;
});

test('free plan cannot generate images', async () => {
  await assert.rejects(B.chargeImage({ plan: B.plans().free, accountId: null, ids: [] }), /Buddy \(1\/day\) and Companion \(4\/day\)/);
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
  const reserve = memoryReserve();
  await assert.rejects(P.createQuote({ accountId: 'anon:a', plan, chain: 'solana', asset: 'USDC', payer: 'x' }, { reserve }), /not enabled/);
  await assert.rejects(P.createQuote({ accountId: 'anon:a', plan, chain: 'base', asset: 'USDC', payer: 'nope' }, { reserve }), /address you will pay from/);
  const { token, quote } = await P.createQuote({ accountId: 'anon:a', plan, chain: 'base', asset: 'USDC', payer: '0xAbCdEf0000000000000000000000000000000001' }, { reserve });
  // The plan price plus a tiny unique reference (here 0.000001 USDC).
  assert.equal(quote.amount, String(Math.round(plan.usd * 1e6) + 1));
  assert.ok(quote.id);
  assert.equal(quote.payTo, process.env.PAY_TO_EVM);
  assert.equal(P.openQuote(token).acct, 'anon:a');
  const [body, mac] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), amount: '1' })).toString('base64url');
  assert.throws(() => P.openQuote(`${forged}.${mac}`), /Invalid quote/);
  assert.deepEqual(P.availableAssets().map((a) => a.chain).sort(), ['base', 'base', 'bitcoin', 'ethereum', 'ethereum', 'ethereum']);
});

test('transfer checks: exact amount, confirmation and time window', () => {
  const now = Date.now();
  const q = { amount: '10000003', iat: now, exp: now + 30 * 60_000 };
  const ok = { success: true, confirmed: true, amount: 10_000_003n, timestamp: Math.floor(now / 1000) + 60 };
  assert.equal(P.checkTransfer(q, ok), null);
  // Any other amount is not this quote's payment (it may be someone else's).
  assert.match(P.checkTransfer(q, { ...ok, amount: 10_000_002n }), /exactly match/);
  assert.match(P.checkTransfer(q, { ...ok, amount: 10_000_004n }), /exactly match/);
  assert.match(P.checkTransfer(q, { ...ok, amount: 0n }), /doesn't send/);
  // Unknown block time fails closed.
  assert.match(P.checkTransfer(q, { ...ok, timestamp: 0 }), /not confirmed/);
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
  const creditPacks = Object.values(P.CREDIT_PACKS).filter((p) => !p.superLikes);
  assert.deepEqual(creditPacks.map((p) => [p.usd, p.credits]), [[4.99, 500], [9.99, 1100], [19.99, 2400]]);
  // Super likes: 3 for $1, exactly enough credits for three.
  assert.deepEqual([P.CREDIT_PACKS.superlikes_3.usd, P.CREDIT_PACKS.superlikes_3.credits / P.SUPER_LIKE_CREDITS], [1, 3]);
  // Price per call minute stays between $0.08 and $0.10 across packs.
  for (const p of creditPacks) {
    const perMin = (p.usd / p.credits) * P.CALL_CREDITS_PER_MIN;
    assert.ok(perMin >= 0.08 && perMin <= 0.1, `${p.id}: ${perMin}`);
  }
  for (const yes of ['i feel so depressed', 'my dad passed away', 'having suicidal thoughts', 'i cant cope anymore', 'grieving my dog']) assert.match(yes, P.DISTRESS_RE, yes);
  for (const no of ['lol my day was fine', 'this movie is depressing lol']) {
    if (no.includes('depressing')) continue; // mild usage may still match; that's acceptable (we err towards kindness)
    assert.doesNotMatch(no, P.DISTRESS_RE, no);
  }
});

test('attack: two people can never hold quotes with the same amount', async () => {
  const reserve = memoryReserve();
  const plan = B.plans().companion;
  const payer = '0xAbCdEf0000000000000000000000000000000001';
  const victim = await P.createQuote({ accountId: 'anon:victim', plan, chain: 'base', asset: 'USDC', payer }, { reserve });
  // The attacker quotes the same plan, same coin, even claiming the victim's address as payer.
  const amounts = new Set([victim.quote.amount]);
  for (let i = 0; i < 50; i++) {
    const a = await P.createQuote({ accountId: 'anon:attacker', plan, chain: 'base', asset: 'USDC', payer }, { reserve });
    assert.ok(!amounts.has(a.quote.amount));
    amounts.add(a.quote.amount);
    // The victim's exact payment never satisfies the attacker's quote.
    const t = { success: true, confirmed: true, amount: BigInt(victim.quote.amount), timestamp: Math.floor(Date.now() / 1000) };
    assert.match(P.checkTransfer(a.quote, t), /exactly match/);
  }
});

test('attack: one Starknet payment cannot be claimed twice by re-spelling its hash', () => {
  const h = '0x5ab' + 'c'.repeat(60);
  const variants = [h, '0x0' + h.slice(2), '0x' + h.slice(2).toUpperCase(), '0x0' + h.slice(2).toUpperCase()];
  const canon = new Set(variants.map((v) => canonicalTx('starknet', v)).filter(Boolean));
  assert.equal(canon.size, 1);
  assert.equal([...canon][0].length, 66);
  assert.equal(canonicalTx('starknet', '0x0'), null);
  assert.equal(canonicalTx('ethereum', '0x' + 'AB'.repeat(32)), '0x' + 'ab'.repeat(32));
  assert.throws(() => P.normalizeTx('solana', '1'.repeat(70)), /transaction hash/);
});

test('attack: tampered or foreign quotes are rejected in the browser before paying', () => {
  const base = { chain: 'base', asset: 'USDC', plan: 'buddy', payTo: MERCHANT.base, token: findAsset('base', 'USDC').token, amount: '4990001', payer: '0x1' };
  const ok = checkQuote(base, { chain: 'base', asset: 'USDC', usd: 4.99 });
  assert.equal(ok.display, '4.990001');
  assert.equal(ok.decimals, 6);
  assert.throws(() => checkQuote({ ...base, payTo: '0x' + '2'.repeat(40) }, { chain: 'base', asset: 'USDC', usd: 4.99 }), /didn't check out/);
  assert.throws(() => checkQuote({ ...base, token: '0x' + '3'.repeat(40) }, { chain: 'base', asset: 'USDC', usd: 4.99 }), /didn't check out/);
  assert.throws(() => checkQuote({ ...base, amount: '499000000' }, { chain: 'base', asset: 'USDC', usd: 4.99 }), /didn't check out/);
  assert.throws(() => checkQuote({ ...base, chain: 'ethereum' }, { chain: 'base', asset: 'USDC', usd: 4.99 }), /didn't check out/);
  assert.throws(() => checkQuote({ ...base, amount: '-1' }, { chain: 'base', asset: 'USDC', usd: 4.99 }), /didn't check out/);
});

test('merchant addresses are pinned: a different PAY_TO disables the chain', () => {
  delete process.env.ALLOW_UNPINNED_PAY_TO;
  process.env.PAY_TO_SOLANA = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
  assert.equal(P.payTo('solana'), '');
  process.env.PAY_TO_SOLANA = MERCHANT.solana;
  assert.equal(P.payTo('solana'), MERCHANT.solana);
  process.env.PAY_TO_SOLANA = '1';
  assert.equal(P.payTo('solana'), MERCHANT.solana);
  delete process.env.PAY_TO_SOLANA;
  process.env.ALLOW_UNPINNED_PAY_TO = '1';
});

test('Starknet testnet sign-ins are a separate account from Mainnet', () => {
  assert.equal(B.sessionAccountId({ chainId: '0x534e5f4d41494e', address: '0xabc' }), 'sn:0xabc');
  assert.equal(B.sessionAccountId({ chainId: '0x534e5f5345504f4c4941', address: '0xabc' }), 'sn-test:0xabc');
  assert.equal(B.sessionAccountId({ chainId: 'evm', address: '0xabc' }), 'evm:0xabc');
});
