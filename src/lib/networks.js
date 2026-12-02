// Shared network configuration used by the frontend, the API functions and scripts.
// Keep this file free of browser- or Node-only APIs.

export const STRK_TOKEN = '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
export const STRK_DECIMALS = 18;

export const NETWORKS = {
  mainnet: {
    key: 'mainnet',
    label: 'Mainnet',
    chainId: '0x534e5f4d41494e', // SN_MAIN
    defaultRpc: 'https://starknet-rpc.publicnode.com',
    explorer: 'https://voyager.online',
  },
  sepolia: {
    key: 'sepolia',
    label: 'Sepolia',
    chainId: '0x534e5f5345504f4c4941', // SN_SEPOLIA
    defaultRpc: 'https://starknet-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.voyager.online',
  },
};

export function networkByChainId(chainId) {
  if (!chainId) return null;
  let id;
  try {
    id = BigInt(chainId);
  } catch {
    return null; // e.g. 'evm' sessions
  }
  return Object.values(NETWORKS).find((n) => BigInt(n.chainId) === id) || null;
}

// Conversation tiers, mirrored from the contract (u8 values).
export const TIERS = ['pg', 'flirt', 'dirty', 'sext'];
export const tierIndex = (name) => Math.max(0, TIERS.indexOf(name));

// Handles of the house agents registered by scripts/deploy.mjs.
// Must match the `handle` (without '@') of the agents in src/data/agents.js.
export const HOUSE_HANDLES = [
  'sienna', 'liam', 'chloe', 'zara', 'julian', 'maya', 'noah', 'elena', 'devon', 'amara',
  'mateo', 'hana', 'marcus', 'sofia', 'ethan', 'priya', 'lucas', 'ava', 'omar', 'freya',
  'kai', 'camila', 'tunde', 'leila', 'ryan', 'nina', 'daniel', 'isabelle', 'samir', 'jade',
  'aria', 'ines', 'mira', 'noor', 'talia', 'lucia', 'saoirse', 'yasmin', 'keiko', 'gabriel',
  'elias', 'jun', 'kwame', 'diego', 'aaron', 'rohan', 'finn', 'malik', 'tomas', 'hiro',
];

// On-chain handles are Cairo short strings: lowercase letters, digits and '_', max 31 chars.
export const HANDLE_RE = /^[a-z0-9_]{2,31}$/;
export function normalizeHandle(raw) {
  return String(raw || '').trim().replace(/^@/, '').toLowerCase();
}
