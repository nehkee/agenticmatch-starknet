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
 */
export const PAY_ASSETS = [
  { chain: 'starknet', asset: 'STRK', decimals: 18, dp: 2, cg: 'starknet', token: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d' },
  { chain: 'starknet', asset: 'ETH', decimals: 18, dp: 6, cg: 'ethereum', token: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7' },
  { chain: 'starknet', asset: 'USDC', decimals: 6, stable: true, token: '0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb', alt: ['0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8'] },
  { chain: 'starknet', asset: 'USDT', decimals: 6, stable: true, token: '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8' },

  { chain: 'ethereum', asset: 'ETH', decimals: 18, dp: 6, cg: 'ethereum' },
  { chain: 'ethereum', asset: 'USDC', decimals: 6, stable: true, token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
  { chain: 'ethereum', asset: 'USDT', decimals: 6, stable: true, token: '0xdac17f958d2ee523a2206206994597c13d831ec7' },

  { chain: 'base', asset: 'ETH', decimals: 18, dp: 6, cg: 'ethereum' },
  { chain: 'base', asset: 'USDC', decimals: 6, stable: true, token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },

  { chain: 'solana', asset: 'SOL', decimals: 9, dp: 4, cg: 'solana' },
  { chain: 'solana', asset: 'USDC', decimals: 6, stable: true, token: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { chain: 'solana', asset: 'USDT', decimals: 6, stable: true, token: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },

  { chain: 'bitcoin', asset: 'BTC', decimals: 8, dp: 8, cg: 'bitcoin' },
];

export const findAsset = (chain, asset) => PAY_ASSETS.find((a) => a.chain === chain && a.asset === asset) || null;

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
