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
    if (text.includes('23505')) throw new HttpError(409, 'This transaction was already used for a subscription');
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

export async function recordPayment(p) {
  const rows = await rpc('am_record_payment', {
    p_chain: p.chain,
    p_tx_hash: p.txHash,
    p_account: p.accountId,
    p_tier: p.tier,
    p_asset: p.asset,
    p_amount: p.amount,
    p_usd: p.usd,
    p_payer: p.payer,
    p_days: p.days,
  });
  return rows?.[0] || null;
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

export async function grantCredits(accountId, amount, source, ref, days) {
  return rpc('am_credit_grant', { p_account: accountId, p_amount: amount, p_source: source, p_ref: ref, p_days: days });
}

/** Spends credits (oldest first). Returns the new balance, or null if the balance is too low. */
export async function spendCredits(accountIds, amount, reason, ref) {
  const left = await rpc('am_credit_spend', { p_accounts: accountIds, p_amount: amount, p_reason: reason, p_ref: ref });
  return left === -1 ? null : left;
}

export async function recordCreditPayment(p) {
  return rpc('am_record_credit_payment', {
    p_chain: p.chain,
    p_tx_hash: p.txHash,
    p_account: p.accountId,
    p_product: p.product,
    p_asset: p.asset,
    p_amount: p.amount,
    p_usd: p.usd,
    p_payer: p.payer,
    p_credits: p.credits,
    p_days: p.days,
  });
}

export async function callStart(accountIds, accountId, agent, rate, maxMinutes) {
  const rows = await rpc('am_call_start', { p_accounts: accountIds, p_account: accountId, p_agent: agent, p_rate: rate, p_max_minutes: maxMinutes });
  return rows?.[0] || null;
}

export async function callEnd(callId, accountIds, days) {
  const rows = await rpc('am_call_end', { p_call: callId, p_accounts: accountIds, p_days: days });
  return rows?.[0] || null;
}
