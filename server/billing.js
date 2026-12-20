// Accounts, plans and entitlements.
//
// An account is a signed-in Starknet wallet ("sn:<address>"), a signed-in EVM wallet
// ("evm:<address>"), a Google account ("g:<google user id>"), or an anonymous
// account ("anon:<uuid>") whose signed token lives in the browser (header x-account).
// Subscriptions attach to whichever account paid; requests carry both when available.
import { randomUUID } from 'node:crypto';
import { networkByChainId } from '../src/lib/networks.js';
import { HOUSE_BY_HANDLE } from '../src/data/agents.js';
import { CREDIT_PACKS, DEFAULT_FREE_DAILY_MESSAGES, DISTRESS_RE, FAIR_USE_MESSAGE_CREDITS, MAX_CHAT_TIER, PHOTO_CREDITS, PLANS, photoAllowanceText } from '../src/lib/plans.js';
import { consume, dbConfigured, getSubscription, legendUnlocked, restoreCredits, spendCredits, unlockedTierDb } from './db.js';
import { unlockedTier } from './chain.js';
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

/**
 * The account id of a signed-in session. Starknet testnet sessions get their own namespace:
 * the same address on Sepolia isn't necessarily controlled by the same person as on Mainnet.
 */
export function sessionAccountId(session) {
  if (session.chainId === 'evm') return `evm:${session.address}`;
  if (session.chainId === 'google') return `g:${session.address}`;
  if (networkByChainId(session.chainId)?.key === 'mainnet') return `sn:${session.address}`;
  return `sn-test:${session.address}`;
}

/** Account ids attached to this request, wallet first. */
export function accountIds(request) {
  const ids = [];
  const session = readSession(request);
  if (session) ids.push(sessionAccountId(session));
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
 * Subscribers: a generous daily fair-use ceiling, then a credit per reply (never for distress).
 */
async function chargeFairUse(ent, text) {
  const limit = ent.plan.fairUseDaily;
  if (!limit || !ent.accountId || !dbConfigured()) return;
  if (await consume(ent.accountId, 'fair', limit)) return;
  if (DISTRESS_RE.test(text) && (await consume(ent.accountId, 'care', CARE_DAILY_MESSAGES))) return;
  const left = await spendCredits(ent.ids, FAIR_USE_MESSAGE_CREDITS, 'message', `msg:${randomUUID()}`);
  if (left !== null) return;
  throw new HttpError(
    402,
    `That's ${limit} replies today, our fair-use limit for ${ent.plan.name}. It resets at midnight UTC, or keep chatting with credits (${FAIR_USE_MESSAGE_CREDITS} per reply).`,
  );
}

/**
 * Enforces the free-tier daily message allowance, and the fair-use ceiling for subscribers.
 * Counted per account and per IP (with headroom for shared networks), so clearing
 * browser storage doesn't reset it.
 */
export async function chargeMessage(request, ent, text = '') {
  if (ent.plan.unlimitedText) return chargeFairUse(ent, text);
  const limit = freeDailyMessages();
  if (limit === Infinity) return;
  if (!dbConfigured()) {
    if (process.env.VERCEL_ENV === 'production') throw new HttpError(503, 'Messaging is temporarily unavailable');
    return;
  }
  const msg = `You've used today's ${limit} free messages. Subscribe to Buddy or Companion for unlimited texting.`;
  if (!ent.accountId) throw new HttpError(402, msg);
  // Never put a paywall in front of someone who is struggling: messages that sound like distress
  // get their own, separate allowance (capped, so it can't be used as a way around the paywall).
  if (DISTRESS_RE.test(text) && (await consume(ent.accountId, 'care', CARE_DAILY_MESSAGES))) return;
  if (!(await consume(ent.accountId, 'msg', limit))) throw new HttpError(402, msg);
  if (!(await consume(`ip:${clientIp(request)}`, 'msg', limit * 3))) throw new HttpError(402, msg);
}

const CARE_DAILY_MESSAGES = 40;

/** Enforces the daily image allowance of the user's plan. */
export async function chargeImage(ent) {
  const limit = ent.plan.imagesPerDay;
  if (!ent.accountId) {
    throw new HttpError(402, `Photos are included with ${photoAllowanceText()}, or cost credits.`);
  }
  if (!dbConfigured()) throw new HttpError(503, 'Subscriptions are not configured on this deployment');
  if (limit > 0 && (await consume(ent.accountId, 'image', limit))) return { paidWith: 'plan' };
  // Over the daily allowance (or no photos on this plan): use credits if the user has them.
  const ref = `photo:${randomUUID()}`;
  const left = await spendCredits(ent.ids, PHOTO_CREDITS, 'photo', ref);
  if (left !== null) return { paidWith: 'credits', balance: left, refund: () => restoreCredits(ref, 'photo_refund', PHOTO_CREDITS) };
  throw new HttpError(
    402,
    limit > 0
      ? `You've used today's ${limit} photos. Extra photos are ${PHOTO_CREDITS} credits each.`
      : `Photos come with ${photoAllowanceText()}, or ${PHOTO_CREDITS} credits each.`,
  );
}

/**
 * Chat tier (0..3) unlocked with a companion: the best of tips paid through checkout (any
 * account on the request) and tips made earlier through the on-chain contract (signed-in wallet).
 */
export async function chatTier(request, handle) {
  // Legends are real historical people: their chats never go past PG, whatever was paid.
  if (HOUSE_BY_HANDLE[handle]?.legend) return 0;
  const session = readSession(request);
  const [chain, db] = await Promise.all([
    session ? unlockedTier(session, handle).catch(() => 0) : 0,
    dbConfigured() ? unlockedTierDb(accountIds(request), handle).catch(() => 0) : 0,
  ]);
  return Math.max(0, Math.min(MAX_CHAT_TIER, Math.max(chain, db)));
}

export const LEGEND_LOCKED_MESSAGE = 'Legends unlock with a Super Like ⭐';

/**
 * Legends only talk to people who have unlocked them with a super like. Throws 402 with
 * code 'legend_locked' (the app then offers the super like). Ordinary companions pass straight through.
 */
export async function requireLegendUnlock(request, agent) {
  if (!agent?.legend) return;
  if (!dbConfigured()) {
    if (process.env.VERCEL_ENV === 'production') throw new HttpError(503, 'Legends are temporarily unavailable');
    return;
  }
  if (await legendUnlocked(accountIds(request), agent.handle)) return;
  throw new HttpError(402, `${LEGEND_LOCKED_MESSAGE}. Super like ${agent.short || agent.name} to start talking.`, { code: 'legend_locked' });
}

