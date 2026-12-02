// Crypto subscription payments: USD quotes and on-chain verification.
//
// Flow: the client asks for a quote (plan + chain + asset + the address it will pay from).
// The server prices it, signs it, and returns the merchant address and exact amount.
// After paying, the client submits the tx hash; the server checks on-chain that the payer
// sent at least the quoted amount of that asset to the merchant address, after the quote
// was issued, and that the tx hash hasn't been used before (enforced by the database).
import { RpcProvider, hash as snHash } from 'starknet';
import { NETWORKS } from '../src/lib/networks.js';
import { ADDRESS_RE, PAY_ASSETS, PAY_TO_ENV, TX_RE, findAsset } from '../src/lib/payments.js';
import { HttpError } from './http.js';
import { open, sign } from './session.js';

const QUOTE_TTL_MS = 30 * 60 * 1000; // pay within 30 minutes
const CLAIM_WINDOW_MS = 3 * 24 * 60 * 60 * 1000; // claim within 3 days
const TOLERANCE_BPS = 100n; // accept 1% under the quote (exchange withdrawal rounding)

const env = (k) => process.env[k] || '';

export function payTo(chain) {
  return env(PAY_TO_ENV[chain]).trim();
}

/** Assets the deployment can accept (merchant address configured for the chain). */
export function availableAssets() {
  return PAY_ASSETS.filter((a) => payTo(a.chain)).map(({ chain, asset, decimals, stable }) => ({ chain, asset, decimals, stable: Boolean(stable) }));
}

// ---------------------------------------------------------------- pricing

let priceCache = { at: 0, prices: null };

export async function usdPrices({ fetchImpl = fetch } = {}) {
  if (priceCache.prices && Date.now() - priceCache.at < 60_000) return priceCache.prices;
  const ids = [...new Set(PAY_ASSETS.map((a) => a.cg).filter(Boolean))].join(',');
  const headers = env('COINGECKO_API_KEY') ? { 'x-cg-demo-api-key': env('COINGECKO_API_KEY') } : {};
  const res = await fetchImpl(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new HttpError(503, 'Price feed unavailable, try again in a minute');
  const data = await res.json();
  const prices = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Number(v.usd)]));
  priceCache = { at: Date.now(), prices };
  return prices;
}

/** USD -> base units of the asset, rounded up at the asset's display precision. */
export function usdToUnits(usd, a, prices) {
  if (a.stable) return BigInt(Math.round(usd * 100)) * 10n ** BigInt(a.decimals - 2);
  const price = prices[a.cg];
  if (!(price > 0)) throw new HttpError(503, `No price for ${a.asset}`);
  const step = 10n ** BigInt(a.decimals - a.dp);
  const raw = BigInt(Math.ceil((usd / price) * 10 ** a.dp));
  return raw * step;
}

// ---------------------------------------------------------------- quotes

export async function createQuote({ accountId, plan, chain, asset, payer }, opts = {}) {
  const a = findAsset(chain, asset);
  if (!a) throw new HttpError(400, 'Unsupported payment option');
  const to = payTo(chain);
  if (!to) throw new HttpError(400, `${chain} payments are not enabled`);
  if (!ADDRESS_RE[chain].test(String(payer || ''))) throw new HttpError(400, 'Enter the address you will pay from');
  const prices = a.stable ? {} : await usdPrices(opts);
  const amount = usdToUnits(plan.usd, a, prices);
  const now = opts.now ?? Date.now();
  const q = {
    acct: accountId,
    plan: plan.id,
    usd: plan.usd,
    chain,
    asset,
    amount: amount.toString(),
    payTo: to,
    payer: chain === 'bitcoin' || chain === 'solana' ? payer : payer.toLowerCase(),
    iat: now,
    exp: now + QUOTE_TTL_MS,
  };
  return { quote: q, token: sign('quote', q) };
}

export function openQuote(token, now = Date.now()) {
  const q = open('quote', token);
  if (!q) throw new HttpError(400, 'Invalid quote');
  if (now > q.exp + CLAIM_WINDOW_MS) throw new HttpError(400, 'Quote too old — request a new one');
  return q;
}

/** Checks a verified transfer against the quote. Pure; unit-tested. */
export function checkTransfer(q, t) {
  if (!t.success) return 'Transaction failed on-chain';
  if (t.found === false) return 'Transaction not found yet — if you just sent it, wait a minute and try again';
  if (!t.confirmed) return 'Transaction not confirmed yet — try again in a minute';
  const min = (BigInt(q.amount) * (10000n - TOLERANCE_BPS)) / 10000n;
  if (t.amount < min) return 'Payment amount is lower than the quote (or wasn\'t sent from the address you entered to our address)';
  const ts = t.timestamp * 1000;
  if (ts && (ts < q.iat - 120_000 || ts > q.exp + 10 * 60_000)) {
    return 'Payment time is outside this quote\'s window — request a new quote';
  }
  return null;
}

// ---------------------------------------------------------------- verifiers
// Each returns { success, confirmed, amount (bigint, base units from payer to payTo), timestamp }.

const eqAddr = (a, b) => {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
};

async function verifyStarknet(q, txHash) {
  const net = NETWORKS.mainnet;
  const provider = new RpcProvider({ nodeUrl: env('RPC_URL_MAINNET') || env('VITE_RPC_URL_MAINNET') || net.defaultRpc });
  const a = findAsset(q.chain, q.asset);
  const tokens = [a.token, ...(a.alt || [])];
  let receipt;
  try {
    receipt = await provider.getTransactionReceipt(txHash);
  } catch (e) {
    if (/not found|TXN_HASH_NOT_FOUND|29/i.test(e.message)) return { success: true, confirmed: false, found: false, amount: 0n, timestamp: 0 };
    throw e;
  }
  const r = receipt.value || receipt;
  const success = r.execution_status === 'SUCCEEDED';
  const confirmed = ['ACCEPTED_ON_L2', 'ACCEPTED_ON_L1'].includes(r.finality_status);
  const transferKey = snHash.getSelectorFromName('Transfer');
  let amount = 0n;
  for (const ev of r.events || []) {
    if (!tokens.some((t) => eqAddr(t, ev.from_address)) || !eqAddr(ev.keys?.[0], transferKey)) continue;
    // Cairo 1 tokens index from/to as keys; legacy ones put them in data.
    const [from, to, lo, hi] = ev.keys.length >= 3 ? [ev.keys[1], ev.keys[2], ev.data[0], ev.data[1]] : ev.data;
    if (eqAddr(from, q.payer) && eqAddr(to, q.payTo)) amount += BigInt(lo) + (BigInt(hi || 0) << 128n);
  }
  let timestamp = 0;
  if (r.block_number !== undefined) timestamp = (await provider.getBlock(r.block_number)).timestamp;
  return { success, confirmed, amount, timestamp };
}

const EVM_RPC = { ethereum: 'https://ethereum-rpc.publicnode.com', base: 'https://base-rpc.publicnode.com' };
const EVM_CONFIRMATIONS = { ethereum: 3, base: 5 };
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

async function evmRpc(chain, method, params) {
  const url = env(`RPC_URL_${chain.toUpperCase()}`) || EVM_RPC[chain];
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data.result;
}

async function verifyEvm(q, txHash) {
  const a = findAsset(q.chain, q.asset);
  // Public nodes answer unknown hashes with an "archive request" error; treat as not found.
  const lookup = (m) => evmRpc(q.chain, m, [txHash]).catch((e) => {
    if (/archive|not found/i.test(e.message)) return null;
    throw e;
  });
  const [tx, receipt, head] = await Promise.all([
    lookup('eth_getTransactionByHash'),
    lookup('eth_getTransactionReceipt'),
    evmRpc(q.chain, 'eth_blockNumber', []),
  ]);
  if (!tx || !receipt) return { success: true, confirmed: false, found: false, amount: 0n, timestamp: 0 };
  const success = receipt.status === '0x1';
  const confirmed = BigInt(head) - BigInt(receipt.blockNumber) + 1n >= BigInt(EVM_CONFIRMATIONS[q.chain]);
  let amount = 0n;
  if (!a.token) {
    if (eqAddr(tx.from, q.payer) && tx.to && eqAddr(tx.to, q.payTo)) amount = BigInt(tx.value);
  } else {
    for (const log of receipt.logs || []) {
      if (!eqAddr(log.address, a.token) || log.topics?.[0] !== TRANSFER_TOPIC) continue;
      if (eqAddr(log.topics[1], q.payer) && eqAddr(log.topics[2], q.payTo)) amount += BigInt(log.data);
    }
  }
  const block = await evmRpc(q.chain, 'eth_getBlockByNumber', [receipt.blockNumber, false]);
  return { success, confirmed, amount, timestamp: Number(BigInt(block.timestamp)) };
}

async function verifySolana(q, signature) {
  const a = findAsset(q.chain, q.asset);
  const url = env('RPC_URL_SOLANA') || 'https://api.mainnet-beta.solana.com';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getTransaction',
      params: [signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const { result: tx, error } = await res.json();
  if (error) throw new Error(error.message);
  if (!tx) return { success: true, confirmed: false, found: false, amount: 0n, timestamp: 0 };
  const success = tx.meta?.err == null;
  let amount = 0n;
  if (!a.token) {
    const ixs = [...(tx.transaction.message.instructions || []), ...(tx.meta.innerInstructions || []).flatMap((i) => i.instructions)];
    for (const ix of ixs) {
      const p = ix.parsed;
      if (ix.program === 'system' && p?.type === 'transfer' && p.info.source === q.payer && p.info.destination === q.payTo) {
        amount += BigInt(p.info.lamports);
      }
    }
  } else {
    const bal = (list, owner) =>
      (list || [])
        .filter((b) => b.mint === a.token && b.owner === owner)
        .reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
    const received = bal(tx.meta.postTokenBalances, q.payTo) - bal(tx.meta.preTokenBalances, q.payTo);
    const sent = bal(tx.meta.preTokenBalances, q.payer) - bal(tx.meta.postTokenBalances, q.payer);
    amount = received > 0n && sent >= received ? received : 0n;
  }
  return { success, confirmed: true, amount, timestamp: tx.blockTime || 0 };
}

async function verifyBitcoin(q, txid) {
  const base = env('BITCOIN_API') || 'https://mempool.space/api';
  const res = await fetch(`${base}/tx/${txid}`, { signal: AbortSignal.timeout(10_000) });
  if (res.status === 404 || res.status === 400) return { success: true, confirmed: false, found: false, amount: 0n, timestamp: 0 };
  if (!res.ok) throw new Error(`mempool ${res.status}`);
  const tx = await res.json();
  const fromPayer = (tx.vin || []).some((i) => i.prevout?.scriptpubkey_address === q.payer);
  const amount = fromPayer
    ? (tx.vout || []).filter((o) => o.scriptpubkey_address === q.payTo).reduce((s, o) => s + BigInt(o.value), 0n)
    : 0n;
  return { success: true, confirmed: Boolean(tx.status?.confirmed), amount, timestamp: tx.status?.block_time || 0 };
}

/** Recent blockhash for building Solana payments in the browser (public RPCs often block browsers). */
export async function solanaBlockhash() {
  const url = env('RPC_URL_SOLANA') || 'https://api.mainnet-beta.solana.com';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [{ commitment: 'confirmed' }] }),
    signal: AbortSignal.timeout(8000),
  });
  const { result, error } = await res.json();
  if (error || !result) throw new HttpError(502, 'Solana network unavailable, try again');
  return { blockhash: result.value.blockhash, lastValidBlockHeight: result.value.lastValidBlockHeight };
}

const VERIFIERS = { starknet: verifyStarknet, ethereum: verifyEvm, base: verifyEvm, solana: verifySolana, bitcoin: verifyBitcoin };

export async function verifyPayment(q, txHash) {
  if (!TX_RE[q.chain].test(String(txHash || ''))) throw new HttpError(400, 'That doesn\'t look like a transaction hash for ' + q.chain);
  let t;
  try {
    t = await VERIFIERS[q.chain](q, txHash);
  } catch (err) {
    console.error(`verify ${q.chain} ${txHash}:`, err?.message);
    throw new HttpError(502, 'Could not look up the transaction right now — try again shortly');
  }
  const problem = checkTransfer(q, t);
  if (problem) throw new HttpError(409, problem);
  return t;
}
