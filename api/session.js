import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { createChallenge, sessionsEnabled, verifyChallenge } from '../server/session.js';
import { networkByChainId } from '../src/lib/networks.js';

const limit = rateLimiter({ limit: 20, windowMs: 60_000 });

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many sign-in attempts');
  if (!sessionsEnabled()) throw new HttpError(503, 'Wallet sign-in is not configured (SESSION_SECRET)');
  const body = await readJson(request, 16 * 1024);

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
