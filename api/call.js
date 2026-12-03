import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { accountIds, entitlement } from '../server/billing.js';
import { callEnd, callStart, dbConfigured, getCredits } from '../server/db.js';
import { mintLiveToken } from '../server/gemini.js';
import { buildCallPrompt, chooseStyle, resolveAgent, sanitizeContext } from '../server/prompts.js';
import { readSession } from '../server/session.js';
import { unlockedTier } from '../server/chain.js';
import { CALL_BLOCK_MINUTES, CALL_CREDITS_PER_MIN, CREDIT_DAYS } from '../src/lib/plans.js';

const limit = rateLimiter({ limit: 20, windowMs: 60_000 });
const clip = (v, n) => String(v ?? '').slice(-n);

/**
 * Voice calls, paid in credits per minute.
 *  start: reserves up to CALL_BLOCK_MINUTES the user can afford (paid up front) and returns a
 *         Live token that expires when those minutes run out. Calls longer than a block simply
 *         start the next block ("continue"), passing a recap so the companion carries on.
 *  end:   charges whole minutes actually used (minimum 1) and refunds the rest.
 */
export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many call requests');
  if (!dbConfigured()) throw new HttpError(503, 'Calls are not configured on this deployment');
  const body = await readJson(request, 32 * 1024);
  const ids = accountIds(request);
  if (!ids.length) throw new HttpError(401, 'Sign in or start guest mode to make calls');

  if (body.action === 'start') {
    const agent = resolveAgent(body.agent);
    const ent = await entitlement(request);
    const { balance } = await getCredits(ids);
    const minutes = Math.min(CALL_BLOCK_MINUTES, Math.floor(balance / CALL_CREDITS_PER_MIN));
    if (minutes < 1) {
      throw new HttpError(402, `Calls are ${CALL_CREDITS_PER_MIN} credits a minute. Top up credits to call.`);
    }
    const ctx = sanitizeContext(body.context);
    ctx.localTime = String(body.context?.localTime || '').slice(0, 60);
    const style = chooseStyle(ctx, []);
    const session = readSession(request);
    const tier = session ? await unlockedTier(session, agent.handle) : 0;
    const systemInstruction = buildCallPrompt(agent, ctx, tier, { style, recap: clip(body.recap, 2500) });
    // Mint first so a failure never charges the user; then reserve the minutes.
    const { token, model } = await mintLiveToken({ agent, systemInstruction, seconds: minutes * 60 + 5 });
    const call = await callStart(ids, ent.accountId || ids[0], agent.handle, CALL_CREDITS_PER_MIN, minutes);
    if (!call?.call_id) throw new HttpError(402, 'Not enough credits for a call');
    return json({
      callId: call.call_id,
      token,
      model,
      minutes: call.minutes,
      expiresAt: Date.now() + call.minutes * 60_000,
      balance: call.balance,
      ratePerMinute: CALL_CREDITS_PER_MIN,
    });
  }

  if (body.action === 'end') {
    if (!/^[0-9a-f-]{36}$/i.test(String(body.callId || ''))) throw new HttpError(400, 'Bad call id');
    const r = await callEnd(body.callId, ids, CREDIT_DAYS);
    return json({ minutes: r?.charged_minutes ?? 0, refunded: r?.refunded ?? 0, balance: r?.balance ?? 0 });
  }

  if (body.action === 'balance') {
    const c = await getCredits(ids);
    return json({ balance: c.balance, ratePerMinute: CALL_CREDITS_PER_MIN });
  }

  throw new HttpError(400, 'Unknown action');
});
