import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { randomUUID } from 'node:crypto';
import { accountIds, createAnonAccount, entitlement, freeDailyMessages, plans, products } from '../server/billing.js';
import { claimQuote, dbConfigured, getCredits, legendUnlock, legendUnlocked, rateOk, reserveQuote, spendCredits, usageToday } from '../server/db.js';
import { UNIQUE_WINDOW_S, availableAssets, createQuote, normalizeTx, openQuote, solanaBlockhash, verifyPayment } from '../server/payments.js';
import { readSession, sessionsEnabled } from '../server/session.js';
import { CALL_CREDITS_PER_MIN, CREDIT_DAYS, CREDIT_PACKS, DEPLOY_CREDITS, PAID_PLAN_IDS, PHOTO_CREDITS, PLAN_BONUS_CREDITS, PLAN_DAYS, SUPER_LIKES_FREE_PER_DAY, SUPER_LIKE_CREDITS, TIP_EXCLUDED, TIP_MAX_USD, TIP_MIN_USD } from '../src/lib/plans.js';
import { HOUSE_BY_HANDLE } from '../src/data/agents.js';
import { normalizeHandle } from '../src/lib/networks.js';
import { HANDLE_RE } from '../src/lib/networks.js';
import { formatUnits, findAsset } from '../src/lib/payments.js';

const limit = rateLimiter({ limit: 30, windowMs: 60_000 });
const accountLimit = rateLimiter({ limit: 5, windowMs: 60 * 60_000 });

/** A tip product: "tip:<handle>" for a whole-cent USD amount within the allowed range. */
export function tipProduct(handle, usd) {
  handle = String(handle || '');
  const n = Number(usd);
  const cents = Math.round(n * 100);
  if (!HANDLE_RE.test(handle)) throw new HttpError(400, 'Unknown companion');
  if (!Number.isFinite(n) || Math.abs(n * 100 - cents) > 1e-6 || cents < TIP_MIN_USD * 100 || cents > TIP_MAX_USD * 100) {
    throw new HttpError(400, `Tips are $${TIP_MIN_USD}–$${TIP_MAX_USD}`);
  }
  return { id: `tip:${handle}`, usd: cents / 100 };
}
const isTip = (id) => /^tip:[a-z0-9_]{2,31}$/.test(String(id));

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
        rates: { callPerMinute: CALL_CREDITS_PER_MIN, photo: PHOTO_CREDITS, creditDays: CREDIT_DAYS, planBonus: PLAN_BONUS_CREDITS, deploy: DEPLOY_CREDITS, superLike: SUPER_LIKE_CREDITS, superLikesFreePerDay: SUPER_LIKES_FREE_PER_DAY },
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
      const tip = id === 'tip' ? tipProduct(body.handle, body.usd) : null;
      // Legends (historical figures) have no chat tiers to unlock, so they don't take tips.
      if (tip && HOUSE_BY_HANDLE[tip.id.slice(4)]?.legend) throw new HttpError(400, 'Tips are off for Legends');
      const isPlan = PAID_PLAN_IDS.includes(id);
      if (!tip && !isPlan && !Object.hasOwn(CREDIT_PACKS, id)) throw new HttpError(400, 'Unknown plan');
      if (tip && (TIP_EXCLUDED.assets.includes(body.asset) || TIP_EXCLUDED.chains.includes(body.chain))) {
        throw new HttpError(400, 'That coin can\'t be used for tips');
      }
      // Quotes reserve a unique amount, so they're rate limited per account and per network.
      const [okAcct, okIp] = await Promise.all([rateOk(`quote:${ids[0]}`, 3600, 20), rateOk(`quote-ip:${clientIp(request)}`, 3600, 60)]);
      if (!okAcct || !okIp) throw new HttpError(429, 'Too many payment quotes — try again in a while');
      const plan = tip || products()[id];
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
      const tip = isTip(q.plan);
      if (!pack && !tip && !PAID_PLAN_IDS.includes(q.plan)) throw new HttpError(400, 'Unknown plan');
      const r = await claimQuote({
        quoteId: q.id,
        accountIds: ids,
        txHash,
        paid: t.amount,
        kind: tip ? 'tip' : pack ? 'pack' : 'plan',
        days: PLAN_DAYS,
        credits: tip ? 0 : pack ? pack.credits : PLAN_BONUS_CREDITS[q.plan] || 0,
        creditDays: CREDIT_DAYS,
        amountDisplay: formatUnits(t.amount, a.decimals),
      });
      if (tip) return json({ ok: true, tip: { handle: q.plan.slice(4), usd: q.usd }, status: await status(request) });
      if (pack) return json({ ok: true, credits: pack.credits, status: await status(request) });
      return json({ ok: true, plan: r?.tier, expiresAt: r?.expires_at, bonusCredits: PLAN_BONUS_CREDITS[q.plan] || 0, status: await status(request) });
    }

    case 'deploy': {
      // Creating a companion costs a fixed number of credits. Signed-in accounts only, so the
      // companion (kept on the user's devices) isn't lost with a 24-hour guest session.
      if (!readSession(request)) throw new HttpError(401, 'Sign in to create a companion');
      if (!dbConfigured()) throw new HttpError(503, 'Payments are not configured on this deployment');
      const ids = accountIds(request);
      if (!(await rateOk(`deploy:${ids[0]}`, 86400, 10))) throw new HttpError(429, 'You\'ve created a lot of companions today — try again tomorrow');
      const ref = `deploy:${randomUUID()}`;
      const left = await spendCredits(ids, DEPLOY_CREDITS, 'deploy', ref);
      if (left === null) throw new HttpError(402, `Creating a companion costs ${DEPLOY_CREDITS} credits.`);
      return json({ ok: true, ref, spent: DEPLOY_CREDITS, credits: left });
    }

    case 'superlike': {
      // Free for subscribers (a few a day); otherwise paid from credits (3 for $1).
      const ids = accountIds(request);
      if (!ids.length) throw new HttpError(401, 'No account — reload the page and try again');
      if (!dbConfigured()) throw new HttpError(503, 'Super likes are not configured on this deployment');
      const handle = normalizeHandle(body.handle);
      if (!HOUSE_BY_HANDLE[handle]) throw new HttpError(400, 'Unknown companion');
      if (!(await rateOk(`superlike-any:${ids[0]}`, 3600, 30))) throw new HttpError(429, 'Easy there — try again in a while');
      const ent = await entitlement(request);
      // A Legend stays unlocked once super-liked: never charge twice for the same one.
      const legend = Boolean(HOUSE_BY_HANDLE[handle].legend);
      if (legend && (await legendUnlocked(ids, handle))) return json({ ok: true, free: true, already: true });
      const unlock = () => (legend ? legendUnlock(ent.accountId || ids[0], handle) : null);
      if (PAID_PLAN_IDS.includes(ent.plan.id) && (await rateOk(`superlike-free:${ent.accountId || ids[0]}`, 86400, SUPER_LIKES_FREE_PER_DAY))) {
        await unlock();
        return json({ ok: true, free: true });
      }
      const left = await spendCredits(ids, SUPER_LIKE_CREDITS, 'superlike', `superlike:${handle}:${randomUUID()}`);
      if (left === null) {
        throw new HttpError(402, PAID_PLAN_IDS.includes(ent.plan.id) ? `You've used today's ${SUPER_LIKES_FREE_PER_DAY} free super likes. Get 3 more for $1.` : 'Super likes are free with a subscription, or 3 for $1.');
      }
      await unlock();
      return json({ ok: true, free: false, credits: left, superLikesLeft: Math.floor(left / SUPER_LIKE_CREDITS) });
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
