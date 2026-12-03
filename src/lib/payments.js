// Crypto payment options for subscriptions. Shared by the client (to render and send)
// and the server (to quote and verify). Keep free of browser- or Node-only APIs.

export const CHAINS = {
  starknet: { id: 'starknet', name: 'Starknet', explorerTx: 'https://voyager.online/tx/' },
  ethereum: { id: 'ethereum', name: 'Ethereum', evmChainId: '0x1', explorerTx: 'https://etherscan.io/tx/' },
  base: { id: 'base', name: 'Base', evmChainId: '0x2105', explorerTx: 'https://basescan.org/tx/' },
  solana: { id: 'solana', name: 'Solana', explorerTx: 'https://solscan.io/tx/' },
  bitcoin: { id: 'bitcoin', name: 'Bitcoin', explorerTx: 'https://mempool.space/tx/' },
};

/**
 * Every accepted (chain, asset) pair.
 * - `token`: ERC20 / SPL mint address; omitted for the chain's native coin.
 * - `alt`: other contract addresses accepted for the same asset (e.g. bridged USDC.e).
 * - `cg`: CoinGecko id for USD pricing; stablecoins are priced at $1.
 * - `dp`: decimals shown to the user when quoting volatile assets.
 * - `tag`: the smallest step (base units) used to make every open quote's amount unique, so a
 *   payment can only ever match the one quote it was made for (see server/payments.js).
 */
export const PAY_ASSETS = [
  { chain: 'starknet', asset: 'STRK', decimals: 18, dp: 2, cg: 'starknet', tag: 10n ** 12n, token: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d' },
  { chain: 'starknet', asset: 'ETH', decimals: 18, dp: 6, cg: 'ethereum', tag: 10n ** 9n, token: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7' },
  { chain: 'starknet', asset: 'USDC', decimals: 6, stable: true, tag: 1n, token: '0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb', alt: ['0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8'] },
  { chain: 'starknet', asset: 'USDT', decimals: 6, stable: true, tag: 1n, token: '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8' },

  { chain: 'ethereum', asset: 'ETH', decimals: 18, dp: 6, cg: 'ethereum', tag: 10n ** 9n },
  { chain: 'ethereum', asset: 'USDC', decimals: 6, stable: true, tag: 1n, token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
  { chain: 'ethereum', asset: 'USDT', decimals: 6, stable: true, tag: 1n, token: '0xdac17f958d2ee523a2206206994597c13d831ec7' },

  { chain: 'base', asset: 'ETH', decimals: 18, dp: 6, cg: 'ethereum', tag: 10n ** 9n },
  { chain: 'base', asset: 'USDC', decimals: 6, stable: true, tag: 1n, token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },

  { chain: 'solana', asset: 'SOL', decimals: 9, dp: 4, cg: 'solana', tag: 1000n },
  { chain: 'solana', asset: 'USDC', decimals: 6, stable: true, tag: 1n, token: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { chain: 'solana', asset: 'USDT', decimals: 6, stable: true, tag: 1n, token: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },

  { chain: 'bitcoin', asset: 'BTC', decimals: 8, dp: 8, cg: 'bitcoin', tag: 1n },
];

export const findAsset = (chain, asset) => PAY_ASSETS.find((a) => a.chain === chain && a.asset === asset) || null;

/**
 * The merchant's receiving addresses, pinned in code. The server only accepts payments to these
 * and the browser refuses to pay any other address, so a tampered environment variable or
 * server response can't redirect anyone's money. Changing them needs a code change and deploy.
 */
export const MERCHANT = {
  starknet: '0x038DcFfe08440cc6570cFFDC1A216DCDdc164208871f43e81095e5d8464C81c7',
  ethereum: '0x7C6C43D454D655545cc269E63c84496b769FD567',
  base: '0x7C6C43D454D655545cc269E63c84496b769FD567',
  solana: '3d5pNRTpJUWtBKyhJ9RDymhdo68gLzyabELCVzgNU8Rs',
  bitcoin: 'bc1p4uuknuzxe8xqd99w0tud0tn6tx7gwe36wp3h0uxtlcpnnkvhgn6qd7vdfd',
};

/** Same address? Hex chains compare by value (case and leading zeros don't matter). */
export function sameAddress(chain, a, b) {
  if (!a || !b) return false;
  if (chain === 'solana' || chain === 'bitcoin') return chain === 'bitcoin' ? a.toLowerCase() === b.toLowerCase() : a === b;
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

/** Which env var holds the merchant's receiving address for each chain. */
export const PAY_TO_ENV = {
  starknet: 'PAY_TO_STARKNET',
  ethereum: 'PAY_TO_EVM',
  base: 'PAY_TO_EVM',
  solana: 'PAY_TO_SOLANA',
  bitcoin: 'PAY_TO_BITCOIN',
};

export const ADDRESS_RE = {
  starknet: /^0x[0-9a-fA-F]{1,64}$/,
  ethereum: /^0x[0-9a-fA-F]{40}$/,
  base: /^0x[0-9a-fA-F]{40}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  bitcoin: /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/,
};

export const TX_RE = {
  starknet: /^0x[0-9a-fA-F]{1,64}$/,
  ethereum: /^0x[0-9a-fA-F]{64}$/,
  base: /^0x[0-9a-fA-F]{64}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{64,90}$/,
  bitcoin: /^[0-9a-fA-F]{64}$/,
};

/** Base units (bigint) -> human string with up to `dp` decimals. */
export function formatUnits(value, decimals, dp = decimals) {
  const v = BigInt(value);
  const unit = 10n ** BigInt(decimals);
  const whole = v / unit;
  let frac = (v % unit).toString().padStart(decimals, '0').slice(0, dp).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

/**
 * One canonical spelling per transaction, so the same payment can't be claimed twice by writing
 * its hash differently (e.g. Starknet hashes with or without leading zeros). Returns null if invalid.
 */
export function canonicalTx(chain, tx) {
  const s = String(tx || '').trim();
  if (!TX_RE[chain]?.test(s)) return null;
  if (chain === 'starknet') {
    const n = BigInt(s);
    if (n === 0n || n >= 2n ** 252n) return null;
    return '0x' + n.toString(16).padStart(64, '0');
  }
  if (chain === 'ethereum' || chain === 'base' || chain === 'bitcoin') return s.toLowerCase();
  return s; // Solana: base58 is case-sensitive; checked for exactly 64 bytes on the server.
}

/**
 * Checks a server quote against what the user picked and the app's own (pinned) data before
 * anything is shown or signed. Returns a quote whose payee, token, decimals and displayed amount
 * come from this file, not from the server. Throws if anything looks off.
 * `pinned`: require the pinned merchant address (false only for local development).
 */
export function checkQuote(q, { chain, asset, usd, pinned = true }) {
  const a = findAsset(chain, asset);
  const fail = (why) => {
    throw new Error(`Payment details didn't check out (${why}). Nothing was sent — please try again.`);
  };
  if (!a || !q || q.chain !== chain || q.asset !== asset) fail('network or coin');
  if (!ADDRESS_RE[chain].test(String(q.payTo || ''))) fail('address');
  if (pinned && !sameAddress(chain, q.payTo, MERCHANT[chain])) fail('address');
  if ((q.token || null) !== (a.token || null)) fail('token');
  if (!/^[1-9][0-9]{0,40}$/.test(String(q.amount))) fail('amount');
  const amount = BigInt(q.amount);
  if (a.stable) {
    // Stablecoins: the plan price plus at most a cent of payment reference digits.
    const cents = (amount * 100n) / 10n ** BigInt(a.decimals);
    if (!(usd > 0) || cents < BigInt(Math.round(usd * 100)) || cents > BigInt(Math.round(usd * 100)) + 1n) fail('amount');
  }
  return { ...q, payTo: chain === 'bitcoin' || chain === 'solana' ? q.payTo : q.payTo, token: a.token || null, decimals: a.decimals, display: formatUnits(amount, a.decimals) };
}
