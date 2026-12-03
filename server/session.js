// Stateless, HMAC-signed sign-in challenges and session tokens.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { RpcProvider } from 'starknet';
import { buildSignInTypedData } from '../src/lib/siws.js';
import { networkByChainId } from '../src/lib/networks.js';
import { rpcUrlFor } from './chain.js';

const CHALLENGE_TTL_MS = 10 * 60 * 1000;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function secret() {
  const s = process.env.SESSION_SECRET || '';
  return s.length >= 32 ? s : null;
}

export const sessionsEnabled = () => Boolean(secret());

const b64u = (s) => Buffer.from(s).toString('base64url');
const unb64u = (s) => Buffer.from(s, 'base64url').toString('utf8');

export function sign(kind, payload) {
  const body = b64u(JSON.stringify({ k: kind, ...payload }));
  const mac = createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function open(kind, token) {
  if (!secret() || typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expected = createHmac('sha256', secret()).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(unb64u(body));
    return data.k === kind ? data : null;
  } catch {
    return null;
  }
}

export const normAddr = (a) => '0x' + BigInt(a).toString(16);

/**
 * The app's own origin, used inside sign-in messages. Set APP_ORIGIN in production; otherwise
 * it falls back to the request's (already origin-checked) Origin, then its host.
 */
export function appOrigin(request) {
  if (process.env.APP_ORIGIN) return process.env.APP_ORIGIN.replace(/\/$/, '');
  const origin = request?.headers.get('origin');
  if (origin) return origin;
  const host = (request?.headers.get('x-forwarded-host') || request?.headers.get('host') || 'localhost').split(',')[0].trim();
  return `https://${host}`;
}

export function createChallenge(address, chainId, now = Date.now(), uri = '') {
  const nonce = '0x' + randomBytes(30).toString('hex');
  const issuedAt = Math.floor(now / 1000);
  const challenge = { address: normAddr(address), chainId, nonce, issuedAt, uri };
  return { token: sign('challenge', challenge), typedData: buildSignInTypedData(challenge) };
}

/**
 * Verifies a signed challenge. `verifySignature` is injectable for tests; by default it asks
 * the account contract (via RPC) whether the signature is valid (supports any account type).
 */
export async function verifyChallenge(
  { token, signature, address },
  { now = Date.now(), verifySignature = defaultVerify, useNonce = async () => true } = {},
) {
  const c = open('challenge', token);
  if (!c) return { error: 'Invalid challenge' };
  if (now - c.issuedAt * 1000 > CHALLENGE_TTL_MS) return { error: 'Challenge expired' };
  if (normAddr(address) !== c.address) return { error: 'Address mismatch' };
  if (!networkByChainId(c.chainId)) return { error: 'Unsupported network' };
  const typedData = buildSignInTypedData(c);
  let ok = false;
  try {
    ok = await verifySignature(typedData, signature, c.address, c.chainId);
  } catch {
    ok = false;
  }
  if (!ok) return { error: 'Signature rejected' };
  // Each challenge signs in once.
  if (!(await useNonce(c.nonce))) return { error: 'This sign-in was already used — try again' };
  const exp = now + SESSION_TTL_MS;
  return {
    session: sign('session', { address: c.address, chainId: c.chainId, exp }),
    address: c.address,
    chainId: c.chainId,
    exp,
  };
}

async function defaultVerify(typedData, signature, address, chainId) {
  const provider = new RpcProvider({ nodeUrl: rpcUrlFor(networkByChainId(chainId)) });
  return provider.verifyMessageInStarknet(typedData, signature, address);
}

export function readSession(request, now = Date.now()) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const s = open('session', token);
  if (!s || s.exp < now) return null;
  return { address: s.address, chainId: s.chainId };
}
