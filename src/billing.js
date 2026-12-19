// Subscription sheet: plans, wallet-first crypto checkout, manual fallback with QR.
import qrcode from 'qrcode-generator';
import { api, ApiError, setAccountToken } from './lib/api.js';
import { CHAINS, ADDRESS_RE, checkQuote, findAsset, sameAddress } from './lib/payments.js';
import { CALL_CREDITS_PER_MIN, CREDIT_DAYS, CREDIT_PACKS, DEPLOY_CREDITS, PHOTO_CREDITS, PLANS, PLAN_BONUS_CREDITS, TIP_EXCLUDED, TIP_MAX_USD, TIP_MIN_USD, TIP_PRESETS, TIP_TIERS, tipTier } from './lib/plans.js';
import * as payers from './lib/payers.js';
import * as chain from './lib/chain.js';
import { COIN_ICONS, FEATURE_ICONS, NETWORK_ICONS } from './ui/icons.js';

const ACCOUNT_KEY = 'agenticmatch_account';
const CHAIN_ORDER = ['base', 'solana', 'starknet', 'ethereum', 'bitcoin'];

export function createBilling({ $, showToast, storage, sessionToken, escapeHtml, evmAddress = () => null }) {
  const state = {
    plans: PLANS,
    packs: CREDIT_PACKS,
    rates: { callPerMinute: CALL_CREDITS_PER_MIN, photo: PHOTO_CREDITS, creditDays: CREDIT_DAYS, planBonus: PLAN_BONUS_CREDITS, deploy: DEPLOY_CREDITS },
    note: null,
    assets: [],
    enabled: false,
    status: null,
    view: 'plans', // plans | credits | tip | pay | manual | quote | working | done
    tip: null, // { handle, name, usd, onPaid } while tipping a companion
    sel: { plan: null, chain: null, asset: null },
    quote: null, // { token, quote }
    working: { text: '', hash: null },
    timer: null,
  };

  /** Status numbers from the server, coerced so nothing but numbers reaches the page. */
  function cleanStatus(s) {
    if (!s || typeof s !== 'object') return null;
    const n = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
    const date = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
    return {
      plan: Object.hasOwn(PLANS, s.plan) ? s.plan : 'free',
      expiresAt: date(s.expiresAt),
      imagesToday: n(s.imagesToday),
      imagesPerDay: n(s.imagesPerDay),
      messagesToday: n(s.messagesToday),
      freeMessagesPerDay: s.freeMessagesPerDay == null ? null : n(s.freeMessagesPerDay),
      credits: n(s.credits),
      creditsNextExpiry: date(s.creditsNextExpiry),
      creditsNextExpiryAmount: n(s.creditsNextExpiryAmount),
    };
  }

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
      render();
    } catch {
      setAccountToken(storage.get(ACCOUNT_KEY));
      showToast('That key was not recognised');
    }
  }

  // ---------------------------------------------------------------- status

  async function refreshStatus() {
    state.status = cleanStatus(await api.billing({ action: 'status' }, sessionToken()));
    updateBadge();
    return state.status;
  }

  function updateBadge() {
    const s = state.status;
    const label = $('planLabel');
    if (!label) return;
    const name = s && s.plan !== 'free' ? state.plans[s.plan]?.name : null;
    // Paid subscribers get the gold star badge. The blue check is reserved for identity-verified creators.
    if (name) label.innerHTML = `<span class="sub-badge" title="Subscriber" aria-label="Subscriber">★</span>${escapeHtml(name)}`;
    else label.textContent = 'Upgrade';
  }

  // ---------------------------------------------------------------- rendering helpers

  const money = (usd) => `$${Number(usd).toFixed(2)}`;
  const isTipSel = () => state.sel.plan === 'tip' && Boolean(state.tip);
  const product = (id) => (id === 'tip' && state.tip ? { id: 'tip', name: `Tip for ${state.tip.name}`, usd: state.tip.usd } : state.plans[id] || state.packs[id]);
  const isPack = (id) => Boolean(state.packs[id]);
  const usable = (a) => !isTipSel() || (!TIP_EXCLUDED.assets.includes(a.asset) && !TIP_EXCLUDED.chains.includes(a.chain));
  const chainsAvailable = () => CHAIN_ORDER.filter((c) => state.assets.some((a) => a.chain === c && usable(a)));
  const assetsFor = (c) => state.assets.filter((a) => a.chain === c && usable(a));

  function renderSteps() {
    const idx = { plans: 0, credits: 0, tip: 0, pay: 1, manual: 1, quote: 2, working: 2, done: 2 }[state.view];
    const first = state.view === 'tip' || isTipSel() ? 'Amount' : state.view === 'credits' || isPack(state.sel.plan) ? 'Credits' : 'Plan';
    $('planSteps').innerHTML = [first, 'Coin', 'Pay']
      .map((label, i) => {
        const on = i <= idx;
        return `<li class="flex flex-col gap-1">
          <span class="h-1 rounded-full ${on ? 'bg-gradient-to-r from-coral to-violetGlow' : 'bg-white/10'}"></span>
          <span class="text-[10px] font-bold ${on ? 'text-white' : 'text-slate-500'}">${label}</span>
        </li>`;
      })
      .join('');
  }

  function meter(used, total, color) {
    const pct = total > 0 ? Math.max(0, Math.min(100, ((total - used) / total) * 100)) : 0;
    return `<div class="h-1.5 rounded-full bg-white/10 overflow-hidden"><div class="h-full rounded-full ${color}" style="width:${pct}%"></div></div>`;
  }

  function statusCard() {
    const s = state.status;
    if (!state.enabled) return `<div class="rounded-2xl bg-white/5 border border-white/10 p-3 text-[11px] text-slate-400">Subscriptions aren't set up on this deployment yet.</div>`;
    if (!s) return `<div class="rounded-2xl bg-white/5 border border-white/10 p-3 text-[11px] text-slate-400">Loading your plan…</div>`;
    const plan = state.plans[s.plan] || state.plans.free;
    const until = s.expiresAt ? new Date(s.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null;
    const rows = [];
    if (s.imagesPerDay > 0) {
      rows.push(`<div class="space-y-1"><div class="flex justify-between text-[10px] text-slate-400"><span>Photos today</span><span class="font-mono text-slate-200">${Math.max(0, s.imagesPerDay - s.imagesToday)} / ${s.imagesPerDay} left</span></div>${meter(s.imagesToday, s.imagesPerDay, 'bg-gradient-to-r from-coral to-violetGlow')}</div>`);
    }
    if (s.plan === 'free' && s.freeMessagesPerDay != null) {
      rows.push(`<div class="space-y-1"><div class="flex justify-between text-[10px] text-slate-400"><span>Free messages today</span><span class="font-mono text-slate-200">${Math.max(0, s.freeMessagesPerDay - s.messagesToday)} / ${s.freeMessagesPerDay} left</span></div>${meter(s.messagesToday, s.freeMessagesPerDay, 'bg-emerald-400')}</div>`);
    }
    const expiry = s.creditsNextExpiry ? new Date(s.creditsNextExpiry).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null;
    rows.push(`<div class="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
      <div class="text-[11px]"><span class="font-extrabold text-white">${s.credits || 0}</span> <span class="text-slate-400">credits</span>${expiry && s.credits ? `<span class="text-slate-500"> · ${s.creditsNextExpiryAmount} expire ${expiry}</span>` : ''}</div>
      <button onclick="planBack('credits')" class="px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-[10px] font-bold">Buy credits</button>
    </div>`);
    return `<div class="rounded-2xl bg-white/[0.04] border border-white/10 p-3 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Your plan</span>
        <span class="text-xs font-extrabold ${s.plan === 'free' ? 'text-slate-200' : 'text-transparent bg-clip-text bg-gradient-to-r from-coral to-violetGlow'}">${escapeHtml(plan.name)}${until ? ` <span class="font-semibold text-slate-400">· renews by ${until}</span>` : ''}</span>
      </div>
      ${rows.join('') || '<p class="text-[11px] text-slate-400">No photos on the free plan.</p>'}
    </div>`;
  }

  function planCard(id) {
    const p = state.plans[id];
    const current = state.status?.plan === id;
    const hero = id === 'companion';
    const features = [
      [FEATURE_ICONS.chat, `Unlimited texting${p.fairUseDaily ? ` <span class="text-[10px] text-slate-500">(fair use, ${p.fairUseDaily} replies/day)</span>` : ''}`],
      [FEATURE_ICONS.voice, 'Voice notes both ways'],
      [FEATURE_ICONS.photo, `${p.imagesPerDay} photo${p.imagesPerDay === 1 ? '' : 's'} a day, on request`],
      [FEATURE_ICONS.spark, `+${state.rates.planBonus[id] || 0} bonus credits for calls`],
      ['<span class="sub-badge" aria-hidden="true">★</span>', 'Unlimited swipes and the gold subscriber star'],
    ];
    const inner = `
      <div class="relative rounded-[22px] p-4 space-y-3 ${hero ? 'bg-[#15101f]' : 'bg-white/[0.04] border border-white/10'}">
        <div class="flex items-center justify-between">
          <span class="text-sm font-extrabold">${p.name}</span>
          ${current ? '<span class="px-2 py-0.5 rounded-full bg-emerald-400/15 text-emerald-300 text-[9px] font-bold tracking-wide">CURRENT</span>' : hero ? '<span class="px-2 py-0.5 rounded-full bg-gradient-to-r from-coral to-violetGlow text-white text-[9px] font-bold tracking-wide">MOST POPULAR</span>' : ''}
        </div>
        <div class="flex items-baseline gap-1"><span class="text-3xl font-extrabold tracking-tight">${money(p.usd)}</span><span class="text-[11px] text-slate-400">/ 30 days</span></div>
        <ul class="space-y-1.5">${features.map(([icon, text]) => `<li class="flex items-center gap-2 text-[12px] text-slate-200"><span class="${hero ? 'text-coral' : 'text-slate-400'}">${icon}</span>${text}</li>`).join('')}</ul>
        <button onclick="choosePlan('${id}')" ${state.enabled ? '' : 'disabled'} class="w-full py-2.5 rounded-xl text-xs font-extrabold ${hero ? 'bg-gradient-to-r from-coral to-violetGlow text-white shadow-lg shadow-coral/30' : 'bg-white/10 hover:bg-white/15 text-white'}">${current ? 'Add 30 days' : `Get ${p.name}`}</button>
      </div>`;
    return hero ? `<div class="plan-glow rounded-[24px] p-[1.5px]">${inner}</div>` : inner;
  }

  function viewPlans() {
    return `${statusCard()}
      ${planCard('companion')}
      ${planCard('buddy')}
      <p class="text-[10px] text-slate-500 text-center">Pay with crypto on Base, Solana, Starknet, Ethereum or Bitcoin. No auto-renew — paying again adds 30 days.</p>`;
  }

  function viewCredits() {
    const r = state.rates;
    const packs = Object.values(state.packs).filter((p) => !p.superLikes);
    const card = (p, i) => {
      const best = i === packs.length - 1;
      const perMin = (p.usd / p.credits) * r.callPerMinute;
      // Credits per dollar compared with the smallest pack, shown as a bonus.
      const base = packs[0].credits / packs[0].usd;
      const bonus = Math.round(((p.credits / p.usd) / base - 1) * 100);
      const inner = `<div class="rounded-[22px] p-4 flex items-center justify-between gap-3 ${best ? 'bg-[#15101f]' : 'bg-white/[0.04] border border-white/10'}">
        <div class="space-y-0.5">
          <div class="flex items-center gap-2"><span class="text-xl font-extrabold">${p.credits.toLocaleString()}</span><span class="text-[11px] text-slate-400">credits</span>${bonus >= 5 ? `<span class="text-[10px] font-bold text-emerald-300">+${bonus}%</span>` : ''}${best ? '<span class="px-2 py-0.5 rounded-full bg-gradient-to-r from-coral to-violetGlow text-[9px] font-bold">BEST VALUE</span>' : ''}</div>
          <div class="text-[11px] text-slate-400">≈ ${Math.floor(p.credits / r.callPerMinute)} min of calls · $${perMin.toFixed(2)}/min</div>
        </div>
        <button onclick="choosePlan('${p.id}')" ${state.enabled ? '' : 'disabled'} class="shrink-0 px-4 py-2.5 rounded-xl text-xs font-extrabold ${best ? 'bg-gradient-to-r from-coral to-violetGlow text-white' : 'bg-white/10 hover:bg-white/15'}">${money(p.usd)}</button>
      </div>`;
      return best ? `<div class="plan-glow rounded-[24px] p-[1.5px]">${inner}</div>` : inner;
    };
    return `
      <div class="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/10 px-3 py-2.5">
        <button onclick="planBack('plans')" class="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white">${FEATURE_ICONS.back}Plans</button>
        <span class="text-xs font-extrabold">Credits · ${state.status?.credits || 0} left</span>
      </div>
      ${state.note ? `<div class="rounded-2xl bg-coral/10 border border-coral/30 p-3 text-[12px] text-rose-100">${escapeHtml(state.note)}</div>` : ''}
      <ul class="space-y-1.5 rounded-2xl bg-white/[0.03] border border-white/10 p-3">
        <li class="flex items-center gap-2 text-[12px] text-slate-200"><span class="text-emerald-300">${FEATURE_ICONS.voice}</span>Voice calls: ${r.callPerMinute} credits a minute, only for the minutes you talk</li>
        <li class="flex items-center gap-2 text-[12px] text-slate-200"><span class="text-coral">${FEATURE_ICONS.photo}</span>Extra photos beyond your plan: ${r.photo} credits each</li>
        <li class="flex items-center gap-2 text-[12px] text-slate-200"><span class="text-violet-300">${FEATURE_ICONS.lock}</span>Each purchase lasts ${r.creditDays} days. Oldest credits are used first.</li>
      </ul>
      ${packs.map(card).join('')}`;
  }

  function viewTip() {
    const t = state.tip;
    const tier = tipTier(t.usd);
    const chip = (usd) => {
      const on = Math.abs(usd - t.usd) < 0.001;
      const unlock = TIP_TIERS.find((x) => x.usd === usd);
      return `<button onclick="setTipAmount(${usd})" class="flex flex-col items-center gap-0.5 py-3 rounded-2xl border ${on ? 'border-coral bg-coral/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'}">
        <span class="text-lg font-extrabold">${money(usd)}</span>
        <span class="text-[10px] ${on ? 'text-rose-200' : 'text-slate-500'}">${unlock ? `unlocks ${escapeHtml(unlock.label)}` : 'just because'}</span>
      </button>`;
    };
    const unlockNote = tier
      ? `Unlocks <span class="font-bold text-white">${escapeHtml(TIP_TIERS.find((x) => x.tier === tier).label)}</span> chats with ${escapeHtml(t.name)}.`
      : `A little thank-you for ${escapeHtml(t.name)}.`;
    return `
      <div class="grid grid-cols-2 gap-2">${TIP_PRESETS.map(chip).join('')}</div>
      <div class="flex items-center gap-2 rounded-2xl bg-white/[0.04] border border-white/10 px-3 py-2">
        <span class="text-sm font-extrabold text-slate-400">$</span>
        <input id="tipCustom" type="number" inputmode="decimal" min="${TIP_MIN_USD}" max="${TIP_MAX_USD}" step="0.01" value="${t.usd}" oninput="setTipAmount(this.value, true)" class="flex-1 min-w-0 bg-transparent text-sm font-bold outline-none" aria-label="Tip amount in US dollars" />
        <span class="text-[10px] text-slate-500">$${TIP_MIN_USD}–$${TIP_MAX_USD}</span>
      </div>
      <p id="tipNote" class="text-[11px] text-slate-400 text-center">${unlockNote}</p>
      <button onclick="continueTip()" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-coral to-violetGlow text-sm font-extrabold text-white shadow-lg shadow-coral/30">Tip ${money(t.usd)}</button>
      <p class="text-[10px] text-slate-500 text-center">You'll approve the payment in your wallet. Card payments are coming later.</p>`;
  }

  function viewPay() {
    const p = product(state.sel.plan);
    const chains = chainsAvailable();
    const opt = payers.walletOption(state.sel.chain);
    const tile = (c) => {
      const on = c === state.sel.chain;
      return `<button onclick="choosePayChain('${c}')" class="flex flex-col items-center gap-1 py-2.5 rounded-2xl border ${on ? 'border-coral bg-coral/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'}">${NETWORK_ICONS[c]}<span class="text-[10px] font-bold ${on ? 'text-white' : 'text-slate-400'}">${CHAINS[c].name}</span></button>`;
    };
    const chip = (a) => {
      const on = a.asset === state.sel.asset;
      return `<button onclick="choosePayAsset('${a.asset}')" class="flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 rounded-full border text-[12px] font-bold ${on ? 'border-coral bg-coral/10 text-white' : 'border-white/10 bg-white/[0.03] text-slate-300'}">${COIN_ICONS[a.asset] || ''}${a.asset}</button>`;
    };
    let cta;
    if (opt.ok) {
      cta = `<button onclick="payWithWallet()" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-coral to-violetGlow text-sm font-extrabold text-white shadow-lg shadow-coral/30 flex items-center justify-center gap-2">${FEATURE_ICONS.wallet}Pay ${money(p.usd)} with ${escapeHtml(opt.walletName)}</button>`;
    } else if (opt.openIn?.length) {
      cta = `<div class="space-y-2">${opt.openIn.map((o) => `<a href="${o.url}" class="block w-full py-3 rounded-2xl bg-gradient-to-r from-coral to-violetGlow text-center text-sm font-extrabold text-white">${escapeHtml(o.label)}</a>`).join('')}
        <p class="text-[10px] text-slate-500 text-center">Opens this page inside the wallet app so you can pay in one tap.</p></div>`;
    } else {
      cta = `<button onclick="payManually()" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-coral to-violetGlow text-sm font-extrabold text-white">Continue to payment</button>`;
    }
    if (isTipSel() && !opt.ok && !opt.openIn?.length) {
      cta = `<p class="text-[12px] text-slate-400 text-center rounded-2xl bg-white/[0.03] border border-white/10 p-3">Tips are approved in a wallet. Install or open a wallet for this network, or pick another network.</p>`;
    }
    const manualLink = !isTipSel() && (opt.ok || opt.openIn?.length) ? `<button onclick="payManually()" class="w-full text-[11px] text-slate-400 hover:text-white py-1">Pay another way (send from any wallet)</button>` : '';
    const backTo = isTipSel() ? 'tip' : isPack(state.sel.plan) ? 'credits' : 'plans';
    const backLabel = isTipSel() ? 'Amount' : isPack(state.sel.plan) ? 'Credits' : 'Plans';
    const title = isTipSel() ? `${escapeHtml(p.name)} · ${money(p.usd)}` : `${isPack(state.sel.plan) ? (p.superLikes ? `${p.superLikes} super likes` : `${p.credits.toLocaleString()} credits`) : p.name} · ${money(p.usd)}`;
    return `
      <div class="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/10 px-3 py-2.5">
        <button onclick="planBack('${backTo}')" class="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white">${FEATURE_ICONS.back}${backLabel}</button>
        <span class="text-xs font-extrabold truncate">${title}</span>
      </div>
      <div class="space-y-1.5">
        <span class="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Network</span>
        <div class="grid grid-cols-5 gap-1.5">${chains.map(tile).join('')}</div>
      </div>
      <div class="space-y-1.5">
        <span class="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Coin</span>
        <div class="flex flex-wrap gap-1.5">${assetsFor(state.sel.chain).map(chip).join('')}</div>
      </div>
      <div class="pt-1 space-y-1">${cta}${manualLink}</div>`;
  }

  function viewManual() {
    const c = state.sel.chain;
    const prefill = c === 'starknet' && chain.wallet.address ? chain.wallet.address : (c === 'ethereum' || c === 'base') && evmAddress() ? evmAddress() : '';
    return `
      <div class="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/10 px-3 py-2.5">
        <button onclick="planBack('pay')" class="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white">${FEATURE_ICONS.back}Back</button>
        <span class="flex items-center gap-1.5 text-xs font-extrabold">${COIN_ICONS[state.sel.asset] || ''}${state.sel.asset} on ${CHAINS[c].name}</span>
      </div>
      <div class="space-y-1.5">
        <label for="payFrom" class="text-[10px] uppercase tracking-widest text-slate-500 font-bold">Address you'll pay from</label>
        <input id="payFrom" type="text" value="${escapeHtml(prefill)}" autocomplete="off" spellcheck="false" placeholder="Your ${CHAINS[c].name} wallet address" class="w-full font-mono text-[12px] bg-white/5 border border-white/10 focus:border-coral rounded-xl px-3 py-2.5 outline-none" />
        <p class="text-[10px] text-slate-500">We match your payment by this address. Send from a wallet you control, not an exchange.</p>
      </div>
      <button id="quoteBtn" onclick="requestQuote()" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-coral to-violetGlow text-sm font-extrabold text-white">Show payment details</button>`;
  }

  function qrSvg(text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }

  function paymentUri(q) {
    if (q.chain === 'bitcoin') return `bitcoin:${q.payTo}?amount=${q.display}`;
    if (q.chain === 'solana') return `solana:${q.payTo}?amount=${q.display}${q.token ? `&spl-token=${q.token}` : ''}`;
    return q.payTo;
  }

  function viewQuote() {
    const q = state.quote.quote;
    return `
      <div class="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/10 px-3 py-2.5">
        <button onclick="planBack('manual')" class="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white">${FEATURE_ICONS.back}Back</button>
        <span class="flex items-center gap-1.5 text-xs font-extrabold">${NETWORK_ICONS[q.chain].replace(/width="28" height="28"/, 'width="18" height="18"')}${CHAINS[q.chain].name}</span>
      </div>
      <div class="rounded-3xl bg-white/[0.04] border border-white/10 p-4 flex flex-col items-center gap-3">
        <div class="w-40 h-40 rounded-2xl bg-white p-1.5 [&>svg]:w-full [&>svg]:h-full">${qrSvg(paymentUri(q))}</div>
        <button onclick="copyText('amount')" class="flex items-center gap-2 text-2xl font-extrabold tracking-tight">${COIN_ICONS[q.asset] || ''}<span>${escapeHtml(q.display)} ${q.asset}</span><span class="text-slate-500">${FEATURE_ICONS.copy}</span></button>
        <button onclick="copyText('address')" class="w-full text-left rounded-xl bg-black/40 px-3 py-2 font-mono text-[10px] text-emerald-300 break-all flex items-center gap-2"><span class="flex-1">${escapeHtml(q.payTo)}</span><span class="text-slate-500">${FEATURE_ICONS.copy}</span></button>
        <div class="flex items-center gap-2 text-[11px] text-slate-400"><svg width="18" height="18" viewBox="0 0 36 36" class="-rotate-90"><circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="4"/><circle id="quoteRing" cx="18" cy="18" r="15" fill="none" stroke="#ff4d6d" stroke-width="4" stroke-dasharray="94.25" stroke-dashoffset="0" stroke-linecap="round"/></svg><span id="quoteTimer">Price held for 30:00</span></div>
      </div>
      <p class="text-[10px] text-slate-500 text-center">Send exactly this amount from <span class="font-mono">${escapeHtml(q.payer.slice(0, 10))}…</span>, then paste the transaction ID.</p>
      <input id="payTx" type="text" autocomplete="off" spellcheck="false" placeholder="Transaction hash / signature / txid" class="w-full font-mono text-[12px] bg-white/5 border border-white/10 focus:border-coral rounded-xl px-3 py-2.5 outline-none" />
      <button id="claimBtn" onclick="claimPayment()" class="w-full py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-sm font-extrabold text-white">Verify payment</button>
      <div id="payMsg" class="hidden text-[11px] rounded-xl p-2.5 break-words"></div>`;
  }

  function viewWorking() {
    const w = state.working;
    return `<div class="rounded-3xl bg-white/[0.04] border border-white/10 p-6 flex flex-col items-center gap-3 text-center">
      ${w.error ? `<div class="w-12 h-12 rounded-full bg-rose-500/15 text-rose-300 flex items-center justify-center text-xl">!</div>` : '<div class="spinner"></div>'}
      <div class="text-sm font-extrabold">${escapeHtml(w.title || 'Processing payment')}</div>
      <p class="text-[12px] text-slate-400">${escapeHtml(w.text || '')}</p>
      ${w.hash ? `<a target="_blank" rel="noopener" href="${CHAINS[state.sel.chain].explorerTx}${encodeURIComponent(w.hash)}" class="text-[11px] text-coral underline">View transaction</a>` : ''}
      ${w.hash && !w.error ? '<p class="text-[10px] text-slate-500">You can close this — we\'ll keep checking and let you know when it\'s active.</p>' : ''}
      ${w.error ? `<div class="w-full grid grid-cols-2 gap-2 pt-1"><button onclick="planBack('pay')" class="py-2.5 rounded-xl bg-white/10 text-xs font-bold">Back</button>${w.hash ? '<button onclick="retryClaim()" class="py-2.5 rounded-xl bg-coral text-xs font-bold text-white">Check again</button>' : '<button onclick="payWithWallet()" class="py-2.5 rounded-xl bg-coral text-xs font-bold text-white">Try again</button>'}</div>` : ''}
    </div>`;
  }

  function viewDone() {
    const s = state.status;
    if (isTipSel()) {
      const tier = tipTier(state.tip.usd);
      return `<div class="rounded-3xl plan-glow p-[1.5px]"><div class="rounded-[22px] bg-[#15101f] p-6 flex flex-col items-center gap-2 text-center">
        <div class="w-14 h-14 rounded-full bg-gradient-to-br from-coral to-violetGlow flex items-center justify-center text-white [&>svg]:w-7 [&>svg]:h-7">${FEATURE_ICONS.check}</div>
        <div class="text-lg font-extrabold">Tip sent to ${escapeHtml(state.tip.name)}</div>
        <p class="text-[12px] text-slate-400">${tier ? `${escapeHtml(TIP_TIERS.find((x) => x.tier === tier).label)} chats are unlocked. ` : ''}They'll see it in your chat.</p>
        <button onclick="closeModal('plansModal')" class="mt-2 w-full py-3 rounded-2xl bg-white text-black text-sm font-extrabold">Back to chat</button>
      </div></div>`;
    }
    if (isPack(state.sel.plan)) {
      const p = product(state.sel.plan);
      return `<div class="rounded-3xl plan-glow p-[1.5px]"><div class="rounded-[22px] bg-[#15101f] p-6 flex flex-col items-center gap-2 text-center">
        <div class="w-14 h-14 rounded-full bg-gradient-to-br from-coral to-violetGlow flex items-center justify-center text-white [&>svg]:w-7 [&>svg]:h-7">${FEATURE_ICONS.check}</div>
        <div class="text-lg font-extrabold">${p.superLikes ? `${p.superLikes} super likes added` : `${p.credits.toLocaleString()} credits added`}</div>
        <p class="text-[12px] text-slate-400">${p.superLikes ? 'Tap the ⭐ on a profile to super like them. They match with you and text first.' : `You now have ${s?.credits ?? p.credits} credits. Tap the green phone in any chat to call.`}</p>
        <button onclick="closeModal('plansModal')" class="mt-2 w-full py-3 rounded-2xl bg-white text-black text-sm font-extrabold">Back to chats</button>
      </div></div>`;
    }
    const plan = state.plans[s?.plan] || state.plans[state.sel.plan];
    const until = s?.expiresAt ? new Date(s.expiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';
    return `<div class="rounded-3xl plan-glow p-[1.5px]"><div class="rounded-[22px] bg-[#15101f] p-6 flex flex-col items-center gap-2 text-center">
      <div class="w-14 h-14 rounded-full bg-gradient-to-br from-coral to-violetGlow flex items-center justify-center text-white [&>svg]:w-7 [&>svg]:h-7">${FEATURE_ICONS.check}</div>
      <div class="text-lg font-extrabold">${escapeHtml(plan?.name || '')} is active</div>
      <p class="text-[12px] text-slate-400">${until ? `Good until ${until}. ` : ''}Unlimited texting and ${plan?.imagesPerDay ?? ''} photo${plan?.imagesPerDay === 1 ? '' : 's'} a day — just ask.</p>
      <button onclick="closeModal('plansModal')" class="mt-2 w-full py-3 rounded-2xl bg-white text-black text-sm font-extrabold">Start chatting</button>
    </div></div>`;
  }

  function render() {
    renderSteps();
    const views = { plans: viewPlans, credits: viewCredits, tip: viewTip, pay: viewPay, manual: viewManual, quote: viewQuote, working: viewWorking, done: viewDone };
    const tipping = state.view === 'tip' || isTipSel();
    $('plansTitle').textContent = tipping ? `Tip ${state.tip?.name || ''}` : 'Upgrade';
    $('plansSub').textContent = tipping ? 'Say thanks — bigger tips unlock warmer chats.' : 'Unlimited texting, voice notes and photos on request.';
    $('planBody').innerHTML = views[state.view]();
    if (state.view === 'quote') startTimer();
    else clearInterval(state.timer);
  }

  function go(view) {
    state.view = view;
    render();
  }

  function startTimer() {
    clearInterval(state.timer);
    const q = state.quote.quote;
    const total = q.exp - q.iat;
    const tick = () => {
      const left = Math.max(0, q.exp - Date.now());
      const t = $('quoteTimer');
      const ring = $('quoteRing');
      if (!t || !ring) return clearInterval(state.timer);
      t.textContent = left > 0 ? `Price held for ${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}` : 'Price expired — go back for a fresh quote';
      ring.setAttribute('stroke-dashoffset', String(94.25 * (1 - left / total)));
    };
    tick();
    state.timer = setInterval(tick, 1000);
  }

  // ---------------------------------------------------------------- actions

  async function openPlansModal(view = 'plans', note = null) {
    state.note = note;
    state.tip = null;
    if (state.sel.plan === 'tip') state.sel.plan = null;
    $('plansModal').classList.remove('hidden');
    go(view === 'credits' ? 'credits' : 'plans');
    await loadInfo();
    if (state.view === 'plans' || state.view === 'credits') render();
  }

  /** Tip a companion: pick an amount, then pay from a wallet (approve in the wallet). */
  async function openTip({ handle, name, onPaid }) {
    state.note = null;
    state.tip = { handle, name, usd: TIP_PRESETS[0], onPaid };
    state.sel = { plan: null, chain: state.sel.chain, asset: null };
    $('plansModal').classList.remove('hidden');
    go('tip');
    await loadInfo();
  }

  function setTipAmount(v, fromInput = false) {
    const usd = Math.round(Number(v) * 100) / 100;
    if (!state.tip || !Number.isFinite(usd)) return;
    state.tip.usd = usd;
    if (fromInput) {
      const tier = tipTier(usd);
      const note = $('tipNote');
      if (note) note.textContent = tier ? `Unlocks ${TIP_TIERS.find((x) => x.tier === tier).label} chats with ${state.tip.name}.` : `A little thank-you for ${state.tip.name}.`;
      const btn = document.querySelector('[onclick="continueTip()"]');
      if (btn) btn.textContent = `Tip ${money(usd >= 0 ? usd : 0)}`;
      return;
    }
    render();
  }

  function continueTip() {
    const usd = state.tip?.usd;
    if (!(usd >= TIP_MIN_USD && usd <= TIP_MAX_USD)) return showToast(`Tips are $${TIP_MIN_USD}–$${TIP_MAX_USD}`);
    if (!state.enabled) return showToast('Tips aren\'t set up on this deployment yet');
    state.sel.plan = 'tip';
    if (!chainsAvailable().length) {
      state.sel.plan = null;
      return showToast('No wallet payment options are available for tips right now');
    }
    choosePlan('tip');
  }

  async function loadInfo() {
    try {
      const info = await api.billing({ action: 'plans' });
      // Server data is only allowed to change prices and limits (as numbers); names, ids and
      // everything else that ends up in the page comes from the app itself.
      const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
      state.plans = Object.fromEntries(Object.entries(PLANS).map(([id, p]) => [id, { ...p, usd: num(info.plans?.[id]?.usd, p.usd), imagesPerDay: num(info.plans?.[id]?.imagesPerDay, p.imagesPerDay) }]));
      state.packs = Object.fromEntries(Object.entries(CREDIT_PACKS).map(([id, p]) => [id, { ...p, usd: num(info.packs?.[id]?.usd, p.usd), credits: Math.floor(num(info.packs?.[id]?.credits, p.credits)) }]));
      const r = info.rates || {};
      state.rates = { ...state.rates, callPerMinute: num(r.callPerMinute, CALL_CREDITS_PER_MIN) || CALL_CREDITS_PER_MIN, photo: num(r.photo, PHOTO_CREDITS), creditDays: num(r.creditDays, CREDIT_DAYS), deploy: Math.floor(num(r.deploy, DEPLOY_CREDITS)) || DEPLOY_CREDITS };
      state.assets = (Array.isArray(info.assets) ? info.assets : []).filter((a) => findAsset(a?.chain, a?.asset)).map((a) => ({ ...findAsset(a.chain, a.asset), stable: Boolean(findAsset(a.chain, a.asset).stable) }));
      state.enabled = Boolean(info.enabled);
      await ensureAccount();
      if (state.enabled) await refreshStatus();
    } catch (err) {
      state.enabled = false;
      if (err instanceof ApiError && err.status !== 503) showToast(err.message);
    }
  }

  function choosePlan(id) {
    if (!state.assets.length) return showToast('No payment methods are configured yet');
    const chains = chainsAvailable();
    const c = chains.includes(state.sel.chain) ? state.sel.chain : chains[0];
    state.sel = { plan: id, chain: c, asset: null };
    state.sel.asset = pickAsset(c);
    go('pay');
  }

  function pickAsset(c, prefer) {
    const list = assetsFor(c);
    return (list.find((a) => a.asset === prefer) || list.find((a) => a.stable) || list[0]).asset;
  }

  function choosePayChain(c) {
    state.sel.chain = c;
    state.sel.asset = pickAsset(c, state.sel.asset);
    render();
  }
  function choosePayAsset(a) {
    state.sel.asset = a;
    render();
  }

  async function getQuote(payer) {
    await ensureAccount();
    const tip = isTipSel() ? { handle: state.tip.handle, usd: state.tip.usd } : {};
    const res = await api.billing({ action: 'quote', plan: state.sel.plan, chain: state.sel.chain, asset: state.sel.asset, payer, ...tip }, sessionToken());
    const p = product(state.sel.plan);
    // Never trust the server's payment details blindly: check them against the app's own data.
    const quote = checkQuote(res.quote, { chain: state.sel.chain, asset: state.sel.asset, usd: p?.usd, pinned: !import.meta.env.DEV });
    const want = isTipSel() ? `tip:${state.tip.handle}` : state.sel.plan;
    if (quote.plan !== want || (isTipSel() && Math.abs(Number(quote.usd) - state.tip.usd) > 0.001)) throw new Error('Payment details didn\'t check out. Nothing was sent — please try again.');
    if (!sameAddress(quote.chain, quote.payer, payer)) throw new Error('Payment details didn\'t check out. Nothing was sent — please try again.');
    state.quote = { token: res.token, quote };
    return quote;
  }

  function working(title, text, extra = {}) {
    state.working = { title, text, ...extra };
    go('working');
  }

  /** Wallet-first: connect, quote for that address, send, then verify automatically. */
  async function payWithWallet() {
    const c = state.sel.chain;
    try {
      working('Connect your wallet', 'Approve the connection in your wallet.');
      const { address, walletName } = await payers.connect(c);
      working('Preparing', 'Locking in the price…');
      const q = await getQuote(address);
      working('Confirm in your wallet', `Send ${q.display} ${q.asset} with ${walletName}.`);
      const hash = await payers.pay(c, q);
      state.working.hash = hash;
      await claim(hash, { retries: 18 });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : /reject|denied|cancel|closed/i.test(err?.message || '') ? 'Payment cancelled in your wallet.' : err?.message || 'Payment failed';
      working('Payment not completed', msg, { error: true, hash: state.working.hash });
    }
  }

  async function claim(txHash, { retries = 0 } = {}) {
    working('Confirming on-chain', 'Waiting for the network to confirm your payment. This usually takes under a minute.', { hash: txHash });
    for (let i = 0; ; i++) {
      try {
        const res = await api.billing({ action: 'claim', token: state.quote.token, txHash }, sessionToken());
        state.status = cleanStatus(res.status);
        updateBadge();
        if (isTipSel()) {
          const t = state.tip;
          go('done');
          Promise.resolve(t.onPaid?.({ usd: t.usd, tier: tipTier(t.usd), txHash, chain: state.sel.chain, asset: state.sel.asset })).catch(() => {});
          return;
        }
        showToast(res.credits ? `${res.credits} credits added` : `${state.plans[res.plan]?.name || 'Subscription'} active${res.bonusCredits ? ` · +${res.bonusCredits} credits` : ''}`);
        return go('done');
      } catch (err) {
        const pending = err instanceof ApiError && /not confirmed|not found yet|look up/.test(err.message);
        if (!pending || i >= retries) throw err;
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
  }

  async function retryClaim() {
    try {
      await claim(state.working.hash, { retries: 6 });
    } catch (err) {
      working('Not confirmed yet', err.message || 'Try again in a minute.', { error: true, hash: state.working.hash });
    }
  }

  function payManually() {
    go('manual');
  }

  async function requestQuote() {
    const payer = $('payFrom').value.trim();
    if (!ADDRESS_RE[state.sel.chain].test(payer)) return showToast(`Enter your ${CHAINS[state.sel.chain].name} address`);
    const btn = $('quoteBtn');
    btn.disabled = true;
    try {
      await getQuote(payer);
      go('quote');
    } catch (err) {
      showToast(err.message || 'Could not get a quote');
      btn.disabled = false;
    }
  }

  function payMsg(text, ok = false) {
    const el = $('payMsg');
    el.className = `text-[11px] rounded-xl p-2.5 break-words ${ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300'}`;
    el.textContent = text;
  }

  async function claimPayment() {
    const txHash = $('payTx').value.trim();
    if (!txHash) return showToast('Paste the transaction ID first');
    const btn = $('claimBtn');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    try {
      state.working = { hash: txHash };
      await claim(txHash, { retries: 3 });
    } catch (err) {
      go('quote');
      $('payTx').value = txHash;
      payMsg(err.message || 'Verification failed');
    }
  }

  function copyText(which) {
    const q = state.quote.quote;
    navigator.clipboard?.writeText(which === 'amount' ? q.display : q.payTo);
    showToast(which === 'amount' ? 'Amount copied' : 'Address copied');
  }

  /** Buy the 3-for-$1 super-like pack: straight to coin selection. */
  async function buySuperLikes(note) {
    await openPlansModal('credits', note);
    if (!state.enabled) return;
    choosePlan('superlikes_3');
  }

  return {
    state,
    ensureAccount,
    refreshStatus,
    openPlansModal,
    openTip,
    buySuperLikes,
    globals: {
      setTipAmount,
      continueTip,
      openPlansModal: (view) => openPlansModal(typeof view === 'string' ? view : 'plans'),
      choosePlan,
      choosePayChain,
      choosePayAsset,
      payWithWallet,
      payManually,
      requestQuote,
      claimPayment,
      retryClaim,
      planBack: (v) => go(v),
      copyText,
      copyAccountKey,
      restoreAccountKey,
    },
  };
}
