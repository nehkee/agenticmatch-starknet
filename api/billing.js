import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { accountIds, createAnonAccount, entitlement, freeDailyMessages, plans, products } from '../server/billing.js';
import { dbConfigured, getCredits, grantCredits, recordCreditPayment, recordPayment, usageToday } from '../server/db.js';
import { availableAssets, createQuote, openQuote, solanaBlockhash, verifyPayment } from '../server/payments.js';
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
      return json(createAnonAccount());
    }

    case 'solana-blockhash':
      return json(await solanaBlockhash());

    case 'status':
      return json(await status(request));

    case 'quote': {
      const ids = accountIds(request);
      if (!ids.length) throw new HttpError(401, 'No account — reload the page and try again');
      if (!PAID_PLAN_IDS.includes(body.plan) && !CREDIT_PACKS[body.plan]) throw new HttpError(400, 'Unknown plan');
      const plan = products()[body.plan];
      const { quote, token } = await createQuote({ accountId: ids[0], plan, chain: body.chain, asset: body.asset, payer: String(body.payer || '').trim() });
      const a = findAsset(quote.chain, quote.asset);
      return json({ token, quote: { ...quote, display: formatUnits(quote.amount, a.decimals), token: a.token || null, decimals: a.decimals } });
    }

    case 'claim': {
      const q = openQuote(body.token);
      const ids = accountIds(request);
      if (!ids.includes(q.acct)) throw new HttpError(403, 'This quote belongs to a different account');
      const txHash = String(body.txHash || '').trim();
      await verifyPayment(q, txHash);
      const a = findAsset(q.chain, q.asset);
      const txKey = q.chain === 'solana' ? txHash : txHash.toLowerCase();
      const pack = CREDIT_PACKS[q.plan];
      if (pack) {
        await recordCreditPayment({
          chain: q.chain,
          txHash: txKey,
          accountId: q.acct,
          product: pack.id,
          asset: q.asset,
          amount: formatUnits(q.amount, a.decimals),
          usd: q.usd,
          payer: q.payer,
          credits: pack.credits,
          days: CREDIT_DAYS,
        });
        return json({ ok: true, credits: pack.credits, status: await status(request) });
      }
      const sub = await recordPayment({
        chain: q.chain,
        txHash: q.chain === 'solana' ? txHash : txHash.toLowerCase(),
        accountId: q.acct,
        tier: q.plan,
        asset: q.asset,
        amount: formatUnits(q.amount, a.decimals),
        usd: q.usd,
        payer: q.payer,
        days: PLAN_DAYS,
      });
      // Every subscription payment comes with bonus credits (same 60-day expiry).
      const bonus = PLAN_BONUS_CREDITS[q.plan] || 0;
      if (bonus) await grantCredits(q.acct, bonus, `bonus_${q.plan}`, txKey, CREDIT_DAYS).catch(() => {});
      return json({ ok: true, plan: sub?.tier, expiresAt: sub?.expires_at, bonusCredits: bonus, status: await status(request) });
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
