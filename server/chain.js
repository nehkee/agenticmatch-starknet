// Read-only contract queries used by the API to check what a user has paid for.
import { RpcProvider, shortString } from 'starknet';
import { networkByChainId } from '../src/lib/networks.js';

const env = (name) => process.env[name] || process.env[`VITE_${name}`] || '';

export function rpcUrlFor(network) {
  return env(`RPC_URL_${network.key.toUpperCase()}`) || network.defaultRpc;
}

export function contractFor(network) {
  return env(`CONTRACT_ADDRESS_${network.key.toUpperCase()}`);
}

const providers = new Map();
function providerFor(network) {
  if (!providers.has(network.key)) {
    providers.set(network.key, new RpcProvider({ nodeUrl: rpcUrlFor(network) }));
  }
  return providers.get(network.key);
}

// Small cache so a burst of chat messages doesn't hit the RPC every time.
const cache = new Map();
const CACHE_MS = 30_000;

async function cachedCall(network, entrypoint, calldata) {
  const contractAddress = contractFor(network);
  if (!contractAddress) return null;
  const key = `${network.key}:${entrypoint}:${calldata.join(',')}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await providerFor(network).callContract({ contractAddress, entrypoint, calldata });
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return value;
}

/** Highest conversation tier (0..3) the session's wallet has unlocked for `handle`. */
export async function unlockedTier(session, handle) {
  const network = session && networkByChainId(session.chainId);
  if (!network) return 0;
  try {
    const res = await cachedCall(network, 'unlocked_tier', [
      session.address,
      shortString.encodeShortString(handle),
    ]);
    return res ? Number(BigInt(res[0])) : 0;
  } catch {
    return 0;
  }
}

/** Number of voice notes the session's wallet has bought from `handle`. */
export async function voiceNotesBought(session, handle) {
  const network = session && networkByChainId(session.chainId);
  if (!network) return 0;
  try {
    const res = await cachedCall(network, 'voice_notes', [
      session.address,
      shortString.encodeShortString(handle),
    ]);
    return res ? Number(BigInt(res[0])) : 0;
  } catch {
    return 0;
  }
}
