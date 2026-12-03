// "Sign in with Starknet": the SNIP-12 typed data a wallet signs to prove it owns an address.
// Built identically on the client (to sign) and the server (to verify).

import { shortString } from 'starknet';

export const SIWS_STATEMENT = 'Sign in to AgenticMatch';

/**
 * `chainId` is the hex chain id (e.g. 0x534e5f5345504f4c4941); SNIP-12 wants it as a short string.
 * `uri` is the app's origin, so a signature made for another site can't be replayed here.
 */
export function buildSignInTypedData({ chainId, nonce, issuedAt, uri }) {
  return {
    domain: { name: 'AgenticMatch', version: '1', chainId: shortString.decodeShortString(chainId), revision: '1' },
    primaryType: 'SignIn',
    types: {
      StarknetDomain: [
        { name: 'name', type: 'shortstring' },
        { name: 'version', type: 'shortstring' },
        { name: 'chainId', type: 'shortstring' },
        { name: 'revision', type: 'shortstring' },
      ],
      SignIn: [
        { name: 'statement', type: 'shortstring' },
        { name: 'uri', type: 'string' },
        { name: 'nonce', type: 'felt' },
        { name: 'issued_at', type: 'felt' },
      ],
    },
    message: { statement: SIWS_STATEMENT, uri: String(uri || ''), nonce, issued_at: String(issuedAt) },
  };
}
