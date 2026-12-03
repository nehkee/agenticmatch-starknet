import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { appOrigin, createChallenge, sessionsEnabled, verifyChallenge } from '../server/session.js';
import { dbConfigured, rateOk } from '../server/db.js';

/** Marks a sign-in nonce as used; false if it was used before. */
const useNonce = async (nonce) => (dbConfigured() ? rateOk(`nonce:${nonce}`, 86_400, 1) : true);
import { networkByChainId } from '../src/lib/networks.js';
import { EVM_ADDRESS_RE, createEvmChallenge, verifyEvmChallenge } from '../server/evm.js';
import { googleSession } from '../server/google.js';

const limit = rateLimiter({ limit: 20, windowMs: 60_000 });

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many sign-in attempts');
  if (dbConfigured() && !(await rateOk(`signin:${clientIp(request)}`, 600, 60))) throw new HttpError(429, 'Too many sign-in attempts');
  if (!sessionsEnabled()) throw new HttpError(503, 'Wallet sign-in is not configured (SESSION_SECRET)');
  const body = await readJson(request, 16 * 1024);

  // Google accounts: the browser sends the ID token from Google Identity Services.
  if (body.kind === 'google' && body.action === 'verify') {
    try {
      return json(await googleSession(String(body.credential || '')));
    } catch (err) {
      throw new HttpError(401, `Google sign-in failed: ${err.message}`);
    }
  }

  // Ethereum-style wallets (MetaMask, Rabby, Coinbase Wallet...): sign-in only, no on-chain actions.
  if (body.kind === 'evm') {
    if (body.action === 'challenge') {
      if (!EVM_ADDRESS_RE.test(String(body.address || ''))) throw new HttpError(400, 'Bad address');
      return json(createEvmChallenge(body.address, new URL(appOrigin(request)).host));
    }
    if (body.action === 'verify') {
      const result = await verifyEvmChallenge({ token: body.token, signature: String(body.signature || ''), message: String(body.message || '') }, Date.now(), useNonce);
      if (result.error) throw new HttpError(401, result.error);
      return json(result);
    }
  }

  if (body.action === 'challenge') {
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(String(body.address || ''))) throw new HttpError(400, 'Bad address');
    if (!networkByChainId(body.chainId)) throw new HttpError(400, 'Unsupported network');
    return json(createChallenge(body.address, body.chainId, Date.now(), appOrigin(request)));
  }

  if (body.action === 'verify') {
    const signature = Array.isArray(body.signature) ? body.signature.map(String).slice(0, 16) : [];
    const result = await verifyChallenge({ token: body.token, signature, address: body.address }, { useNonce });
    if (result.error) throw new HttpError(401, result.error);
    return json(result);
  }

  throw new HttpError(400, 'Unknown action');
});
