// "Sign in with Google": verifies the ID token (JWT) that Google Identity Services gives the
// browser, then issues our own session. Only Google's stable user id ("sub") identifies the
// account; the email is kept in the session for display and is not stored server-side.
import { createPublicKey, createVerify } from 'node:crypto';
import { SESSION_TTL_MS, sign } from './session.js';

const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

export const googleClientId = () => process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '';

let jwksCache = { at: 0, keys: null };
async function googleKeys() {
  if (jwksCache.keys && Date.now() - jwksCache.at < 60 * 60 * 1000) return jwksCache.keys;
  const res = await fetch(JWKS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const { keys } = await res.json();
  jwksCache = { at: Date.now(), keys };
  return keys;
}

const b64json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

/** Returns the verified claims, or throws. `keys`/`now`/`clientId` are injectable for tests. */
export async function verifyGoogleIdToken(token, { keys, now = Date.now(), clientId = googleClientId() } = {}) {
  if (!clientId) throw new Error('Google sign-in is not configured');
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const [h, p, sig] = parts;
  const header = b64json(h);
  if (header.alg !== 'RS256') throw new Error('Unexpected algorithm');
  const jwk = (keys || (await googleKeys())).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown signing key');
  const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sig, 'base64url'));
  if (!ok) throw new Error('Bad signature');
  const claims = b64json(p);
  if (!ISSUERS.includes(claims.iss)) throw new Error('Wrong issuer');
  if (claims.aud !== clientId) throw new Error('Wrong audience');
  if (!claims.exp || claims.exp * 1000 < now - 60_000) throw new Error('Token expired');
  if (!claims.sub) throw new Error('No subject');
  if (claims.email && claims.email_verified === false) throw new Error('Email not verified');
  return claims;
}

export async function googleSession(credential, opts) {
  const claims = await verifyGoogleIdToken(credential, opts);
  const exp = (opts?.now ?? Date.now()) + SESSION_TTL_MS;
  const email = claims.email || '';
  return {
    session: sign('session', { address: claims.sub, chainId: 'google', email, exp }),
    sub: claims.sub,
    email,
    name: claims.given_name || claims.name || '',
    exp,
  };
}
