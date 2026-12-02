import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { createChallenge, sessionsEnabled, verifyChallenge } from '../server/session.js';
import { networkByChainId } from '../src/lib/networks.js';
import { EVM_ADDRESS_RE, createEvmChallenge, verifyEvmChallenge } from '../server/evm.js';
import { googleSession } from '../server/google.js';

const limit = rateLimiter({ limit: 20, windowMs: 60_000 });

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many sign-in attempts');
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
      const domain = (request.headers.get('x-forwarded-host') || request.headers.get('host') || 'agenticmatch').split(',')[0].trim();
      return json(createEvmChallenge(body.address, domain));
    }
    if (body.action === 'verify') {
      const result = verifyEvmChallenge({ token: body.token, signature: String(body.signature || ''), message: String(body.message || '') });
      if (result.error) throw new HttpError(401, result.error);
      return json(result);
    }
  }

  if (body.action === 'challenge') {
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(String(body.address || ''))) throw new HttpError(400, 'Bad address');
    if (!networkByChainId(body.chainId)) throw new HttpError(400, 'Unsupported network');
    return json(createChallenge(body.address, body.chainId));
  }

  if (body.action === 'verify') {
    const signature = Array.isArray(body.signature) ? body.signature.map(String).slice(0, 16) : [];
    const result = await verifyChallenge({ token: body.token, signature, address: body.address });
    if (result.error) throw new HttpError(401, result.error);
    return json(result);
  }

  throw new HttpError(400, 'Unknown action');
});
