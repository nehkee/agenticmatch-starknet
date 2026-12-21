// The two SPL-token instructions a USDC/USDT payment on Solana needs, built directly with
// @solana/web3.js instead of @solana/spl-token (whose dependency chain had known vulnerabilities).
// Classic token program only; USDC and USDT on Solana use it.

export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';

/** The associated token account of `owner` for `mint` (off-curve owners allowed, as before). */
export async function associatedTokenAddress(web3, mint, owner) {
  const { PublicKey } = web3;
  const [address] = await PublicKey.findProgramAddress(
    [owner.toBytes(), new PublicKey(TOKEN_PROGRAM_ID).toBytes(), mint.toBytes()],
    new PublicKey(ASSOCIATED_TOKEN_PROGRAM_ID),
  );
  return address;
}

/** Creates `ata` for `owner` if it doesn't exist yet; does nothing if it does (instruction 1, "idempotent"). */
export function createAtaIdempotentIx(web3, payer, ata, owner, mint) {
  const { PublicKey, TransactionInstruction } = web3;
  return new TransactionInstruction({
    programId: new PublicKey(ASSOCIATED_TOKEN_PROGRAM_ID),
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: new PublicKey(SYSTEM_PROGRAM_ID), isSigner: false, isWritable: false },
      { pubkey: new PublicKey(TOKEN_PROGRAM_ID), isSigner: false, isWritable: false },
    ],
    data: Uint8Array.from([1]),
  });
}

/** TransferChecked (token instruction 12): amount as u64 little-endian, then decimals. */
export function transferCheckedIx(web3, source, mint, destination, owner, amount, decimals) {
  const { PublicKey, TransactionInstruction } = web3;
  const data = new Uint8Array(10);
  data[0] = 12;
  new DataView(data.buffer).setBigUint64(1, BigInt(amount), true);
  data[9] = Number(decimals);
  return new TransactionInstruction({
    programId: new PublicKey(TOKEN_PROGRAM_ID),
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data,
  });
}
