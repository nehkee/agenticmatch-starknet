// Accounts, plans and entitlements.
//
// An account is a signed-in Starknet wallet ("sn:<address>"), a signed-in EVM wallet
// ("evm:<address>"), a Google account ("g:<google user id>"), or an anonymous
// account ("anon:<uuid>") whose signed token lives in the browser (header x-account).
// Subscriptions attach to whichever account paid; requests carry both when available.
import { randomUUID } from 'node:crypto';
import { CREDIT_PACKS, DEFAULT_FREE_DAILY_MESSAGES, DISTRESS_RE, PHOTO_CREDITS, PLANS } from '../src/lib/plans.js';
import { consume, dbConfigured, getSubscription, spendCredits } from './db.js';
import { clientIp, HttpError } from './http.js';
import { open, readSession, sign } from './session.js';

export function plans() {
  const price = (name, dflt) => {
    const n = Number(process.env[name]);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : dflt;
  };
  return {
    free: { ...PLANS.free },
    buddy: { ...PLANS.buddy, usd: price('PRICE_BUDDY_USD', PLANS.buddy.usd) },
    companion: { ...PLANS.companion, usd: price('PRICE_COMPANION_USD', PLANS.companion.usd) },
  };
}

/** Everything purchasable: plans and credit packs (prices overridable via env). */
export function products() {
  return { ...plans(), ...CREDIT_PACKS };
}

export function freeDailyMessages() {
  const raw = process.env.FREE_DAILY_MESSAGES;
  if (raw === 'unlimited') return Infinity;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_FREE_DAILY_MESSAGES;
}

export function createAnonAccount() {
  const id = `anon:${randomUUID()}`;
  return { id, token: sign('account', { id }) };
}

/** Account ids attached to this request, wallet first. */
export function accountIds(request) {
  const ids = [];
  const session = readSession(request);
  if (session) ids.push(`${{ evm: 'evm', google: 'g' }[session.chainId] || 'sn'}:${session.address}`);
  const anon = open('account', request.headers.get('x-account') || '');
  if (anon?.id) ids.push(anon.id);
  return ids;
}

/** Resolves the plan for a request: { plan, accountId, expiresAt }. */
export async function entitlement(request) {
  const ids = accountIds(request);
  const all = plans();
  if (!ids.length || !dbConfigured()) return { plan: all.free, accountId: ids[0] || null, expiresAt: null, ids };
  const sub = await getSubscription(ids);
  if (!sub) return { plan: all.free, accountId: ids[0], expiresAt: null, ids };
  return { plan: all[sub.tier] || all.free, accountId: sub.account_id, expiresAt: sub.expires_at, ids };
}

/**
 * Enforces the free-tier daily message allowance. Subscribers are unlimited.
 * Counted per account and per IP (with headroom for shared networks), so clearing
 * browser storage doesn't reset it.
 */
export async function chargeMessage(request, ent, text = '') {
  if (ent.plan.unlimitedText) return;
  // Never put a paywall in front of someone who is struggling.
  if (DISTRESS_RE.test(text)) return;
  const limit = freeDailyMessages();
  if (limit === Infinity || !dbConfigured()) return;
  const msg = `You've used today's ${limit} free messages. Subscribe to Buddy or Companion for unlimited texting.`;
  if (!ent.accountId) throw new HttpError(402, msg);
  if (!(await consume(ent.accountId, 'msg', limit))) throw new HttpError(402, msg);
  if (!(await consume(`ip:${clientIp(request)}`, 'msg', limit * 3))) throw new HttpError(402, msg);
}

/** Enforces the daily image allowance of the user's plan. */
export async function chargeImage(ent) {
  const limit = ent.plan.imagesPerDay;
  if (!ent.accountId) {
    throw new HttpError(402, 'Photos are included with Buddy (2/day) and Companion (10/day), or cost credits.');
  }
  if (!dbConfigured()) throw new HttpError(503, 'Subscriptions are not configured on this deployment');
  if (limit > 0 && (await consume(ent.accountId, 'image', limit))) return { paidWith: 'plan' };
  // Over the daily allowance (or no photos on this plan): use credits if the user has them.
  const left = await spendCredits(ent.ids, PHOTO_CREDITS, 'photo', null);
  if (left !== null) return { paidWith: 'credits', balance: left };
  throw new HttpError(
    402,
    limit > 0
      ? `You've used today's ${limit} photos. Extra photos are ${PHOTO_CREDITS} credits each.`
      : `Photos come with Buddy (2/day) and Companion (10/day), or ${PHOTO_CREDITS} credits each.`,
  );
}
