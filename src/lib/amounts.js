// STRK amount helpers (18 decimals), shared and unit-tested.
import { STRK_DECIMALS } from './networks.js';

const UNIT = 10n ** BigInt(STRK_DECIMALS);

/** "3.5" -> 3500000000000000000n */
export function parseStrk(value) {
  const text = String(value).trim();
  if (!/^\d*(\.\d*)?$/.test(text) || text === '' || text === '.') throw new Error('Invalid amount');
  const [whole, frac = ''] = text.split('.');
  if (frac.length > STRK_DECIMALS) throw new Error('Too many decimals');
  return BigInt(whole || '0') * UNIT + BigInt((frac + '0'.repeat(STRK_DECIMALS)).slice(0, STRK_DECIMALS) || '0');
}

/** 3500000000000000000n -> "3.5" (max 2 decimals) */
export function formatStrk(wei) {
  const v = BigInt(wei);
  const whole = v / UNIT;
  const cents = ((v % UNIT) * 100n) / UNIT;
  return cents === 0n ? whole.toString() : `${whole}.${cents.toString().padStart(2, '0').replace(/0$/, '')}`;
}

