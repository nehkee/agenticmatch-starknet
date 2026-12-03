// Browser-side Starknet integration: wallet connection (get-starknet), contract reads, payments.
import { connect as gsConnect, disconnect as gsDisconnect } from '@starknet-io/get-starknet';
import { CallData, RpcProvider, WalletAccount, cairo, shortString, stark } from 'starknet';
import { NETWORKS, STRK_TOKEN, networkByChainId } from './networks.js';

// import.meta.env in the Vite bundle; process.env lets Node tests import this module.
const env = import.meta.env || globalThis.process?.env || {};
const envFor = (prefix, net) => env[`${prefix}_${net.key.toUpperCase()}`] || '';

export const DEFAULT_NETWORK = NETWORKS[env.VITE_DEFAULT_NETWORK] || NETWORKS.sepolia;
export const contractAddressFor = (net) => (net ? envFor('VITE_CONTRACT_ADDRESS', net) : '');
const rpcFor = (net) => envFor('VITE_RPC_URL', net) || net.defaultRpc;

const providers = {};
export function providerFor(net) {
  if (!providers[net.key]) providers[net.key] = new RpcProvider({ nodeUrl: rpcFor(net) });
  return providers[net.key];
}

export { parseStrk, formatStrk } from './amounts.js';

const u256 = (lo, hi) => BigInt(lo) + (BigInt(hi) << 128n);
const enc = (s) => shortString.encodeShortString(s);

// ---------------------------------------------------------------- wallet state

const listeners = new Set();
export const wallet = { swo: null, account: null, address: null, network: null, chainId: null };
export const onWalletChange = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn(wallet));

async function attach(swo, { silent }) {
  const chainId = await swo.request({ type: 'wallet_requestChainId' });
  const net = networkByChainId(chainId);
  const provider = providerFor(net || DEFAULT_NETWORK);
  const account = silent
    ? await WalletAccount.connectSilent(provider, swo)
    : await WalletAccount.connect(provider, swo);
  if (!account?.address) return null;
  Object.assign(wallet, { swo, account, address: account.address, network: net, chainId });

  if (!swo.__agenticmatchBound) {
    swo.__agenticmatchBound = true;
    swo.on('accountsChanged', async (accounts) => {
      if (!accounts || !accounts.length) return disconnectWallet();
      await attach(swo, { silent: true }).catch(() => disconnectWallet());
      emit();
    });
    swo.on('networkChanged', async () => {
      await attach(swo, { silent: true }).catch(() => disconnectWallet());
      emit();
    });
  }
  return wallet;
}

export async function connectWallet({ silent = false } = {}) {
  // MetaMask's Starknet support works by downloading and running remote code inside our page,
  // so it's left out; Argent, Braavos and other injected Starknet wallets are unaffected.
  const swo = await gsConnect({ modalMode: silent ? 'neverAsk' : 'alwaysAsk', modalTheme: 'dark', exclude: ['metamask'] });
  if (!swo) return null;
  const w = await attach(swo, { silent });
  emit();
  return w;
}

export async function disconnectWallet() {
  try {
    await gsDisconnect({ clearLastWallet: true });
  } catch {
    /* ignore */
  }
  Object.assign(wallet, { swo: null, account: null, address: null, network: null, chainId: null });
  emit();
}

export async function switchNetwork(net) {
  if (!wallet.swo) return false;
  return wallet.swo.request({ type: 'wallet_switchStarknetChain', params: { chainId: net.chainId } });
}

export async function signTypedData(typedData) {
  const sig = await wallet.account.signMessage(typedData);
  return stark.formatSignature(sig).map((x) => '0x' + BigInt(x).toString(16));
}

// ---------------------------------------------------------------- reads

async function call(net, entrypoint, calldata = [], contractAddress = contractAddressFor(net)) {
  if (!contractAddress) throw new Error('Protocol contract not configured for ' + net.label);
  return providerFor(net).callContract({ contractAddress, entrypoint, calldata });
}

export async function strkBalance(net, address) {
  const r = await call(net, 'balance_of', [address], STRK_TOKEN);
  return u256(r[0], r[1]);
}

export async function getConfig(net) {
  const r = await call(net, 'get_config');
  return {
    token: r[0],
    treasury: r[1],
    protocol_fee_bps: Number(r[2]),
    agent_fee: u256(r[3], r[4]),
    arena_pass_price: u256(r[5], r[6]),
    voice_price: u256(r[7], r[8]),
    tier_flirt: u256(r[9], r[10]),
    tier_dirty: u256(r[11], r[12]),
    tier_sext: u256(r[13], r[14]),
  };
}

export async function getHuman(net, address) {
  const r = await call(net, 'get_human', [address]);
  const registered = BigInt(r[0]) === 1n;
  return { registered, name: registered ? shortString.decodeShortString(r[1]) : '' };
}

export async function agentCount(net, address) {
  return Number((await call(net, 'agent_count', [address]))[0]);
}

export async function getAgent(net, handle) {
  const r = await call(net, 'get_agent', [enc(handle)]);
  return {
    owner: BigInt(r[0]) === 0n ? null : r[0],
    isPrivate: BigInt(r[1]) === 1n,
    balance: u256(r[2], r[3]),
    registeredAt: Number(r[4]),
  };
}

export async function unlockedTier(net, address, handle) {
  return Number((await call(net, 'unlocked_tier', [address, enc(handle)]))[0]);
}

// ---------------------------------------------------------------- writes

const approveCall = (spender, amount) => ({
  contractAddress: STRK_TOKEN,
  entrypoint: 'approve',
  calldata: CallData.compile({ spender, amount: cairo.uint256(amount) }),
});

/**
 * Builds the multicall for a protocol action. `pay` (bigint wei) is approved first so the
 * contract can pull exactly that much STRK.
 */
export function buildCalls(net, action, args = {}, pay = 0n) {
  const contractAddress = contractAddressFor(net);
  const calls = [];
  if (pay > 0n) calls.push(approveCall(contractAddress, pay));
  const c = (entrypoint, calldata) => calls.push({ contractAddress, entrypoint, calldata });
  switch (action) {
    case 'register_human':
      c(action, [enc(args.name)]);
      break;
    case 'register_agent':
      c(action, CallData.compile({ handle: enc(args.handle), is_private: args.isPrivate ? 1 : 0, initial_fund: cairo.uint256(args.fund) }));
      break;
    case 'tip_agent':
      c(action, CallData.compile({ handle: enc(args.handle), amount: cairo.uint256(args.amount), tier: args.tier }));
      break;
    case 'unlock_voice_note':
      c(action, [enc(args.handle)]);
      break;
    case 'top_up_agent':
      c(action, CallData.compile({ handle: enc(args.handle), amount: cairo.uint256(args.amount) }));
      break;
    case 'withdraw_agent_balance':
      c(action, CallData.compile({ handle: enc(args.handle), amount: cairo.uint256(args.amount), to: args.to }));
      break;
    default:
      throw new Error('Unknown action ' + action);
  }
  return calls;
}

/** Sends the calls through the connected wallet and waits for L2 acceptance. */
export async function execute(calls, onSubmitted) {
  if (!wallet.account) throw new Error('Connect a wallet first');
  const { transaction_hash } = await wallet.account.execute(calls);
  onSubmitted?.(transaction_hash);
  const receipt = await providerFor(wallet.network).waitForTransaction(transaction_hash, {
    retryInterval: 2500,
  });
  const ok = typeof receipt.isSuccess === 'function' ? receipt.isSuccess() : receipt.execution_status === 'SUCCEEDED';
  if (!ok) {
    const reason = receipt.revert_reason || receipt.value?.revert_reason || 'reverted';
    const err = new Error(friendlyRevert(reason));
    err.hash = transaction_hash;
    throw err;
  }
  return transaction_hash;
}

const REVERTS = {
  HUMAN_EXISTS: 'This wallet already has a human identity',
  AGENT_QUOTA: 'Wallet limit reached: max 5 agents',
  HANDLE_TAKEN: 'That handle is already registered on-chain',
  TIP_TOO_LOW: 'Tip is below the minimum for that tier',
  PRIVATE_AGENT: 'Only the owner can pay a private companion',
  UNKNOWN_AGENT: 'This companion is not registered on-chain yet',
  NOT_AGENT_OWNER: 'Only the agent owner can withdraw',
  INSUFFICIENT_BALANCE: 'Agent balance is too low',
  PAUSED: 'The protocol is paused',
  'insufficient balance': 'Not enough STRK in your wallet',
};

export function friendlyRevert(msg) {
  const text = String(msg || '');
  for (const [k, v] of Object.entries(REVERTS)) if (text.includes(k)) return v;
  if (/reject|abort|cancel/i.test(text)) return 'Transaction cancelled in wallet';
  return text.length > 140 ? text.slice(0, 140) + '…' : text || 'Transaction failed';
}

export const explorerTx = (net, hash) => `${net.explorer}/tx/${hash}`;
export const explorerContract = (net, addr) => `${net.explorer}/contract/${addr}`;
