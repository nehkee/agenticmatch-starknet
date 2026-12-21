import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as web3 from '@solana/web3.js';
import { associatedTokenAddress, createAtaIdempotentIx, transferCheckedIx } from '../src/lib/solanaTx.js';

// Expected values were produced by @solana/spl-token 0.4.15 (removed Dec 2026) for the same inputs,
// so the hand-built instructions are byte-for-byte what the old library sent.
const REF = {"fromAta": "FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B", "toAta": "AmvU9KEJZ2F3u7E3H43k1VU3S5GZPPSKQzJnbJtAJjvN", "create": {"program": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "keys": [["9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", true, true], ["AmvU9KEJZ2F3u7E3H43k1VU3S5GZPPSKQzJnbJtAJjvN", false, true], ["HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH", false, false], ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", false, false], ["11111111111111111111111111111111", false, false], ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", false, false]], "data": "01"}, "transfer": {"program": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "keys": [["FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B", false, true], ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", false, false], ["AmvU9KEJZ2F3u7E3H43k1VU3S5GZPPSKQzJnbJtAJjvN", false, true], ["9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", true, false]], "data": "0cf0e13c000000000006"}};
const P = (s) => new web3.PublicKey(s);
const ser = (ix) => ({ program: ix.programId.toBase58(), keys: ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]), data: Buffer.from(ix.data).toString('hex') });

test('solana: USDC payment instructions match the old spl-token output exactly', async () => {
  const mint = P('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const payer = P('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
  const to = P('HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH');
  const fromAta = await associatedTokenAddress(web3, mint, payer);
  const toAta = await associatedTokenAddress(web3, mint, to);
  assert.equal(fromAta.toBase58(), REF.fromAta);
  assert.equal(toAta.toBase58(), REF.toAta);
  assert.deepEqual(ser(createAtaIdempotentIx(web3, payer, toAta, to, mint)), REF.create);
  assert.deepEqual(ser(transferCheckedIx(web3, fromAta, mint, toAta, payer, 3990000n, 6)), REF.transfer);
});

test('solana: the payment the wallet receives serializes synchronously and round-trips', async () => {
  const mint = P('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const payer = P('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
  const to = P('HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH');
  const tx = new web3.Transaction();
  const toAta = await associatedTokenAddress(web3, mint, to);
  tx.add(createAtaIdempotentIx(web3, payer, toAta, to, mint));
  tx.add(transferCheckedIx(web3, await associatedTokenAddress(web3, mint, payer), mint, toAta, payer, 1n, 6));
  tx.recentBlockhash = 'EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k';
  tx.feePayer = payer;
  // What payers.js hands the wallet: a VersionedTransaction, whose serialize() is synchronous in v3.
  const vtx = new web3.VersionedTransaction(tx.compileMessage());
  const bytes = vtx.serialize();
  assert.ok(!(bytes instanceof Promise) && bytes.length > 100);
  const back = web3.VersionedTransaction.deserialize(bytes);
  assert.equal(back.message.recentBlockhash, tx.recentBlockhash);
  assert.equal(back.message.compiledInstructions.length, 2);
  assert.ok(!JSON.stringify(Object.keys(JSON.parse(require_pkg()).dependencies)).includes('spl-token'));
});

import { readFileSync } from 'node:fs';
function require_pkg() { return readFileSync('package.json', 'utf8'); }
