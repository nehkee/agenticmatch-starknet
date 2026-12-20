import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = 'x'.repeat(40);

const { createChallenge, verifyChallenge, readSession } = await import('../server/session.js');
const { resolveAgent, buildCompanionPrompt, sanitizeContext, sanitizeHistory, buildSelfiePrompt } = await import('../server/prompts.js');
const { rateLimiter, checkOrigin } = await import('../server/http.js');
const { parseStrk, formatStrk } = await import('../src/lib/amounts.js');
const { NETWORKS } = await import('../src/lib/networks.js');

const ADDR = '0x0123abc';
const SEPOLIA = NETWORKS.sepolia.chainId;
const okVerifier = async () => true;

test('sign-in: valid signature yields a session that authenticates requests', async () => {
  const { token, typedData } = createChallenge(ADDR, SEPOLIA);
  assert.equal(typedData.domain.chainId, 'SN_SEPOLIA');
  const res = await verifyChallenge({ token, signature: ['0x1', '0x2'], address: ADDR }, { verifySignature: okVerifier });
  assert.ok(res.session, res.error);
  const req = new Request('http://x', { headers: { authorization: `Bearer ${res.session}` } });
  assert.deepEqual(readSession(req), { address: '0x123abc', chainId: SEPOLIA });
});

test('sign-in: rejected signature, wrong address, tampering and expiry all fail', async () => {
  const { token } = createChallenge(ADDR, SEPOLIA);
  assert.equal((await verifyChallenge({ token, signature: [], address: ADDR }, { verifySignature: async () => false })).error, 'Signature rejected');
  assert.equal((await verifyChallenge({ token, signature: [], address: '0x999' }, { verifySignature: okVerifier })).error, 'Address mismatch');
  const [body, mac] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), address: '0x999' })).toString('base64url');
  assert.equal((await verifyChallenge({ token: `${forged}.${mac}`, signature: [], address: '0x999' }, { verifySignature: okVerifier })).error, 'Invalid challenge');
  const later = Date.now() + 11 * 60 * 1000;
  assert.equal((await verifyChallenge({ token, signature: [], address: ADDR }, { now: later, verifySignature: okVerifier })).error, 'Challenge expired');
});

test('sessions: challenge tokens are not accepted as sessions, and sessions expire', async () => {
  const { token } = createChallenge(ADDR, SEPOLIA);
  assert.equal(readSession(new Request('http://x', { headers: { authorization: `Bearer ${token}` } })), null);
  const res = await verifyChallenge({ token, signature: [], address: ADDR }, { verifySignature: okVerifier });
  const req = new Request('http://x', { headers: { authorization: `Bearer ${res.session}` } });
  assert.equal(readSession(req, Date.now() + 25 * 60 * 60 * 1000), null);
});

test('prompts: house agents come from server data, client cannot override them', () => {
  const a = resolveAgent({ handle: '@Sienna', name: 'Someone Else', age: 12 });
  assert.equal(a.name, 'Sienna Brooks');
  assert.equal(a.age, 24);
});

test('prompts: custom agents must be adults and are sanitized', () => {
  assert.throws(() => resolveAgent({ handle: 'kid', age: 16 }), /adults/);
  assert.throws(() => resolveAgent({ handle: 'bad handle!', age: 30 }), /handle/);
  const a = resolveAgent({ handle: 'nadia', age: 24, name: 'N'.repeat(500), stats: { charisma: 999 } });
  assert.equal(a.name.length, 40);
  assert.equal(a.stats.charisma, 100);
});

test('prompts: tier text depends only on the tier argument', () => {
  const a = resolveAgent({ handle: 'maya' });
  const ctx = sanitizeContext({ memories: ['likes jazz'] });
  assert.match(buildCompanionPrompt(a, ctx, 0), /Chemistry tier: PG/);
  assert.doesNotMatch(buildCompanionPrompt(a, ctx, 0), /explicit consensual adult roleplay is allowed/);
  assert.match(buildCompanionPrompt(a, ctx, 3), /Chemistry tier: FLIRT/); // capped (Dec 2026: safe for work)
  for (const t of [0, 3]) assert.match(buildCompanionPrompt(a, ctx, t), /Never roleplay as, describe, or sexualize anyone under 18/);
});

test('prompts: history is capped, merged and ends with a user turn', () => {
  const h = sanitizeHistory([{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }, { role: 'model', text: 'c' }]);
  assert.deepEqual(h.map((x) => x.role), ['user', 'model', 'user']);
  assert.equal(h[0].parts[0].text, 'a\nb');
  assert.equal(sanitizeHistory(Array.from({ length: 100 }, (_, i) => ({ role: i % 2 ? 'model' : 'user', text: 'x' }))).length <= 41, true);
});

test('prompts: images are always stylized and non-explicit', () => {
  const p = buildSelfiePrompt(resolveAgent({ handle: 'liam' }), 'at the beach');
  assert.match(p, /not photorealistic/);
  assert.match(p, /non-sexual/);
});

test('rate limiter allows `limit` hits per window', () => {
  const check = rateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(check('ip', 0), true);
  assert.equal(check('ip', 1), true);
  assert.equal(check('ip', 2), false);
  assert.equal(check('ip', 1001), true);
});

test('origin check allows same-host and blocks other sites', () => {
  const req = (origin) => new Request('http://app.test/api/chat', { method: 'POST', headers: { origin, host: 'app.test' } });
  assert.doesNotThrow(() => checkOrigin(req('https://app.test')));
  assert.throws(() => checkOrigin(req('https://evil.test')), /Origin/);
});

test('STRK amounts parse and format exactly', () => {
  assert.equal(parseStrk('3.5'), 3_500_000_000_000_000_000n);
  assert.equal(parseStrk('25'), 25n * 10n ** 18n);
  assert.equal(formatStrk(parseStrk('3.5')), '3.5');
  assert.equal(formatStrk(parseStrk('10')), '10');
  assert.equal(formatStrk(parseStrk('0.25')), '0.25');
  for (const bad of ['', '.', '1.2.3', '-1', 'abc', '1e3']) assert.throws(() => parseStrk(bad));
});

test('sign-in typed data hashes under SNIP-12 and verifies with a real Stark key', async () => {
  const { ec, typedData: td, stark } = await import('starknet');
  const { buildSignInTypedData } = await import('../src/lib/siws.js');
  const priv = stark.randomAddress(); // a random felt, used as a private key
  const pub = ec.starkCurve.getPublicKey(priv);
  const data = buildSignInTypedData({ chainId: SEPOLIA, nonce: '0x' + 'ab'.repeat(30), issuedAt: 1700000000 });
  const hash = td.getMessageHash(data, ADDR);
  const sig = ec.starkCurve.sign(hash, priv);
  assert.equal(ec.starkCurve.verify(sig, hash, pub), true);
  assert.notEqual(td.getMessageHash({ ...data, message: { ...data.message, nonce: '0x1' } }, ADDR), hash);
});

test('EVM sign-in: a real personal_sign signature verifies; tampering fails', async () => {
  const { secp256k1 } = await import('@noble/curves/secp256k1');
  const { keccak_256 } = await import('@noble/hashes/sha3');
  const { createEvmChallenge, verifyEvmChallenge, recoverPersonalSign } = await import('../server/evm.js');
  const priv = secp256k1.utils.randomPrivateKey();
  const pub = secp256k1.getPublicKey(priv, false);
  const addr = '0x' + Buffer.from(keccak_256(pub.subarray(1)).subarray(-20)).toString('hex');
  const signMsg = (msg) => {
    const body = new TextEncoder().encode(msg);
    const digest = keccak_256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${body.length}`), ...body]));
    const s = secp256k1.sign(digest, priv);
    return '0x' + s.toCompactHex() + (27 + s.recovery).toString(16);
  };
  const { token, message } = createEvmChallenge(addr, 'app.test');
  const signature = signMsg(message);
  assert.equal(recoverPersonalSign(message, signature), addr);
  const ok = await verifyEvmChallenge({ token, signature, message });
  assert.ok(ok.session, ok.error);
  const req = new Request('http://x', { headers: { authorization: `Bearer ${ok.session}` } });
  assert.deepEqual(readSession(req), { address: addr, chainId: 'evm' });
  assert.equal((await verifyEvmChallenge({ token, signature, message: message + ' ' })).error, 'Message mismatch');
  assert.equal((await verifyEvmChallenge({ token, signature: signMsg('something else'), message })).error, 'Signature rejected');
  // A challenge signs in once.
  const used = new Set();
  const useNonce = async (n) => !used.has(n) && used.add(n);
  assert.ok((await verifyEvmChallenge({ token, signature, message }, Date.now(), useNonce)).session);
  assert.match((await verifyEvmChallenge({ token, signature, message }, Date.now(), useNonce)).error, /already used/);
});

test('Google sign-in: verifies RS256 ID tokens for our client id only', async () => {
  const { generateKeyPairSync, createSign } = await import('node:crypto');
  const { verifyGoogleIdToken, googleSession } = await import('../server/google.js');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keys = [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }];
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const mint = (claims, kid = 'k1') => {
    const h = b64({ alg: 'RS256', kid, typ: 'JWT' });
    const p = b64(claims);
    const s = createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey).toString('base64url');
    return `${h}.${p}.${s}`;
  };
  const clientId = 'abc.apps.googleusercontent.com';
  const good = { iss: 'https://accounts.google.com', aud: clientId, sub: '1234567890', email: 'a@gmail.com', email_verified: true, exp: Math.floor(Date.now() / 1000) + 600 };
  const opts = { keys, clientId };
  assert.equal((await verifyGoogleIdToken(mint(good), opts)).sub, '1234567890');
  await assert.rejects(verifyGoogleIdToken(mint({ ...good, aud: 'other' }), opts), /audience/);
  await assert.rejects(verifyGoogleIdToken(mint({ ...good, iss: 'evil.com' }), opts), /issuer/);
  await assert.rejects(verifyGoogleIdToken(mint({ ...good, exp: 1 }), opts), /expired/);
  await assert.rejects(verifyGoogleIdToken(mint(good, 'nope'), opts), /Unknown signing key/);
  const tampered = mint(good).split('.');
  tampered[1] = b64({ ...good, sub: 'attacker' });
  await assert.rejects(verifyGoogleIdToken(tampered.join('.'), opts), /Bad signature/);
  const s = await googleSession(mint(good), opts);
  const req = new Request('http://x', { headers: { authorization: `Bearer ${s.session}` } });
  assert.deepEqual(readSession(req), { address: '1234567890', chainId: 'google' });
  const { accountIds } = await import('../server/billing.js');
  assert.deepEqual(accountIds(req), ['g:1234567890']);
});

test('texting style: long paragraphs are split into short bubbles without AI punctuation', async () => {
  process.env.SESSION_SECRET ||= 'x'.repeat(40);
  const { humanizeBubbles } = await import('../api/chat.js');
  const out = humanizeBubbles([
    'Beyond that? Good light, the crackle of a vinyl record playing too loud, and finding beauty in ordinary chaos. Oh, and absolutely zero patience for boring small talk — seriously; none.',
    'lol',
    'gotcha.',
  ]);
  assert.ok(out.length >= 3);
  for (const b of out) {
    assert.ok(b.split(/\s+/).length <= 22, b);
    assert.doesNotMatch(b, /[—;]/);
  }
  assert.equal(out.at(-1), 'gotcha');
  assert.ok(out.includes('lol'));
});

test('texting style adapts to age, formality and preference', async () => {
  const { chooseStyle, looksFormal } = await import('../server/prompts.js');
  const { statedAge, humanizeBubbles } = await import('../api/chat.js');
  const base = { userStyle: 'auto', userAge: null, detectedStyle: null };
  assert.equal(chooseStyle(base, ['hey', 'lol wyd']), 'casual');
  assert.equal(chooseStyle({ ...base, userAge: 62 }, ['lol']), 'classic');
  assert.equal(chooseStyle({ ...base, detectedStyle: 'classic' }, ['lol']), 'classic', 'classic is sticky');
  assert.equal(chooseStyle({ ...base, userStyle: 'casual', userAge: 70 }, []), 'casual', 'explicit preference wins');
  assert.equal(chooseStyle(base, ['Good evening, how was your day today?', 'I spent the afternoon in my garden with the roses.']), 'balanced');
  assert.ok(looksFormal('I am not sure what that means, could you explain?'));
  assert.equal(chooseStyle(base, ['hey', "I don't know what this means haha"]), 'classic');
  assert.equal(chooseStyle(base, ['what does ngl mean']), 'classic');
  assert.equal(chooseStyle(base, ['wait what do you mean']), 'classic');
  assert.equal(chooseStyle(base, ['i mean it lol']), 'casual');
  assert.ok(!looksFormal('idk what that means lol'));
  assert.equal(statedAge("I'm 62 years old and retired"), 62);
  assert.equal(statedAge('be there in 20 minutes'), null);
  assert.deepEqual(humanizeBubbles(['That sounds lovely.'], 'classic'), ['That sounds lovely.']);
  assert.deepEqual(humanizeBubbles(['that sounds fun.'], 'casual'), ['that sounds fun']);
});
