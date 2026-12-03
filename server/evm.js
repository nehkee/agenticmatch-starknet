// "Sign in with Ethereum" (EIP-4361-style message + personal_sign), verified offline.
// Works for regular EVM wallets (MetaMask, Rabby, Coinbase Wallet...). Smart-contract
// wallets that sign via EIP-1271 are not supported yet.
import { randomBytes } from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { SESSION_TTL_MS, open, sign } from './session.js';

const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const enc = new TextEncoder();
const hex = (bytes) => Buffer.from(bytes).toString('hex');

export const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function buildSiweMessage({ domain, address, nonce, issuedAt }) {
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    '',
    'Sign in to AgenticMatch. This does not send a transaction or cost gas.',
    '',
    `URI: https://${domain}`,
    'Version: 1',
    'Chain ID: 1',
    `Nonce: ${nonce}`,
    `Issued At: ${new Date(issuedAt).toISOString()}`,
  ].join('\n');
}

export function createEvmChallenge(address, domain, now = Date.now()) {
  const c = { address: address.toLowerCase(), domain, nonce: randomBytes(12).toString('hex'), issuedAt: now };
  return { token: sign('evm-challenge', c), message: buildSiweMessage({ ...c, address }) };
}

/** Address (lowercase 0x...) that produced a personal_sign signature over `message`. */
export function recoverPersonalSign(message, signature) {
  const body = enc.encode(message);
  const prefix = enc.encode(`\x19Ethereum Signed Message:\n${body.length}`);
  const digest = keccak_256(new Uint8Array([...prefix, ...body]));
  const sig = Buffer.from(String(signature).replace(/^0x/, ''), 'hex');
  if (sig.length !== 65) throw new Error('bad signature length');
  let v = sig[64];
  if (v >= 27) v -= 27;
  const pub = secp256k1.Signature.fromCompact(sig.subarray(0, 64)).addRecoveryBit(v).recoverPublicKey(digest).toRawBytes(false);
  return '0x' + hex(keccak_256(pub.subarray(1)).subarray(-20));
}

export async function verifyEvmChallenge({ token, signature, message }, now = Date.now(), useNonce = async () => true) {
  const c = open('evm-challenge', token);
  if (!c) return { error: 'Invalid challenge' };
  if (now - c.issuedAt > CHALLENGE_TTL_MS) return { error: 'Challenge expired' };
  // The message must be exactly the one we issued (any checksum casing of the address).
  const expected = buildSiweMessage({ ...c, address: c.address });
  if (String(message || '').toLowerCase() !== expected.toLowerCase()) return { error: 'Message mismatch' };
  let recovered;
  try {
    recovered = recoverPersonalSign(message, signature);
  } catch {
    return { error: 'Signature rejected' };
  }
  if (recovered !== c.address) return { error: 'Signature rejected' };
  if (!(await useNonce(c.nonce))) return { error: 'This sign-in was already used — try again' };
  const exp = now + SESSION_TTL_MS;
  return { session: sign('session', { address: c.address, chainId: 'evm', exp }), address: c.address, chainId: 'evm', exp };
}
