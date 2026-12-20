// Subscription & usage store (Supabase). The tables are private; the server calls
// SECURITY DEFINER functions with the publishable key plus DB_API_SECRET.
import { HttpError } from './http.js';

export const dbConfigured = () =>
  Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY && process.env.DB_API_SECRET);

async function rpc(fn, params) {
  if (!dbConfigured()) throw new HttpError(503, 'Subscriptions are not configured on this deployment');
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` },
    body: JSON.stringify({ p_secret: process.env.DB_API_SECRET, ...params }),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) {
    if (text.includes('23505')) throw new HttpError(409, 'This transaction has already been used for a payment');
    if (text.includes('P0001')) throw new HttpError(503, 'Payments are busy right now, try again in a few minutes');
    if (text.includes('P0002')) throw new HttpError(404, 'Unknown quote — request a new one');
    if (text.includes('P0003')) throw new HttpError(409, 'This quote was already paid with a different transaction');
    if (text.includes('P0004')) throw new HttpError(409, 'The amount sent doesn\'t match this quote');
    if (text.includes('P0005')) throw new HttpError(429, 'Too many scheduled messages');
    if (text.includes('P0006')) throw new HttpError(413, 'Your synced storage is full');
    if (text.includes('42501') && fn === 'am_claim') throw new HttpError(403, 'This quote belongs to a different account');
    console.error(`DB ${fn} HTTP ${res.status}: ${text.slice(0, 300)}`);
    throw new HttpError(502, 'Subscription database error');
  }
  return text ? JSON.parse(text) : null;
}

/** Best active subscription among the given account ids, or null. */
export async function getSubscription(accountIds) {
  if (!accountIds.length) return null;
  const rows = await rpc('am_status', { p_accounts: accountIds });
  return rows?.[0] || null;
}

/** Stores a quote and returns its unique amount (base + n * step) as a string. */
export async function reserveQuote(r) {
  const amount = await rpc('am_quote_create', {
    p_id: r.id,
    p_account: r.accountId,
    p_product: r.product,
    p_usd: r.usd,
    p_chain: r.chain,
    p_asset: r.asset,
    p_base: r.base.toString(),
    p_step: r.step.toString(),
    p_pay_to: r.payTo,
    p_payer: r.payer,
    p_ttl_seconds: r.ttlSeconds,
    p_unique_seconds: r.uniqueSeconds,
  });
  return String(amount);
}

/**
 * Atomically records a verified payment against its quote and applies it: a plan (kind 'plan',
 * plus bonus credits) or a credit pack (kind 'pack'). Re-claiming with the same tx is a no-op.
 */
export async function claimQuote(p) {
  const rows = await rpc('am_claim', {
    p_quote: p.quoteId,
    p_accounts: p.accountIds,
    p_tx: p.txHash,
    p_paid: p.paid.toString(),
    p_kind: p.kind,
    p_days: p.days,
    p_credits: p.credits,
    p_credit_days: p.creditDays,
    p_amount_display: p.amountDisplay,
  });
  return rows?.[0] || null;
}

/** Shared rate limit (holds across serverless instances). True if allowed. */
export async function rateOk(key, windowSeconds, max) {
  return rpc('am_rate', { p_key: key, p_window_seconds: windowSeconds, p_limit: max });
}

/** Counts one unit of today's usage. Returns false (without counting) if `limit` is reached. */
export async function consume(accountId, kind, limit) {
  if (limit <= 0) return false;
  const n = await rpc('am_consume', { p_account: accountId, p_kind: kind, p_limit: limit });
  return n !== -1;
}

export async function usageToday(accountId, kind) {
  return rpc('am_usage', { p_account: accountId, p_kind: kind });
}

// ---------------------------------------------------------------- credits & calls

export async function getCredits(accountIds) {
  if (!accountIds.length) return { balance: 0, next_expiry: null, next_expiry_amount: 0 };
  const rows = await rpc('am_credits', { p_accounts: accountIds });
  return rows?.[0] || { balance: 0, next_expiry: null, next_expiry_amount: 0 };
}

/** Gives back (part of) a spend to the lots it came from. Returns the amount restored. */
export async function restoreCredits(ref, reason, amount) {
  return rpc('am_credit_restore', { p_ref: ref, p_reason: reason, p_amount: amount });
}

/** Spends credits (oldest first). Returns the new balance, or null if the balance is too low. */
export async function spendCredits(accountIds, amount, reason, ref) {
  const left = await rpc('am_credit_spend', { p_accounts: accountIds, p_amount: amount, p_reason: reason, p_ref: ref });
  return left === -1 ? null : left;
}

export async function callStart(accountIds, accountId, agent, rate, maxMinutes, previous = null) {
  const rows = await rpc('am_call_start', { p_accounts: accountIds, p_account: accountId, p_agent: agent, p_rate: rate, p_max_minutes: maxMinutes, p_previous: previous });
  return rows?.[0] || null;
}

export async function callEnd(callId, accountIds, days) {
  const rows = await rpc('am_call_end', { p_call: callId, p_accounts: accountIds, p_days: days });
  return rows?.[0] || null;
}

// ---------------------------------------------------------------- push & follow-ups

export const pushSubscribe = (account, endpoint, p256dh, auth) =>
  rpc('am_push_subscribe', { p_account: account, p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth });
export const pushUnsubscribe = (endpoint) => rpc('am_push_unsubscribe', { p_endpoint: endpoint });
export const pushTargets = async (account) => (await rpc('am_push_targets', { p_account: account })) || [];
export const nudgeSchedule = (account, slot, sendAt, payload) =>
  rpc('am_nudge_schedule', { p_account: account, p_slot: slot, p_send_at: sendAt, p_payload: payload });
export const nudgeCancel = (account, slot) => rpc('am_nudge_cancel', { p_account: account, p_slot: slot });
export const nudgesDue = async (max) => (await rpc('am_nudges_due', { p_limit: max })) || [];
export const inbox = async (accounts) => (await rpc('am_inbox', { p_accounts: accounts })) || [];
export const inboxAck = (accounts, ids) => rpc('am_inbox_ack', { p_accounts: accounts, p_ids: ids });

// ---------------------------------------------------------------- encrypted sync (ciphertext only)

export const syncPut = (account, records) => rpc('am_sync_put', { p_account: account, p_records: records });
export const syncPull = async (account, since, max) => (await rpc('am_sync_pull', { p_account: account, p_since: since, p_limit: max })) || [];
export const keysGet = async (account) => (await rpc('am_keys_get', { p_account: account })) || [];
export const keysPut = (account, kind, wrapped) => rpc('am_keys_put', { p_account: account, p_kind: kind, p_wrapped: wrapped });
export const syncWipe = (account) => rpc('am_sync_wipe', { p_account: account });

// ---------------------------------------------------------------- tips

/** Highest chat tier (0..3) these accounts have unlocked with `handle` by tipping. */
export async function unlockedTierDb(accountIds, handle) {
  if (!accountIds.length) return 0;
  return Number(await rpc('am_unlocked', { p_accounts: accountIds, p_handle: handle })) || 0;
}

// ---------------------------------------------------------------- Legends

/** Records that an account unlocked a Legend with a super like (idempotent). */
export const legendUnlock = (account, handle) => rpc('am_legend_unlock', { p_account: account, p_handle: handle });

/** True if any of these accounts has unlocked the Legend. */
export async function legendUnlocked(accountIds, handle) {
  if (!accountIds.length) return false;
  return Boolean(await rpc('am_legend_unlocked', { p_accounts: accountIds, p_handle: handle }));
}

// ---------------------------------------------------------------- introductions waitlist

/** Joins, leaves or checks the "meet someone real" list. Returns whether the account is on it. */
export const introWaitlist = async (account, action, show = null, pace = null) =>
  Boolean(await rpc('am_intro', { p_account: account, p_action: action, p_show: show, p_pace: pace }));

// ---------------------------------------------------------------- creator program waitlist

/** Joins, leaves or checks the creator waitlist. Returns whether the account is on it. */
export const creatorWaitlist = async (account, action, name = null, social = null, audience = null) =>
  Boolean(await rpc('am_creator', { p_account: account, p_action: action, p_name: name, p_social: social, p_audience: audience }));

/** Stores an in-app report (handle, reason, optional note; never chat content). Returns its id. */
export const fileReport = async (account, handle, reason, details = null) =>
  Number(await rpc('am_report', { p_account: account, p_handle: handle, p_reason: reason, p_details: details }));

// ---- Spaces and discovery (Growth Pilot, phase 2): anonymous counts, referrals, founder stats.
/** One more chat reply for a house character today (no account, no content). */
export const bumpAgent = (handle) => rpc('am_bump_agent', { p_handle: handle });
/** {handle: chats} over the last 7 days. */
export async function trendingCounts() {
  const rows = (await rpc('am_trending', {})) || [];
  return Object.fromEntries(rows.map((r) => [r.handle, Number(r.chats) || 0]));
}
/** Records a referral visit or sign-up; a sign-up counts once per account. */
export const logRef = async (ref, kind, handle = null, account = null) =>
  Boolean(await rpc('am_ref', { p_ref: ref, p_kind: kind, p_handle: handle, p_account: account }));
/** Aggregates for the private stats page. */
export const founderStats = () => rpc('am_stats', {});
