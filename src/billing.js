// Subscription UI: plans, crypto checkout across chains, and plan status.
import { CallData, cairo } from 'starknet';
import { api, ApiError, setAccountToken } from './lib/api.js';
import { CHAINS, ADDRESS_RE, formatUnits } from './lib/payments.js';
import { PLANS } from './lib/plans.js';
import { NETWORKS } from './lib/networks.js';
import * as chain from './lib/chain.js';

const ACCOUNT_KEY = 'agenticmatch_account';

export function createBilling({ $, showToast, closeModal, storage, sessionToken, escapeHtml, evmAddress = () => null }) {
  const state = {
    plans: PLANS,
    assets: [],
    enabled: false,
    status: null,
    sel: { plan: null, chain: null, asset: null },
    quote: null, // { token, quote }
    timer: null,
  };

  // ---------------------------------------------------------------- account

  async function ensureAccount() {
    let token = storage.get(ACCOUNT_KEY);
    if (!token) {
      try {
        ({ token } = await api.billing({ action: 'account' }));
        storage.set(ACCOUNT_KEY, token);
      } catch {
        return null;
      }
    }
    setAccountToken(token);
    return token;
  }

  function copyAccountKey() {
    const t = storage.get(ACCOUNT_KEY);
    if (!t) return showToast('No account key yet');
    navigator.clipboard?.writeText(t);
    showToast('Account key copied — keep it private');
  }

  async function restoreAccountKey() {
    const t = (prompt('Paste your account key') || '').trim();
    if (!t) return;
    setAccountToken(t);
    try {
      await refreshStatus();
      storage.set(ACCOUNT_KEY, t);
      showToast('Account restored');
      renderStatus();
    } catch {
      setAccountToken(storage.get(ACCOUNT_KEY));
      showToast('That key was not recognised');
    }
  }

  // ---------------------------------------------------------------- status

  async function refreshStatus() {
    const s = await api.billing({ action: 'status' }, sessionToken());
    state.status = s;
    updateBadge();
    return s;
  }

  function updateBadge() {
    const s = state.status;
    const label = $('planLabel');
    if (!label) return;
    label.textContent = s && s.plan !== 'free' ? state.plans[s.plan]?.name || 'Plans' : 'Plans';
  }

  function renderStatus() {
    const s = state.status;
    const el = $('planStatus');
    if (!state.enabled) {
      el.innerHTML = 'Subscriptions are not set up on this deployment yet.';
      return;
    }
    if (!s) {
      el.textContent = 'Loading your plan…';
      return;
    }
    const plan = state.plans[s.plan] || state.plans.free;
    const until = s.expiresAt ? new Date(s.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null;
    const images = s.imagesPerDay > 0 ? `${Math.max(0, s.imagesPerDay - s.imagesToday)}/${s.imagesPerDay} photos left today` : 'No photos on this plan';
    const msgs = s.plan === 'free' && s.freeMessagesPerDay != null
      ? ` · ${Math.max(0, s.freeMessagesPerDay - s.messagesToday)}/${s.freeMessagesPerDay} free messages left today`
      : s.plan !== 'free' ? ' · Unlimited texting' : '';
    el.innerHTML = `<div class="font-bold text-white text-xs">${escapeHtml(plan.name)}${until ? ` <span class="font-normal text-slate-400">· active until ${until}</span>` : ''}</div><div class="mt-0.5">${images}${msgs}</div>`;
  }

  // ---------------------------------------------------------------- modal steps

  function step(n) {
    [1, 2, 3].forEach((i) => $(`planStep${i}`).classList.toggle('hidden', i !== n));
    if (n !== 3) clearInterval(state.timer);
  }

  function renderPlans() {
    const cur = state.status?.plan;
    $('planCards').innerHTML = ['buddy', 'companion']
      .map((id) => {
        const p = state.plans[id];
        const accent = id === 'companion' ? 'border-coral/60 bg-coral/10' : 'border-white/15 bg-white/5';
        return `
        <button onclick="choosePlan('${id}')" ${state.enabled ? '' : 'disabled'} class="text-left rounded-2xl p-3 border ${accent} space-y-1.5 hover:border-coral">
          <div class="flex items-center justify-between"><span class="text-xs font-extrabold">${p.name}</span>${cur === id ? '<span class="text-[9px] font-bold text-emerald-300">CURRENT</span>' : ''}</div>
          <div class="text-lg font-extrabold">$${p.usd.toFixed(2)}<span class="text-[10px] font-normal text-slate-400">/month</span></div>
          <ul class="text-[10px] text-slate-300 space-y-0.5">
            <li>✓ Unlimited texting</li>
            <li>✓ ${p.imagesPerDay} photos a day</li>
            <li>✓ Pay in crypto</li>
          </ul>
          <div class="text-[10px] font-bold text-coral">${cur === id ? 'Extend 30 days →' : 'Choose →'}</div>
        </button>`;
      })
      .join('');
  }

  async function openPlansModal() {
    $('plansModal').classList.remove('hidden');
    step(1);
    renderStatus();
    renderPlans();
    try {
      const info = await api.billing({ action: 'plans' });
      state.plans = info.plans;
      state.assets = info.assets;
      state.enabled = info.enabled;
      await ensureAccount();
      if (state.enabled) await refreshStatus();
    } catch (err) {
      state.enabled = false;
      if (err instanceof ApiError && err.status !== 503) showToast(err.message);
    }
    renderStatus();
    renderPlans();
  }

  function choosePlan(id) {
    if (!state.assets.length) return showToast('No payment methods are configured yet');
    state.sel = { plan: id, chain: state.sel.chain || state.assets[0].chain, asset: null };
    $('payTitle').textContent = `${state.plans[id].name} · $${state.plans[id].usd.toFixed(2)} for 30 days`;
    step(2);
    renderPayOptions();
  }

  function renderPayOptions() {
    const chains = [...new Set(state.assets.map((a) => a.chain))];
    if (!chains.includes(state.sel.chain)) state.sel.chain = chains[0];
    const assets = state.assets.filter((a) => a.chain === state.sel.chain);
    if (!assets.some((a) => a.asset === state.sel.asset)) state.sel.asset = assets[0].asset;
    const chip = (active) => `px-2.5 py-1 rounded-full text-[11px] font-bold border ${active ? 'bg-coral text-white border-coral' : 'bg-white/5 text-slate-300 border-white/10'}`;
    $('payChains').innerHTML = chains.map((c) => `<button onclick="choosePayChain('${c}')" class="${chip(c === state.sel.chain)}">${CHAINS[c].name}</button>`).join('');
    $('payAssets').innerHTML = assets.map((a) => `<button onclick="choosePayAsset('${a.asset}')" class="${chip(a.asset === state.sel.asset)}">${a.asset}</button>`).join('');
    // Prefill the payer when we already know it.
    const from = $('payFrom');
    if (state.sel.chain === 'starknet' && chain.wallet.address) from.value = chain.wallet.address;
    else if ((state.sel.chain === 'ethereum' || state.sel.chain === 'base') && evmAddress()) from.value = evmAddress();
    else if (!ADDRESS_RE[state.sel.chain].test(from.value.trim())) from.value = '';
  }

  function choosePayChain(c) {
    state.sel.chain = c;
    state.sel.asset = null;
    renderPayOptions();
  }
  function choosePayAsset(a) {
    state.sel.asset = a;
    renderPayOptions();
  }

  async function requestQuote() {
    const payer = $('payFrom').value.trim();
    if (!ADDRESS_RE[state.sel.chain].test(payer)) return showToast(`Enter your ${CHAINS[state.sel.chain].name} address`);
    const btn = $('quoteBtn');
    btn.disabled = true;
    try {
      await ensureAccount();
      state.quote = await api.billing({ action: 'quote', plan: state.sel.plan, chain: state.sel.chain, asset: state.sel.asset, payer }, sessionToken());
      renderQuote();
      step(3);
    } catch (err) {
      showToast(err.message || 'Could not get a quote');
    } finally {
      btn.disabled = false;
    }
  }

  function renderQuote() {
    const q = state.quote.quote;
    $('payAmount').textContent = `${q.display} ${q.asset}`;
    $('payToAddr').textContent = q.payTo;
    $('payNetLabel').textContent = `on ${CHAINS[q.chain].name}`;
    $('payTx').value = '';
    $('payMsg').classList.add('hidden');
    const tick = () => {
      const left = q.exp - Date.now();
      $('payExpiry').textContent = left > 0 ? `price held ${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}` : 'price expired — get new details';
    };
    tick();
    clearInterval(state.timer);
    state.timer = setInterval(tick, 1000);

    const direct = [];
    if (q.chain === 'starknet' && chain.wallet.address && chain.wallet.network?.key === 'mainnet' && BigInt(chain.wallet.address) === BigInt(q.payer)) {
      direct.push(`<button onclick="payDirect()" class="w-full py-2.5 rounded-xl bg-gradient-to-r from-coral to-violetGlow text-xs font-bold text-white">Pay with connected Starknet wallet</button>`);
    }
    if ((q.chain === 'ethereum' || q.chain === 'base') && window.ethereum) {
      direct.push(`<button onclick="payDirect()" class="w-full py-2.5 rounded-xl bg-gradient-to-r from-coral to-violetGlow text-xs font-bold text-white">Pay with browser wallet (${CHAINS[q.chain].name})</button>`);
    }
    $('payDirect').innerHTML = direct.join('') || `<p class="text-[10px] text-slate-500">Send the exact amount from <span class="font-mono">${escapeHtml(q.payer.slice(0, 8))}…</span> with your wallet app, then paste the transaction hash below.</p>`;
  }

  function payMsg(text, tone = 'text-slate-300') {
    const el = $('payMsg');
    el.className = `text-[11px] font-mono ${tone} bg-black/40 rounded-xl p-2.5 break-words`;
    el.textContent = text;
  }

  /** Pays straight from a connected wallet, then claims automatically. */
  async function payDirect() {
    const q = state.quote.quote;
    try {
      let txHash;
      if (q.chain === 'starknet') {
        payMsg('Approve the transfer in your Starknet wallet…');
        const { transaction_hash } = await chain.wallet.account.execute([
          { contractAddress: q.token, entrypoint: 'transfer', calldata: CallData.compile({ recipient: q.payTo, amount: cairo.uint256(q.amount) }) },
        ]);
        txHash = transaction_hash;
        payMsg('Sent. Waiting for confirmation…');
        await chain.providerFor(NETWORKS.mainnet).waitForTransaction(txHash).catch(() => {});
      } else {
        const eth = window.ethereum;
        const [from] = await eth.request({ method: 'eth_requestAccounts' });
        if (from.toLowerCase() !== q.payer.toLowerCase()) throw new Error(`Switch your wallet to ${q.payer.slice(0, 8)}… (the address you entered)`);
        await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAINS[q.chain].evmChainId }] });
        payMsg('Approve the payment in your wallet…');
        const amountHex = '0x' + BigInt(q.amount).toString(16);
        const tx = q.token
          ? { from, to: q.token, data: '0xa9059cbb' + q.payTo.slice(2).toLowerCase().padStart(64, '0') + BigInt(q.amount).toString(16).padStart(64, '0') }
          : { from, to: q.payTo, value: amountHex };
        txHash = await eth.request({ method: 'eth_sendTransaction', params: [tx] });
        payMsg(`Sent ${txHash.slice(0, 12)}… — waiting for confirmations (this can take a minute)…`);
      }
      $('payTx').value = txHash;
      await claimPayment({ retries: 12 });
    } catch (err) {
      payMsg(err?.message || 'Payment cancelled', 'text-rose-300');
    }
  }

  /** Verifies the payment on-chain. Retries while it's still confirming. */
  async function claimPayment({ retries = 0 } = {}) {
    const txHash = $('payTx').value.trim();
    if (!txHash) return showToast('Paste the transaction hash first');
    const btn = $('claimBtn');
    btn.disabled = true;
    try {
      for (let i = 0; ; i++) {
        try {
          payMsg('Checking the blockchain…');
          const res = await api.billing({ action: 'claim', token: state.quote.token, txHash }, sessionToken());
          state.status = res.status;
          updateBadge();
          renderStatus();
          renderPlans();
          clearInterval(state.timer);
          payMsg(`✓ ${state.plans[res.plan]?.name || 'Subscription'} active until ${new Date(res.expiresAt).toLocaleDateString()}`, 'text-emerald-300');
          showToast('Subscription active — enjoy!');
          return;
        } catch (err) {
          const pending = err instanceof ApiError && /not confirmed|not found yet|look up/.test(err.message);
          if (!pending || i >= retries) throw err;
          await new Promise((r) => setTimeout(r, 10_000));
        }
      }
    } catch (err) {
      payMsg(err.message || 'Verification failed', 'text-rose-300');
    } finally {
      btn.disabled = false;
    }
  }

  function copyText(id) {
    const text = $(id).textContent.split(' ')[0];
    navigator.clipboard?.writeText(id === 'payAmount' ? text : $(id).textContent);
    showToast('Copied');
  }

  return {
    state,
    ensureAccount,
    refreshStatus,
    openPlansModal,
    globals: {
      openPlansModal,
      choosePlan,
      choosePayChain,
      choosePayAsset,
      requestQuote,
      payDirect,
      claimPayment: () => claimPayment(),
      planBack: (n) => step(n),
      copyText,
      copyAccountKey,
      restoreAccountKey,
    },
  };
}
