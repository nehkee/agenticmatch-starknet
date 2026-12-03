// Crypto subscription payments: USD quotes and on-chain verification.
//
// Flow: the client asks for a quote (plan + chain + asset + the address it will pay from).
// The server prices it and stores it with an amount that is UNIQUE among recent quotes for that
// chain+asset (the last digits act as a payment reference). After paying, the client submits
// the tx hash; the server checks on-chain that the payer sent EXACTLY the quoted amount of that
// asset to the merchant address during the quote's window. Because no two live quotes share an
// amount, nobody can claim someone else's payment with a quote of their own, and the database
// records each transaction once (by its canonical hash) and each quote once.
import { randomUUID } from 'node:crypto';
import bs58 from 'bs58';
import { RpcProvider, hash as snHash } from 'starknet';
import { NETWORKS } from '../src/lib/networks.js';
import { ADDRESS_RE, MERCHANT, PAY_ASSETS, PAY_TO_ENV, TX_RE, canonicalTx, findAsset, sameAddress } from '../src/lib/payments.js';
import { HttpError } from './http.js';
import { open, sign } from './session.js';

const QUOTE_TTL_MS = 30 * 60 * 1000; // pay within 30 minutes
const CLAIM_WINDOW_MS = 3 * 24 * 60 * 60 * 1000; // claim within 3 days
const EARLY_MS = 2 * 60_000; // clock skew allowed before the quote was issued
const LATE_MS = 10 * 60_000; // grace after the quote expires (slow confirmations)
// Amounts stay unique for longer than any quote's payment window (2 + 30 + 10 minutes).
export const UNIQUE_WINDOW_S = 90 * 60;

const env = (k) => process.env[k] || '';

/**
 * The merchant address for a chain, or '' if the chain isn't enabled. The address is pinned in
 * code (MERCHANT). The env var only switches the chain on ("1"/"on" or the same address); an env
 * var with a DIFFERENT address disables the chain, unless ALLOW_UNPINNED_PAY_TO=1 (tests/dev).
 */
export function payTo(chain) {
  const v = env(PAY_TO_ENV[chain]).trim();
  if (!v) return '';
  if (v === '1' || v.toLowerCase() === 'on' || sameAddress(chain, v, MERCHANT[chain])) return MERCHANT[chain];
  if (env('ALLOW_UNPINNED_PAY_TO') === '1' && ADDRESS_RE[chain].test(v)) return v;
  console.error(`${PAY_TO_ENV[chain]} does not match the pinned merchant address; ${chain} payments disabled`);
  return '';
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
  await crossCheckPrices(prices, fetchImpl);
  priceCache = { at: Date.now(), prices };
  return prices;
}

const COINBASE_PAIRS = { bitcoin: 'BTC-USD', ethereum: 'ETH-USD', solana: 'SOL-USD', starknet: 'STRK-USD' };
const MAX_PRICE_DRIFT = 0.03;

/**
 * A wrong price would let people pay too little, so each CoinGecko price is checked against
 * Coinbase. If both answer and disagree by more than 3%, quoting stops for that asset. If
 * Coinbase can't be reached, CoinGecko is used alone.
 */
async function crossCheckPrices(prices, fetchImpl) {
  await Promise.all(
    Object.entries(COINBASE_PAIRS).map(async ([id, pair]) => {
      if (!(prices[id] > 0)) return;
      let ref;
      try {
        const r = await fetchImpl(`https://api.coinbase.com/v2/prices/${pair}/spot`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) return;
        ref = Number((await r.json())?.data?.amount);
      } catch {
        return;
      }
      if (ref > 0 && Math.abs(prices[id] - ref) / ref > MAX_PRICE_DRIFT) {
        console.error(`price mismatch for ${id}: coingecko ${prices[id]} vs coinbase ${ref}`);
        prices[id] = NaN;
      }
    }),
  );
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

/**
 * Prices and stores a quote. `reserve(row)` stores it and returns the final unique amount
 * (base + n * step); it is the database in production and injectable for tests.
 */
export async function createQuote({ accountId, plan, chain, asset, payer }, opts = {}) {
  const a = findAsset(chain, asset);
  if (!a) throw new HttpError(400, 'Unsupported payment option');
  const to = payTo(chain);
  if (!to) throw new HttpError(400, `${chain} payments are not enabled`);
  payer = String(payer || '').trim();
  if (!ADDRESS_RE[chain].test(payer)) throw new HttpError(400, 'Enter the address you will pay from');
  if (sameAddress(chain, payer, to)) throw new HttpError(400, 'Enter the address you will pay from');
  if (!(plan?.usd > 0)) throw new HttpError(400, 'Unknown plan');
  const prices = a.stable ? {} : await usdPrices(opts);
  const base = usdToUnits(plan.usd, a, prices);
  const now = opts.now ?? Date.now();
  const id = randomUUID();
  const normPayer = chain === 'solana' ? payer : chain === 'bitcoin' ? payer.toLowerCase() : '0x' + BigInt(payer).toString(16);
  const reserve = opts.reserve;
  if (!reserve) throw new HttpError(503, 'Payments are not configured on this deployment');
  const amount = BigInt(await reserve({ id, accountId, product: plan.id, usd: plan.usd, chain, asset, base, step: a.tag, payTo: to, payer: normPayer, ttlSeconds: QUOTE_TTL_MS / 1000 }));
  if (amount <= base || amount > base + 5000n * a.tag) throw new HttpError(502, 'Could not create a quote, try again');
  const q = {
    id,
    acct: accountId,
    plan: plan.id,
    usd: plan.usd,
    chain,
    asset,
    amount: amount.toString(),
    payTo: to,
    payer: normPayer,
    iat: now,
    exp: now + QUOTE_TTL_MS,
  };
  return { quote: q, token: sign('quote', q) };
}

export function openQuote(token, now = Date.now()) {
  const q = open('quote', token);
  if (!q) throw new HttpError(400, 'Invalid quote');
  if (!q.id) throw new HttpError(400, 'This quote is from an older version — request a new one');
  if (now > q.exp + CLAIM_WINDOW_MS) throw new HttpError(400, 'Quote too old — request a new one');
  return q;
}

/** Checks a verified transfer against the quote. Pure; unit-tested. */
export function checkTransfer(q, t) {
  if (!t.success) return 'Transaction failed on-chain';
  if (t.found === false) return 'Transaction not found yet — if you just sent it, wait a minute and try again';
  if (!t.confirmed) return 'Transaction not confirmed yet — try again in a minute';
  // Exact amount: the last digits identify this quote, so a different amount isn't this payment.
  if (t.amount === 0n) return 'This transaction doesn\'t send the quoted asset from the address you entered to our address';
  if (t.amount !== BigInt(q.amount)) {
    return 'The amount sent doesn\'t exactly match this quote. Contact support with your transaction hash';
  }
  const ts = Number(t.timestamp) * 1000;
  if (!(ts > 0)) return 'Transaction not confirmed yet — try again in a minute';
  if (ts < q.iat - EARLY_MS || ts > q.exp + LATE_MS) {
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
  if (r.transaction_hash && BigInt(r.transaction_hash) !== BigInt(txHash)) throw new Error('receipt hash mismatch');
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
const EVM_CONFIRMATIONS = { ethereum: 6, base: 10 };
const CHAIN_IDS = { ethereum: 1, base: 8453 };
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
  if (String(tx.hash).toLowerCase() !== txHash || String(receipt.transactionHash).toLowerCase() !== txHash) throw new Error('hash mismatch');
  if (tx.chainId && BigInt(tx.chainId) !== BigInt(CHAIN_IDS[q.chain])) throw new Error('wrong chain');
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
      params: [signature, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 }],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const { result: tx, error } = await res.json();
  if (error) throw new Error(error.message);
  if (!tx) return { success: true, confirmed: false, found: false, amount: 0n, timestamp: 0 };
  if (!tx.transaction?.signatures?.includes(signature)) throw new Error('signature mismatch');
  const success = tx.meta != null && tx.meta.err == null;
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
  if (String(tx.txid).toLowerCase() !== txid) throw new Error('txid mismatch');
  const fromPayer = (tx.vin || []).some((i) => sameAddress('bitcoin', i.prevout?.scriptpubkey_address, q.payer));
  const amount = fromPayer
    ? (tx.vout || []).filter((o) => sameAddress('bitcoin', o.scriptpubkey_address, q.payTo)).reduce((s, o) => s + BigInt(o.value), 0n)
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

/** Canonical, validated spelling of a transaction id, or a 400. */
export function normalizeTx(chain, txHash) {
  const tx = canonicalTx(chain, txHash);
  const bad = () => new HttpError(400, 'That doesn\'t look like a transaction hash for ' + chain);
  if (!tx) throw bad();
  if (chain === 'solana') {
    let bytes;
    try {
      bytes = bs58.decode(tx);
    } catch {
      throw bad();
    }
    if (bytes.length !== 64 || bs58.encode(bytes) !== tx) throw bad();
  }
  return tx;
}

/** Verifies the payment on-chain. `txHash` must already be canonical (normalizeTx). */
export async function verifyPayment(q, txHash) {
  if (canonicalTx(q.chain, txHash) !== txHash) throw new HttpError(400, 'That doesn\'t look like a transaction hash for ' + q.chain);
  if (!sameAddress(q.chain, q.payTo, payTo(q.chain))) throw new HttpError(400, 'This quote is for an address we no longer use — request a new one');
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
