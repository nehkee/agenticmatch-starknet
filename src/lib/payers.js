// Pays a subscription quote straight from the user's wallet, per network.
//   connect(chain)  -> { address, walletName }   (prompts the wallet)
//   pay(chain, q)   -> transaction hash / signature
// Bitcoin has no browser-wallet standard, so it always uses the manual flow.
import { CallData, cairo } from 'starknet';
import * as chain from './chain.js';
import { NETWORKS } from './networks.js';
import { CHAINS, sameAddress } from './payments.js';
import { api } from './api.js';

const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

function solanaProvider() {
  if (window.phantom?.solana?.isPhantom) return { p: window.phantom.solana, name: 'Phantom' };
  if (window.solana?.isPhantom) return { p: window.solana, name: 'Phantom' };
  if (window.solflare?.isSolflare) return { p: window.solflare, name: 'Solflare' };
  if (window.backpack?.solana) return { p: window.backpack.solana, name: 'Backpack' };
  return null;
}

function evmName() {
  const e = window.ethereum;
  if (!e) return null;
  if (e.isRabby) return 'Rabby';
  if (e.isCoinbaseWallet) return 'Coinbase Wallet';
  if (e.isPhantom) return 'Phantom';
  if (e.isMetaMask) return 'MetaMask';
  return 'browser wallet';
}

/** What can pay on this chain right now: { ok, walletName } or { ok:false, openIn:[{label,url}] }. */
export function walletOption(chainId) {
  const here = encodeURIComponent(location.href);
  const host = location.host + location.pathname;
  if (chainId === 'starknet') return { ok: true, walletName: chain.wallet.address ? 'your Starknet wallet' : 'Starknet wallet' };
  if (chainId === 'ethereum' || chainId === 'base') {
    if (window.ethereum) return { ok: true, walletName: evmName() };
    return { ok: false, openIn: isMobile() ? [{ label: 'Open in MetaMask', url: `https://metamask.app.link/dapp/${host}` }, { label: 'Open in Coinbase Wallet', url: `https://go.cb-w.com/dapp?cb_url=${here}` }] : [] };
  }
  if (chainId === 'solana') {
    const sp = solanaProvider();
    if (sp) return { ok: true, walletName: sp.name };
    return { ok: false, openIn: [{ label: 'Open in Phantom', url: `https://phantom.app/ul/browse/${here}?ref=${encodeURIComponent(location.origin)}` }] };
  }
  return { ok: false, openIn: [] };
}

export async function connect(chainId) {
  if (chainId === 'starknet') {
    if (!chain.wallet.address) await chain.connectWallet();
    if (!chain.wallet.address) throw new Error('Wallet not connected');
    if (chain.wallet.network?.key !== 'mainnet') {
      await chain.switchNetwork(NETWORKS.mainnet).catch(() => {});
      await new Promise((r) => setTimeout(r, 800));
      if (chain.wallet.network?.key !== 'mainnet') throw new Error('Switch your Starknet wallet to Mainnet to pay');
    }
    return { address: chain.wallet.address, walletName: 'Starknet wallet' };
  }
  if (chainId === 'ethereum' || chainId === 'base') {
    const [address] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (!address) throw new Error('No account selected');
    return { address, walletName: evmName() };
  }
  if (chainId === 'solana') {
    const sp = solanaProvider();
    if (!sp) throw new Error('Install Phantom to pay with Solana');
    const res = await sp.p.connect();
    const address = (res?.publicKey || sp.p.publicKey)?.toString();
    if (!address) throw new Error('Wallet not connected');
    return { address, walletName: sp.name };
  }
  throw new Error('Pay with this network from your wallet app');
}

export async function pay(chainId, q) {
  if (chainId === 'starknet') {
    // Re-check right before sending: the user may have switched account or network meanwhile.
    if (chain.wallet.network?.key !== 'mainnet') throw new Error('Switch your Starknet wallet to Mainnet to pay');
    if (!sameAddress('starknet', chain.wallet.address, q.payer)) throw new Error('Your wallet switched accounts — start again');
    const { transaction_hash } = await chain.wallet.account.execute([
      { contractAddress: q.token, entrypoint: 'transfer', calldata: CallData.compile({ recipient: q.payTo, amount: cairo.uint256(q.amount) }) },
    ]);
    return transaction_hash;
  }

  if (chainId === 'ethereum' || chainId === 'base') {
    const eth = window.ethereum;
    const [from] = await eth.request({ method: 'eth_requestAccounts' });
    if (!sameAddress('ethereum', from, q.payer)) throw new Error('Your wallet switched accounts — start again');
    const target = CHAINS[chainId].evmChainId;
    const current = await eth.request({ method: 'eth_chainId' }).catch(() => null);
    if (current !== target) await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: target }] });
    // Some wallets "succeed" without switching. Never send on the wrong network.
    const now = await eth.request({ method: 'eth_chainId' });
    if (!now || BigInt(now) !== BigInt(target)) throw new Error(`Switch your wallet to ${CHAINS[chainId].name} and try again`);
    if (!/^0x[0-9a-fA-F]{40}$/.test(q.payTo) || !(BigInt(q.amount) > 0n)) throw new Error('Invalid payment details');
    const tx = q.token
      ? { from, chainId: target, to: q.token, data: '0xa9059cbb' + q.payTo.slice(2).toLowerCase().padStart(64, '0') + BigInt(q.amount).toString(16).padStart(64, '0') }
      : { from, chainId: target, to: q.payTo, value: '0x' + BigInt(q.amount).toString(16) };
    return eth.request({ method: 'eth_sendTransaction', params: [tx] });
  }

  if (chainId === 'solana') {
    const sp = solanaProvider();
    // Loaded only when someone actually pays with Solana. The Solana libraries expect Node's Buffer.
    const { Buffer } = await import('buffer');
    globalThis.Buffer ??= Buffer;
    const [web3, tok] = await Promise.all([import('@solana/web3.js'), import('./solanaTx.js')]);
    const { PublicKey, SystemProgram, Transaction, VersionedTransaction } = web3;
    const connected = (sp.p.publicKey || (await sp.p.connect())?.publicKey)?.toString();
    if (connected !== q.payer) throw new Error('Your wallet switched accounts — start again');
    const payer = new PublicKey(q.payer);
    const to = new PublicKey(q.payTo);
    const tx = new Transaction();
    if (!q.token) {
      tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: BigInt(q.amount) }));
    } else {
      const mint = new PublicKey(q.token);
      const fromAta = await tok.associatedTokenAddress(web3, mint, payer);
      const toAta = await tok.associatedTokenAddress(web3, mint, to);
      // Creates the recipient's token account if it doesn't exist yet (no-op otherwise).
      tx.add(tok.createAtaIdempotentIx(web3, payer, toAta, to, mint));
      tx.add(tok.transferCheckedIx(web3, fromAta, mint, toAta, payer, BigInt(q.amount), q.decimals));
    }
    const { blockhash, lastValidBlockHeight } = await api.billing({ action: 'solana-blockhash' });
    tx.recentBlockhash = blockhash;
    tx.lastValidBlockHeight = lastValidBlockHeight;
    tx.feePayer = payer;
    // web3.js v3 made legacy Transaction.serialize() async, which wallets don't expect. A
    // VersionedTransaction (legacy message inside) serializes synchronously and every major
    // Solana wallet (Phantom, Solflare, Backpack) signs it.
    const res = await sp.p.signAndSendTransaction(new VersionedTransaction(tx.compileMessage()));
    return typeof res === 'string' ? res : res.signature;
  }

  throw new Error('Pay with this network from your wallet app');
}
