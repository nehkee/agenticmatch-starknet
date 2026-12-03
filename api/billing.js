import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { accountIds, createAnonAccount, entitlement, freeDailyMessages, plans, products } from '../server/billing.js';
import { claimQuote, dbConfigured, getCredits, rateOk, reserveQuote, usageToday } from '../server/db.js';
import { UNIQUE_WINDOW_S, availableAssets, createQuote, normalizeTx, openQuote, solanaBlockhash, verifyPayment } from '../server/payments.js';
import { sessionsEnabled } from '../server/session.js';
import { CALL_CREDITS_PER_MIN, CREDIT_DAYS, CREDIT_PACKS, PAID_PLAN_IDS, PHOTO_CREDITS, PLAN_BONUS_CREDITS, PLAN_DAYS } from '../src/lib/plans.js';
import { formatUnits, findAsset } from '../src/lib/payments.js';

const limit = rateLimiter({ limit: 30, windowMs: 60_000 });
const accountLimit = rateLimiter({ limit: 5, windowMs: 60 * 60_000 });

async function status(request) {
  const ent = await entitlement(request);
  const [images, messages, credits] = ent.accountId && dbConfigured()
    ? await Promise.all([usageToday(ent.accountId, 'image'), usageToday(ent.accountId, 'msg'), getCredits(ent.ids)])
    : [0, 0, { balance: 0, next_expiry: null, next_expiry_amount: 0 }];
  const free = freeDailyMessages();
  return {
    plan: ent.plan.id,
    expiresAt: ent.expiresAt,
    account: ent.accountId,
    imagesToday: images,
    imagesPerDay: ent.plan.imagesPerDay,
    messagesToday: messages,
    freeMessagesPerDay: free === Infinity ? null : free,
    credits: credits.balance,
    creditsNextExpiry: credits.next_expiry,
    creditsNextExpiryAmount: credits.next_expiry_amount,
  };
}

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many requests');
  if (!sessionsEnabled()) throw new HttpError(503, 'Billing is not configured (SESSION_SECRET)');
  const body = await readJson(request, 16 * 1024);

  switch (body.action) {
    case 'plans':
      return json({
        plans: plans(),
        packs: CREDIT_PACKS,
        rates: { callPerMinute: CALL_CREDITS_PER_MIN, photo: PHOTO_CREDITS, creditDays: CREDIT_DAYS, planBonus: PLAN_BONUS_CREDITS },
        assets: availableAssets(),
        days: PLAN_DAYS,
        enabled: dbConfigured(),
      });

    case 'account': {
      // Anonymous accounts let people subscribe without a Starknet wallet.
      if (!accountLimit(clientIp(request))) throw new HttpError(429, 'Too many new accounts from this network');
      if (dbConfigured() && !(await rateOk(`acct:${clientIp(request)}`, 3600, 10))) throw new HttpError(429, 'Too many new accounts from this network');
      return json(createAnonAccount());
    }

    case 'solana-blockhash':
      return json(await solanaBlockhash());

    case 'status':
      return json(await status(request));

    case 'quote': {
      const ids = accountIds(request);
      if (!ids.length) throw new HttpError(401, 'No account — reload the page and try again');
      if (!dbConfigured()) throw new HttpError(503, 'Payments are not configured on this deployment');
      const id = String(body.plan || '');
      const isPlan = PAID_PLAN_IDS.includes(id);
      if (!isPlan && !Object.hasOwn(CREDIT_PACKS, id)) throw new HttpError(400, 'Unknown plan');
      // Quotes reserve a unique amount, so they're rate limited per account and per network.
      const [okAcct, okIp] = await Promise.all([rateOk(`quote:${ids[0]}`, 3600, 20), rateOk(`quote-ip:${clientIp(request)}`, 3600, 60)]);
      if (!okAcct || !okIp) throw new HttpError(429, 'Too many payment quotes — try again in a while');
      const plan = products()[id];
      const { quote, token } = await createQuote(
        { accountId: ids[0], plan, chain: body.chain, asset: body.asset, payer: body.payer },
        { reserve: (r) => reserveQuote({ ...r, uniqueSeconds: UNIQUE_WINDOW_S }) },
      );
      const a = findAsset(quote.chain, quote.asset);
      return json({ token, quote: { ...quote, display: formatUnits(quote.amount, a.decimals), token: a.token || null, decimals: a.decimals } });
    }

    case 'claim': {
      const q = openQuote(body.token);
      const ids = accountIds(request);
      if (!ids.includes(q.acct)) throw new HttpError(403, 'This quote belongs to a different account');
      if (!(await rateOk(`claim:${q.acct}`, 600, 60))) throw new HttpError(429, 'Too many attempts — wait a few minutes');
      const txHash = normalizeTx(q.chain, body.txHash);
      const t = await verifyPayment(q, txHash);
      const a = findAsset(q.chain, q.asset);
      const pack = Object.hasOwn(CREDIT_PACKS, q.plan) ? CREDIT_PACKS[q.plan] : null;
      if (!pack && !PAID_PLAN_IDS.includes(q.plan)) throw new HttpError(400, 'Unknown plan');
      const r = await claimQuote({
        quoteId: q.id,
        accountIds: ids,
        txHash,
        paid: t.amount,
        kind: pack ? 'pack' : 'plan',
        days: PLAN_DAYS,
        credits: pack ? pack.credits : PLAN_BONUS_CREDITS[q.plan] || 0,
        creditDays: CREDIT_DAYS,
        amountDisplay: formatUnits(t.amount, a.decimals),
      });
      if (pack) return json({ ok: true, credits: pack.credits, status: await status(request) });
      return json({ ok: true, plan: r?.tier, expiresAt: r?.expires_at, bonusCredits: PLAN_BONUS_CREDITS[q.plan] || 0, status: await status(request) });
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
