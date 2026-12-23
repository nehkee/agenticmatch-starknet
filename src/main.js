import './style.css';
import { HOUSE_AGENTS, RETIRED_AGENTS } from './data/agents.js';
import { HANDLE_RE, TIERS, normalizeHandle } from './lib/networks.js';
import { api, ApiError } from './lib/api.js';
import * as chain from './lib/chain.js';
import { createBilling } from './billing.js';
import * as voice from './voice.js';
import { createCalls } from './call.js';
import { DEPLOY_CREDITS, DISTRESS_RE, FREE_SWIPES_PER_DAY, MAX_COMPANIONS, TIP_TIERS } from './lib/plans.js';
import { PERSONA_LIMITS, STUDIO_VOICES, STYLE_CHOICES, TRAITS, cleanPersona } from './lib/persona.js';
import { DECLINE_COOLDOWN_MS, commonGround, decideLike } from './lib/matching.js';
import * as K from './keys.js';
import { accountIdFromSession, createSync } from './sync.js';
import { createNudges, pushSupported } from './nudges.js';
import { buildSignInTypedData } from './lib/siws.js';
import { createReplyQueue } from './lib/replyQueue.js';
import { SPACES, SPACE_IDS, categoriesFor, cleanRef, mixDeck, newest, profileLink, searchAgents, spaceOf, trending } from './data/spaces.js';

// ==================== SAFE STORAGE ====================
// Falls back to memory when localStorage is unavailable, and reports quota failures
// instead of silently losing data.
const storage = (() => {
  let ls = null;
  try {
    ls = window.localStorage;
    ls.setItem('__probe', '1');
    ls.removeItem('__probe');
  } catch {
    ls = null;
  }
  const mem = {};
  return {
    persistent: Boolean(ls),
    get: (k) => (ls ? ls.getItem(k) : mem[k] ?? null),
    set(k, v) {
      if (!ls) {
        mem[k] = v;
        return true;
      }
      try {
        ls.setItem(k, v);
        return true;
      } catch {
        return false;
      }
    },
  };
})();

const STORAGE_KEY = 'agenticmatch_v8';
const AGE_KEY = 'agenticmatch_age_ok';
// Guest sessions stay on this device for 30 days after the last visit (they used to wipe after 24h,
// which made matches vanish overnight). Signing in carries the guest's matches over.
const GUEST_TTL = 30 * 24 * 60 * 60 * 1000;

const FALLBACK_SVG = (name) => {
  const ch = (name || 'C').slice(0, 2).toUpperCase();
  return (
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#881337"/></linearGradient></defs><rect width="400" height="500" fill="url(#g)"/><text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-family="sans-serif" font-size="96" font-weight="800">${ch.replace(/[<&>]/g, '')}</text></svg>`,
    )
  );
};

const $ = (id) => document.getElementById(id);
const shortAddr = (a) => (a ? String(a).slice(0, 6) + '...' + String(a).slice(-4) : '');
const randId = () => Math.random().toString(36).slice(2, 8);
const normAddr = (a) => '0x' + BigInt(a).toString(16);

function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => t.classList.add('hidden'), 3200);
}
function closeModal(id) {
  $(id).classList.add('hidden');
}
function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
/** <img> with a safe src and a generated fallback if it fails to load. */
function imgTag(src, name, cls, extra = '') {
  return `<img src="${escapeHtml(src)}" data-fallback="${escapeHtml(name)}" alt="" class="${cls}" ${extra} />`;
}
document.addEventListener(
  'error',
  (e) => {
    const img = e.target;
    if (img?.tagName === 'IMG' && img.dataset.fallback !== undefined && !img.dataset.failed) {
      // A portrait that can't load falls back to the companion's illustrated avatar first.
      const src = img.getAttribute('src') || '';
      if (/^\/avatars\/[\w-]+\.webp$/.test(src) && !img.dataset.triedSvg) {
        img.dataset.triedSvg = '1';
        img.src = src.replace(/\.webp$/, '.svg');
        return;
      }
      img.dataset.failed = '1';
      img.src = FALLBACK_SVG(img.dataset.fallback);
    }
  },
  true,
);

/** Downscales an image (data URL or URL) to a compact JPEG so it fits in local storage. */
async function compressImage(src, max = 640, quality = 0.82) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

const billing = createBilling({ $, showToast, closeModal: (id) => closeModal(id), storage, sessionToken: () => sessionToken(), escapeHtml, evmAddress: () => (getVault()?.kind === 'evm' ? getVault().address : null) });

const REACTION_SET = ['❤️', '😂', '😮', '😢', '🔥', '👍'];

// ==================== STATE ====================
let appData = {
  activeVaultId: null,
  vaults: {},
};

const ui = {
  tab: 'pool',
  space: 'companions', // Growth Pilot, phase 2: companions | legends | people
  browseTab: 'trending',
  genderFilter: 'all',
  deckOrder: mixDeck(HOUSE_AGENTS).map((a) => a.id), // a new random order on every visit, women and men taking turns
  cardIdx: 0,
  cardSlide: 0,
  historyStack: [],
  activeChatId: null,
  replyQuote: null,
  studioType: 'pool',
  storyAgentId: null,
  storyTimer: null,
  storyPaused: false,
  storyPct: 0,
  keys: null, // { master, names, aes, fp } for the active account (see src/keys.js)
  e2eeKeyObj: null,
  e2eeFingerprint: '',
  decryptedCache: {},
  replyBusy: {},
  replyAgain: {},
  health: null,
  renderMatchesToken: 0,
};

function makeVault(id, { label, kind, address = null, networkKey = null }) {
  return {
    id,
    label,
    kind, // 'wallet' | 'guest'
    address,
    networkKey,
    expiresAt: kind === 'guest' ? Date.now() + GUEST_TTL : null,
    human: null, // { name, vibe } — name mirrors the on-chain identity
    deployedAgents: [],
    matches: [],
    tiers: {},
    eqPosture: {},
    bonds: {},
    memories: {},
    moments: {},
    activities: {},
    encryptedChats: {},
    e2eeKeyRaw: null,
    session: null, // { token, exp }
    txs: [],
  };
}

/**
 * A brand-new account made while a guest session is active keeps the guest's matches, likes and
 * profile choices, so signing in never loses them. Chat history stays in the guest session
 * (it's encrypted with that session's own key), which remains on this device.
 */
function carryGuest(vault) {
  const g = getVault();
  if (g?.kind !== 'guest') return vault;
  vault.matches = [...g.matches];
  vault.activities = { ...g.activities };
  for (const k of ['likedYou', 'pending', 'declined', 'missStreak']) if (g[k] !== undefined) vault[k] = structuredClone(g[k]);
  return vault;
}

function loadAppData() {
  const raw = storage.get(STORAGE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const { arena, ...rest } = parsed; // the Arena was removed; drop its old data
      appData = { ...appData, ...rest };
    } catch {
      /* corrupted — start fresh */
    }
  }
  // Drop expired guest vaults.
  for (const v of Object.values(appData.vaults)) {
    if (v.kind === 'guest' && v.expiresAt <= Date.now()) delete appData.vaults[v.id];
  }
  if (!appData.vaults[appData.activeVaultId]) appData.activeVaultId = null;
}

function saveAppData(opts = {}) {
  if (!storage.set(STORAGE_KEY, JSON.stringify(appData))) {
    showToast('Device storage is full — wipe old chats or moments to keep saving');
    return false;
  }
  // Local changes go to the user's other devices (encrypted) a few seconds later.
  if (!opts.fromSync) sync?.schedule();
  return true;
}

const getVault = () => appData.vaults[appData.activeVaultId] || null;
const isWalletVault = (v) => v && v.kind === 'wallet';
/** Signed-in accounts that aren't a Starknet wallet (EVM wallet or Google). */
const isAccountVault = (v) => v && (v.kind === 'evm' || v.kind === 'google');
const accountLabel = (v) => (v.kind === 'google' ? v.email || v.label : shortAddr(v.address));

function getAllVisibleAgents() {
  const v = getVault();
  return [...(v ? v.deployedAgents : []), ...HOUSE_AGENTS];
}

function getPoolAgents() {
  const all = getAllVisibleAgents().filter((a) => !a.isPrivate);
  const byId = Object.fromEntries(all.map((a) => [a.id, a]));
  const ordered = [];
  ui.deckOrder.forEach((id) => byId[id] && ordered.push(byId[id]));
  all.forEach((a) => !ordered.includes(a) && ordered.unshift(a));
  const inSpace = ordered.filter((a) => spaceOf(a) === ui.space);
  return ui.genderFilter === 'all' ? inSpace : inSpace.filter((a) => a.gender === ui.genderFilter);
}

// Retired companions never show in discovery, but chats people already have with them keep working.
const findAgent = (id) => getAllVisibleAgents().find((a) => a.id === id) || RETIRED_AGENTS.find((a) => a.id === id) || null;

/** What the API needs to know about an agent (house agents are resolved server-side). */
function personaFor(a) {
  if (a.house) return { handle: a.handle };
  const { handle, name, age, gender, bio, activity, stats, persona } = a;
  return { handle, name, age, gender, bio, activity, stats, ...(persona ? { persona } : {}) };
}

// ==================== ON-DEVICE ENCRYPTION (AES-256-GCM) ====================
function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function b64ToBuf(b64) {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

/**
 * Loads the active account's chat key (src/keys.js). Keys from older versions, which were kept
 * in localStorage next to the chats, are moved into IndexedDB as non-extractable keys.
 */
async function ensureE2eeKey() {
  const v = getVault();
  ui.keys = null;
  ui.e2eeKeyObj = null;
  ui.e2eeFingerprint = '';
  if (!v) return;
  if (!window.crypto?.subtle) {
    ui.e2eeFingerprint = 'Unavailable (insecure context)';
    return;
  }
  let set;
  try {
    set = await K.loadKeys(v.id, v.e2eeKeyRaw || null);
    if (v.e2eeKeyRaw) {
      delete v.e2eeKeyRaw;
      saveAppData({ fromSync: true });
    }
  } catch {
    // No IndexedDB (some private-browsing modes): keep a key with this session's data instead.
    v.e2eeKeyRaw ||= K.b64(K.newRawKey());
    set = await K.setKeysTemp(K.unb64(v.e2eeKeyRaw));
    saveAppData({ fromSync: true });
  }
  ui.keys = set;
  ui.e2eeKeyObj = set.aes;
  ui.e2eeFingerprint = set.fp;
}

async function encryptWith(key, obj) {
  const json = JSON.stringify(obj);
  if (!key) return { id: obj.id, iv: 'plain', ct: btoa(unescape(encodeURIComponent(json))) };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(json));
  return { id: obj.id, iv: bufToB64(iv), ct: bufToB64(ct) };
}
const encryptPayload = (obj) => encryptWith(ui.e2eeKeyObj, obj);

async function decryptPayload(rec) {
  try {
    if (rec.iv === 'plain') {
      // Unencrypted records only exist where encryption was unavailable; once there's a key,
      // anything unencrypted is refused rather than shown.
      return ui.e2eeKeyObj ? null : JSON.parse(decodeURIComponent(escape(atob(rec.ct))));
    }
    if (!ui.e2eeKeyObj) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(rec.iv) }, ui.e2eeKeyObj, b64ToBuf(rec.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

async function getDecryptedMessages(agentId) {
  const v = getVault();
  if (!v) return [];
  if (ui.decryptedCache[agentId]) return ui.decryptedCache[agentId];
  const out = [];
  for (const rec of v.encryptedChats[agentId] || []) {
    const msg = await decryptPayload(rec);
    if (msg) out.push(msg);
  }
  ui.decryptedCache[agentId] = out;
  return out;
}

async function appendMessage(agentId, msg) {
  const v = getVault();
  if (!v) return;
  msg.id = msg.id || `m_${Date.now()}_${randId()}`;
  msg.ts = msg.ts || Date.now();
  const list = await getDecryptedMessages(agentId);
  list.push(msg);
  (v.encryptedChats[agentId] ||= []).push(await encryptPayload(msg));
  saveAppData();
}

async function updateStoredMessage(agentId, msgId, updater) {
  const v = getVault();
  if (!v) return;
  const list = await getDecryptedMessages(agentId);
  const idx = list.findIndex((m) => m.id === msgId);
  if (idx === -1) return;
  updater(list[idx]);
  list[idx].u = Date.now(); // the newest edit wins when devices sync
  const encIdx = v.encryptedChats[agentId].findIndex((r) => r.id === msgId);
  if (encIdx !== -1) v.encryptedChats[agentId][encIdx] = await encryptPayload(list[idx]);
  saveAppData();
}

/** Replaces a whole chat (used when merging synced messages). */
async function replaceMessages(agentId, list) {
  const v = getVault();
  if (!v) return;
  const enc = [];
  for (const m of list) enc.push(await encryptPayload(m));
  v.encryptedChats[agentId] = enc;
  ui.decryptedCache[agentId] = list;
}

/** Remembers a deletion so it also happens on the user's other devices. */
function tombstone(v, kind, agentId, id) {
  const del = (v.syncDel ||= { mem: {}, msg: {} });
  const list = ((del[kind] ||= {})[agentId] ||= []);
  if (!list.includes(id)) list.push(id);
  if (list.length > 300) list.splice(0, list.length - 300);
}

/**
 * Re-encrypts everything stored on this device under a new key (rotation, or adopting the
 * account key from another device). The new key is only saved once the data is re-encrypted.
 */
async function switchKey(rawBytes) {
  const v = getVault();
  if (!v) return;
  const all = {};
  for (const aid of Object.keys(v.encryptedChats)) all[aid] = await getDecryptedMessages(aid);
  const next = await K.setKeysTemp(rawBytes);
  const chats = {};
  for (const [aid, msgs] of Object.entries(all)) {
    chats[aid] = [];
    for (const m of msgs) chats[aid].push(await encryptWith(next.aes, m));
  }
  await voice.reencryptAll(`${v.id}:`, ui.e2eeKeyObj, next.aes).catch(() => {});
  const set = await K.setKeys(v.id, rawBytes).catch(() => next);
  v.encryptedChats = chats;
  delete v.e2eeKeyRaw;
  ui.keys = set;
  ui.e2eeKeyObj = set.aes;
  ui.e2eeFingerprint = set.fp;
  ui.decryptedCache = {};
  saveAppData({ fromSync: true });
}

async function rotateE2eeKey() {
  const v = getVault();
  if (!v) return;
  if (sync.enabled()) return showToast('Your key is shared by your synced devices. Turn sync off first to make a new one.');
  if (!confirm('Make a new encryption key and re-encrypt your chats on this device?')) return;
  const raw = K.newRawKey();
  await switchKey(raw);
  raw.fill(0);
  openE2eeModal();
  showToast('New key made and chats re-encrypted');
}

async function burnSession({ silent = false } = {}) {
  const v = getVault();
  if (!v) return;
  const synced = sync.enabled();
  if (!silent && !confirm(`Delete all chats, memories and photos on this device${synced ? ' and the encrypted copies synced to your account' : ''}? This can't be undone.`)) return;
  if (synced) {
    try {
      await sync.disable({ wipeServer: true });
    } catch {
      return showToast('Couldn\'t delete the synced copy — check your connection and try again');
    }
  }
  voice.clearClips(`${v.id}:`).catch(() => {});
  await K.deleteKeys(v.id);
  if (v.kind === 'guest') {
    delete appData.vaults[v.id];
    appData.activeVaultId = null;
  } else {
    Object.assign(v, { encryptedChats: {}, memories: {}, moments: {}, bonds: {}, eqPosture: {}, syncDel: { mem: {}, msg: {} } });
    delete v.e2eeKeyRaw;
  }
  ui.decryptedCache = {};
  saveAppData({ fromSync: true });
  closeModal('e2eeModal');
  closeChatRoom();
  await ensureE2eeKey();
  updateHeaderUI();
  renderMatches();
  if (!silent) showToast('Chats, memories and keys deleted');
}

// ==================== SYNC & "TEXT ME FIRST" ====================
const sync = createSync({
  getVault,
  sessionToken: () => sessionToken(),
  getKeys: () => ui.keys,
  getMessages: (id) => getDecryptedMessages(id),
  replaceMessages,
  saveAppData: (o) => saveAppData(o),
  onMerged: () => {
    renderMatches();
    renderDeployedAgents();
    updateHeaderUI();
    if (ui.activeChatId) renderChatMessages(false);
  },
  showToast,
});

// Companions wait a few seconds after your last message, so you can send several in a row.
const replyQueue = createReplyQueue({ onFire: (id) => triggerCompanionReply(id, '', { queued: true }) });

const nudges = createNudges({
  getVault,
  getKeys: () => ui.keys,
  sessionToken: () => sessionToken(),
  // Adds a companion's follow-up to their chat (once).
  deliver: async (agentId, msg) => {
    const v = getVault();
    if (!v || !findAgent(agentId)) return false;
    const list = await getDecryptedMessages(agentId);
    if (list.some((m) => m.id === msg.id)) return false;
    if (!v.matches.includes(agentId) && !v.deployedAgents.some((a) => a.id === agentId)) v.matches.unshift(agentId);
    await appendMessage(agentId, msg);
    return true;
  },
  showToast,
});

function onNewNudges() {
  renderMatches();
  if (ui.activeChatId) renderChatMessages(false);
}

const hexToBytes = (h) => Uint8Array.from(String(h).replace(/^0x/, '').match(/.{2}/g) || [], (b) => parseInt(b, 16));

/** Signs the "unlock my chats" message with the signed-in EVM wallet. */
async function walletUnlockSignature(v, accountId) {
  const eth = window.ethereum;
  if (!eth || v.kind !== 'evm') throw new Error('No wallet');
  const [addr] = await eth.request({ method: 'eth_requestAccounts' });
  if (!addr || addr.toLowerCase() !== String(v.address).toLowerCase()) throw new Error('Switch your wallet to the account you signed in with');
  const msg = K.walletUnlockMessage(accountId);
  const hex = '0x' + Array.from(new TextEncoder().encode(msg), (b) => b.toString(16).padStart(2, '0')).join('');
  return hexToBytes(await eth.request({ method: 'personal_sign', params: [hex, addr] }));
}

const syncUi = { code: null };

async function renderSyncSection() {
  const body = $('syncBody');
  const state = $('syncState');
  const v = getVault();
  const btn = (fn, label, cls = 'bg-white/10') => `<button onclick="${fn}" class="w-full py-2 rounded-xl ${cls} text-[11px] font-bold">${label}</button>`;
  if (!v || !sessionToken() || v.kind === 'guest') {
    state.textContent = 'Off';
    body.innerHTML = `<p class="text-slate-400">Sign in with Google or a wallet to keep your chats on all your devices.</p>${btn("closeModal('e2eeModal'); openWalletModal()", 'Sign in')}`;
    return;
  }
  if (syncUi.code) {
    state.textContent = 'On';
    body.innerHTML = `<p class="text-amber-200">Save this recovery code somewhere safe, like a password manager. You'll need it to open your chats on a new device. Nobody can show it again or reset it — not even us.</p>
      <div class="font-mono text-[13px] text-center tracking-wider bg-black/50 rounded-xl p-3 select-all break-all text-white">${escapeHtml(syncUi.code)}</div>
      <div class="grid grid-cols-2 gap-1.5">${btn('copyRecoveryCode()', 'Copy')}${btn('syncCodeSaved()', 'I saved it', 'bg-emerald-500/80 text-white')}</div>`;
    return;
  }
  if (v.sync?.enabled) {
    state.textContent = 'On';
    body.innerHTML = `<p class="text-slate-400">Chats, memories and companions sync, encrypted, to your devices signed in to this account.</p>
      <div class="grid grid-cols-2 gap-1.5">${btn('syncNowUI()', 'Sync now')}${btn('syncTurnOff()', 'Turn off')}</div>`;
    return;
  }
  state.textContent = 'Off';
  body.innerHTML = '<p class="text-slate-500">Checking…</p>';
  let remote;
  try {
    remote = await sync.remoteKeys();
  } catch (err) {
    body.innerHTML = `<p class="text-slate-400">${escapeHtml(err instanceof ApiError ? err.message : 'Sync is unavailable right now.')}</p>`;
    return;
  }
  if (remote.recovery) {
    body.innerHTML = `<p class="text-slate-400">Sync is on for this account on another device. Enter your recovery code to open your chats here; chats already on this device are kept and merged.</p>
      <input id="syncCode" type="text" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" class="w-full font-mono text-[11px] bg-white/5 border border-white/10 rounded-xl px-3 py-2 uppercase" />
      ${btn('syncUnlock()', 'Unlock', 'bg-emerald-500/80 text-white')}
      ${remote.wallet && v.kind === 'evm' && window.ethereum ? btn('syncUnlockWallet()', 'Unlock with my wallet') : ''}`;
  } else {
    body.innerHTML = `<p class="text-slate-400">Keep chats, memories and companions on all your devices. They're encrypted on this device before upload; you'll get a recovery code to save.</p>${btn('syncTurnOn()', 'Turn on sync', 'bg-emerald-500/80 text-white')}`;
  }
}

async function syncTurnOn() {
  const v = getVault();
  const accountId = accountIdFromSession(sessionToken());
  if (!v || !accountId || !ui.keys) return showToast('Sign in again to turn on sync');
  let walletSignature = null;
  if (v.kind === 'evm' && window.ethereum && confirm('Also let your wallet unlock your chats on new devices? You\'ll sign two free messages — no transaction, no funds move.')) {
    try {
      // Only usable if the wallet signs the same way every time.
      const [a, b] = [await walletUnlockSignature(v, accountId), await walletUnlockSignature(v, accountId)];
      if (a.length && a.length === b.length && a.every((x, i) => x === b[i])) walletSignature = a;
      else showToast('This wallet can\'t be used to unlock — you\'ll use the recovery code instead');
    } catch {
      /* the recovery code still works */
    }
  }
  try {
    syncUi.code = await sync.enableFirstDevice({ accountId, walletSignature });
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : err.message || 'Could not turn on sync');
  }
  renderSyncSection();
}

async function syncUnlock(walletSignature = null) {
  const accountId = accountIdFromSession(sessionToken());
  const code = walletSignature ? null : $('syncCode')?.value;
  if (!accountId) return showToast('Sign in again first');
  if (!walletSignature && !K.parseRecoveryCode(code)) return showToast('Check the code: 32 letters and numbers');
  try {
    const raw = await sync.recoverKey({ accountId, code, walletSignature });
    await switchKey(raw);
    raw.fill(0);
    sync.enableAfterRecovery();
    nudges.refreshDeviceKey().catch(() => {});
    showToast('Unlocked — syncing your chats');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : err.message || 'Could not unlock');
  }
  renderSyncSection();
  openE2eeModal();
}

async function syncUnlockWallet() {
  const v = getVault();
  try {
    await syncUnlock(await walletUnlockSignature(v, accountIdFromSession(sessionToken())));
  } catch (err) {
    showToast(err?.message || 'Signature cancelled');
  }
}

async function syncNowUI() {
  await sync.syncNow();
  showToast('Synced');
}

async function syncTurnOff() {
  const wipe = confirm('Also delete the encrypted copy stored for your account? Your devices keep their own chats either way.\n\nOK = delete it, Cancel = keep it');
  try {
    await sync.disable({ wipeServer: wipe });
    showToast(wipe ? 'Sync off and server copy deleted' : 'Sync off on this device');
  } catch {
    showToast('Couldn\'t reach the server — try again');
  }
  renderSyncSection();
}

function copyRecoveryCode() {
  if (!syncUi.code) return;
  navigator.clipboard?.writeText(syncUi.code);
  showToast('Recovery code copied — store it somewhere safe');
}

function syncCodeSaved() {
  syncUi.code = null;
  renderSyncSection();
}

async function renderPushSection() {
  const btn = $('pushToggle');
  const hint = $('pushHint');
  const v = getVault();
  const state = await nudges.pushState().catch(() => 'unsupported');
  const on = state === 'on' && v?.profile?.nudges !== false;
  btn.textContent = on ? 'On' : 'Turn on';
  btn.className = `shrink-0 px-3 py-1.5 rounded-full text-[10px] font-bold ${on ? 'bg-emerald-500/80 text-white' : 'bg-white/10'}`;
  const hints = {
    unsupported: /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'On iPhone, add this app to your Home Screen (Share → Add to Home Screen) to get notifications. Messages still arrive when you open the app.' : 'This browser can\'t show notifications. Messages still arrive when you open the app.',
    denied: 'Notifications are blocked for this site in your browser settings.',
  };
  hint.textContent = hints[state] || '';
  hint.classList.toggle('hidden', !hints[state]);
}

async function togglePush() {
  const v = getVault();
  if (!v) return showToast('Start a chat first');
  const state = await nudges.pushState().catch(() => 'unsupported');
  if (state === 'on' && v.profile?.nudges !== false) {
    await nudges.disablePush();
    (v.profile ||= {}).nudges = false;
    saveAppData();
    showToast('Companions won\'t text you first');
  } else {
    try {
      await nudges.enablePush();
      saveAppData();
      showToast('On — companions can text you first');
    } catch (err) {
      showToast(err.message || 'Could not turn on notifications');
    }
  }
  renderPushSection();
}

/** After a companion plans to text later: offer notifications once, in the chat. */
async function maybeOfferPush(a) {
  const v = getVault();
  if (!v || v.profile?.pushAsked || !pushSupported() || ui.activeChatId !== a.id) return;
  if ((await nudges.pushState().catch(() => 'unsupported')) !== 'off') return;
  $('pushPromptText').textContent = `Let ${firstName(a)} text you first? You'll get a notification.`;
  $('pushPrompt').classList.remove('hidden');
}

function pushPromptNo() {
  $('pushPrompt').classList.add('hidden');
  const v = getVault();
  if (v) (v.profile ||= {}).pushAsked = true;
  saveAppData();
}

async function pushPromptYes() {
  pushPromptNo();
  try {
    await nudges.enablePush();
    saveAppData();
    showToast('On — they can text you first');
  } catch (err) {
    showToast(err.message || 'Could not turn on notifications');
  }
}

/** Runs after any successful sign-in. */
function afterSignIn() {
  reportRefSignup();
  nudges.refreshDeviceKey().catch(() => {});
  nudges.processInbox().then((n) => n && onNewNudges());
  if (sync.enabled()) sync.start();
}

async function openE2eeModal() {
  $('e2eeFingerprint').textContent = ui.e2eeFingerprint || 'No key yet';
  $('rotateBtn').classList.toggle('hidden', sync.enabled());
  $('e2eeModal').classList.remove('hidden');
  renderSyncSection();
  renderPushSection();
}

// ==================== WALLET, SESSION & IDENTITY ====================
const currentNet = () => chain.wallet.network || null;

function updateHeaderUI() {
  const v = getVault();
  const dot = $('walletDot');
  const lbl = $('walletLabel');
  if (!v) {
    dot.className = 'w-2 h-2 rounded-full bg-amber-400';
    lbl.textContent = 'Sign in';
  } else if (isAccountVault(v)) {
    dot.className = `w-2 h-2 rounded-full ${sessionToken() ? 'bg-emerald-400' : 'bg-amber-400'}`;
    const text = accountLabel(v);
    lbl.textContent = text.length > 14 ? text.slice(0, 12) + '…' : text;
  } else if (v.kind === 'guest') {
    dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
    lbl.textContent = 'Guest';
  } else {
    dot.className = `w-2 h-2 rounded-full ${chain.wallet.address && sessionToken() ? 'bg-emerald-400' : chain.wallet.address ? 'bg-amber-400' : 'bg-rose-400'}`;
    lbl.textContent = shortAddr(v.address);
  }
  const n = v ? v.deployedAgents.length : 0;
  $('studioQuotaLabel').innerHTML = `${n}/${MAX_COMPANIONS} created · <span data-deploy-credits>${DEPLOY_CREDITS}</span> credits each (<span data-deploy-usd>about $3</span>)`;
  applyPrices();
}

/** Shows the current price of creating a companion wherever it's mentioned. */
function applyPrices() {
  const c = billing.state.rates.deploy || DEPLOY_CREDITS;
  document.querySelectorAll('[data-deploy-credits]').forEach((el) => {
    el.textContent = c;
  });
  // Credit packs work out at roughly a cent a credit.
  document.querySelectorAll('[data-deploy-usd]').forEach((el) => {
    el.textContent = `about $${Math.max(1, Math.round(c / 100))}`;
  });
}

async function refreshChainState() {
  updateHeaderUI();
}

async function onWalletChanged() {
  const w = chain.wallet;
  if (w.address) {
    const netKey = w.network ? w.network.key : 'unknown';
    const id = `${netKey}:${normAddr(w.address)}`;
    if (!appData.vaults[id]) {
      appData.vaults[id] = carryGuest(
        makeVault(id, {
          label: 'Wallet',
          kind: 'wallet',
          address: w.address,
          networkKey: netKey,
        }),
      );
    }
    await activateVault(id, { quiet: true });
  } else if (isWalletVault(getVault())) {
    appData.activeVaultId = null;
    saveAppData();
    await activateVault(null, { quiet: true });
  }
  refreshChainState();
}

async function activateVault(id, { quiet = false } = {}) {
  appData.activeVaultId = id;
  ui.decryptedCache = {};
  ui.activeChatId = null;
  saveAppData();
  await ensureE2eeKey();
  closeChatRoom();
  updateHeaderUI();
  renderCard();
  renderMatches();
  renderDeployedAgents();
  if (id && sessionToken() && sync.enabled()) sync.start();
  catchUp();
  if (!quiet && id) showToast(`Using ${appData.vaults[id].label}`);
}

function openWalletModal() {
  const v = getVault();
  const account = isAccountVault(v) && !chain.wallet.address;
  const connected = Boolean(chain.wallet.address) || account;
  $('walletConnectedBox').classList.toggle('hidden', !connected);
  $('connectButtons').classList.toggle('hidden', connected);
  $('guestBtn').classList.toggle('hidden', connected);
  $('walletHint').classList.toggle('hidden', connected);
  $('walletTitle').textContent = connected ? 'Account' : 'Sign in';
  if (!connected) renderGoogleButton();
  $('wcBalance').textContent = '';
  if (account) {
    $('wcAddress').textContent = accountLabel(v);
    $('wcNetwork').textContent = v.kind === 'google' ? 'Google account' : 'Wallet';
  } else if (connected) {
    $('wcAddress').textContent = shortAddr(chain.wallet.address);
    $('wcNetwork').textContent = currentNet() ? 'Wallet connected' : 'Switch your wallet to its main network to sign in';
  }
  if (connected) {
    const s = sessionToken();
    $('vqSession').textContent = !ui.health?.sessions ? 'Sign-in unavailable' : s ? 'Signed in' : account ? 'Session expired' : 'Not signed in';
    $('signInBtn').classList.toggle('hidden', !ui.health?.sessions || Boolean(s));
    renderPaymentHistory();
  }
  $('walletModal').classList.remove('hidden');
}

/** Tips and companions bought on this device (subscriptions are shown in the Upgrade sheet). */
function renderPaymentHistory() {
  const txs = (getVault()?.txs || []).filter((t) => t.kind);
  $('paymentHistory').innerHTML = txs.length
    ? txs
        .slice(0, 50)
        .map(
          (t) => `<div class="bg-black/40 rounded-xl px-2.5 py-2">
        <div class="flex justify-between gap-2"><span class="truncate font-semibold">${escapeHtml(t.summary)}</span><span class="shrink-0 font-mono text-amber-300">${escapeHtml(t.amount || '')}</span></div>
        <div class="text-[10px] text-slate-500">${escapeHtml(t.time || '')}</div>
      </div>`,
        )
        .join('')
    : '<div class="text-slate-500">No payments yet.</div>';
}

async function connectWalletUI() {
  try {
    const w = await chain.connectWallet();
    if (!w) return;
    closeModal('walletModal');
    if (!w.network) return showToast('Switch your wallet to its main network, then try again');
    showToast(`Connected ${shortAddr(w.address)}`);
    if (ui.health?.sessions && !sessionToken()) signInWithWallet({ quiet: true });
  } catch (err) {
    showToast(chain.friendlyRevert(err?.message || err));
  }
}

async function disconnectWalletUI() {
  if (isAccountVault(getVault()) && !chain.wallet.address) {
    appData.activeVaultId = null;
    saveAppData();
    await activateVault(null, { quiet: true });
    billing.refreshStatus().catch(() => {});
    closeModal('walletModal');
    return showToast('Signed out');
  }
  await chain.disconnectWallet();
  closeModal('walletModal');
  showToast('Wallet disconnected');
}

// ---- Sign in with Google (Google Identity Services)
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
let gisLoading = null;

function loadGoogleScript() {
  gisLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => {
      gisLoading = null;
      reject(new Error('Could not load Google sign-in'));
    };
    document.head.appendChild(s);
  });
  return gisLoading;
}

async function renderGoogleButton() {
  const wrap = $('googleBtnWrap');
  if (!GOOGLE_CLIENT_ID) return wrap.classList.add('hidden');
  try {
    await loadGoogleScript();
    google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: onGoogleCredential, ux_mode: 'popup', auto_select: false, use_fedcm_for_prompt: true });
    google.accounts.id.renderButton($('googleBtn'), { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', logo_alignment: 'left', width: Math.min(400, wrap.clientWidth || 320) });
  } catch {
    wrap.classList.add('hidden');
  }
}

async function onGoogleCredential(resp) {
  try {
    const res = await api.googleVerify(resp.credential);
    const id = `g:${res.sub}`;
    if (!appData.vaults[id]) appData.vaults[id] = carryGuest(makeVault(id, { label: res.email || 'Google account', kind: 'google' }));
    Object.assign(appData.vaults[id], { email: res.email, session: { token: res.session, exp: res.exp } });
    saveAppData();
    closeModal('walletModal');
    await activateVault(id, { quiet: true });
    billing.refreshStatus().catch(() => {});
    afterSignIn();
    showToast(`Signed in${res.name ? ' — welcome, ' + res.name : ''}`);
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : 'Google sign-in failed');
  }
}

/** Sign in with an Ethereum-style wallet (MetaMask, Rabby, Coinbase Wallet...). */
async function connectEvmWallet({ reuseVault = false } = {}) {
  const eth = window.ethereum;
  if (!eth) {
    return showToast('No EVM wallet found. On mobile, open this site in your wallet app\'s browser (MetaMask, Coinbase Wallet, Trust).');
  }
  if (!ui.health?.sessions) return showToast('Wallet sign-in is not configured on this deployment');
  try {
    const [address] = await eth.request({ method: 'eth_requestAccounts' });
    if (!address) return;
    const { token, message } = await api.evmChallenge(address);
    // Only ever sign a sign-in message for this very site.
    const lines = String(message).split('\n');
    if (lines[0] !== `${location.host} wants you to sign in with your Ethereum account:` || !lines.includes(`URI: https://${location.host}`) || lines[1]?.toLowerCase() !== address.toLowerCase()) {
      throw new Error('Unexpected sign-in message');
    }
    const hexMsg = '0x' + Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, '0')).join('');
    const signature = await eth.request({ method: 'personal_sign', params: [hexMsg, address] });
    const res = await api.evmVerify(token, signature, message);
    const id = `evm:${res.address}`;
    if (!appData.vaults[id]) appData.vaults[id] = carryGuest(makeVault(id, { label: 'EVM wallet', kind: 'evm', address: res.address }));
    appData.vaults[id].session = { token: res.session, exp: res.exp };
    saveAppData();
    closeModal('walletModal');
    if (!reuseVault || appData.activeVaultId !== id) await activateVault(id, { quiet: true });
    updateHeaderUI();
    billing.refreshStatus().catch(() => {});
    afterSignIn();
    showToast(`Signed in with ${shortAddr(res.address)}`);
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : /reject|denied|cancel/i.test(err?.message || '') ? 'Sign-in cancelled' : 'Could not sign in with that wallet');
  }
}

function activateGuestMode() {
  closeModal('walletModal');
  const existing = Object.values(appData.vaults).find((v) => v.kind === 'guest' && v.expiresAt > Date.now());
  if (existing) return activateVault(existing.id);
  const code = Math.floor(1000 + Math.random() * 9000);
  const id = `guest_${code}_${Date.now()}`;
  appData.vaults[id] = makeVault(id, { label: `Guest #${code}`, kind: 'guest' });
  saveAppData();
  activateVault(id, { quiet: true }).then(() => showToast(`Guest #${code} · saved on this device. Sign in to keep your matches everywhere`));
}

function sessionToken() {
  const v = getVault();
  return v?.session && v.session.exp > Date.now() + 60_000 ? v.session.token : null;
}

async function signInWithWallet({ quiet = false } = {}) {
  const v = getVault();
  if (v?.kind === 'evm' && !chain.wallet.address) return connectEvmWallet({ reuseVault: true });
  if (v?.kind === 'google' && !chain.wallet.address) {
    // Sign out of the expired session and show the Google button again.
    appData.activeVaultId = null;
    saveAppData();
    await activateVault(null, { quiet: true });
    return openWalletModal();
  }
  const net = currentNet();
  if (!isWalletVault(v) || !net) return null;
  if (!ui.health?.sessions) {
    if (!quiet) showToast('Wallet sign-in is not configured on this deployment');
    return null;
  }
  try {
    const { token, typedData: fromServer } = await api.challenge(chain.wallet.address, net.chainId);
    // Build what the wallet signs ourselves; only the nonce and time come from the server.
    const typedData = buildSignInTypedData({ chainId: net.chainId, nonce: fromServer?.message?.nonce, issuedAt: fromServer?.message?.issued_at, uri: location.origin });
    if (JSON.stringify(typedData) !== JSON.stringify(fromServer) || !/^0x[0-9a-f]{1,64}$/i.test(String(typedData.message.nonce))) {
      throw new Error('Unexpected sign-in request');
    }
    const signature = await chain.signTypedData(typedData);
    const res = await api.verify(token, signature, chain.wallet.address);
    v.session = { token: res.session, exp: res.exp };
    saveAppData();
    if (!$('walletModal').classList.contains('hidden')) openWalletModal();
    showToast('Signed in');
    billing.refreshStatus().catch(() => {});
    afterSignIn();
    return res.session;
  } catch (err) {
    if (!quiet) showToast(err instanceof ApiError ? err.message : chain.friendlyRevert(err?.message || err));
    return null;
  }
}

function checkGuestExpiry() {
  const v = getVault();
  if (v?.kind === 'guest') {
    if (Date.now() >= v.expiresAt) {
      burnSession();
      showToast('Guest session expired after 30 days away');
    } else {
      v.expiresAt = Date.now() + GUEST_TTL; // still here, so keep it for another 30 days
      saveAppData();
      updateHeaderUI();
    }
  }
}

// ==================== SPACES & BROWSE (Growth Pilot, phase 2) ====================
const SPACE_KEY = 'bm_space';
const FOLLOW_KEY = 'bm_following';
const REF_KEY = 'bm_ref';
const REF_SENT_KEY = 'bm_ref_sent';

function setSpace(space, { quiet = false } = {}) {
  if (!SPACE_IDS.includes(space)) space = 'companions';
  ui.space = space;
  storage.set(SPACE_KEY, space);
  document.querySelectorAll('.space-btn').forEach((b) => {
    const on = b.dataset.space === space;
    b.classList.toggle('bg-coral', on);
    b.classList.toggle('text-white', on);
    b.classList.toggle('text-slate-300', !on);
    b.setAttribute('aria-selected', String(on));
  });
  const people = space === 'people';
  $('peoplePanel')?.classList.toggle('hidden', !people);
  if ($('poolDeck')) $('poolDeck').style.display = people ? 'none' : '';
  ui.cardIdx = 0;
  ui.cardSlide = 0;
  if (!people) renderCard();
  if (!quiet && space === 'legends') showToast('Legends: figures from history. One Super Like unlocks a conversation.');
}

const following = () => {
  try {
    const list = JSON.parse(storage.get(FOLLOW_KEY) || '[]');
    return Array.isArray(list) ? list.filter((h) => typeof h === 'string') : [];
  } catch {
    return [];
  }
};
function toggleFollow(id, ev) {
  ev?.stopPropagation();
  const list = following();
  const on = list.includes(id);
  storage.set(FOLLOW_KEY, JSON.stringify(on ? list.filter((h) => h !== id) : [id, ...list].slice(0, 200)));
  const a = findAgent(id);
  showToast(on ? `Unfollowed ${firstName(a || { name: id })}` : `Following ${firstName(a || { name: id })} ☆`);
  renderBrowse();
}

async function shareAgent(id, ev) {
  ev?.stopPropagation();
  const a = findAgent(id);
  if (!a?.house) return showToast('Only Buddy & Me characters have a public link');
  const link = profileLink(location.origin, a.handle);
  try {
    if (navigator.share) await navigator.share({ title: `${a.name} on Buddy & Me`, url: link });
    else {
      await navigator.clipboard.writeText(link);
      showToast('Link copied: ' + link.replace(/^https?:\/\//, ''));
    }
  } catch {}
}

let trendingCache = { at: 0, counts: {} };
async function loadTrending() {
  if (Date.now() - trendingCache.at < 5 * 60_000) return trendingCache.counts;
  try {
    const r = await fetch('/api/discover?trending=1');
    const d = await r.json();
    trendingCache = { at: Date.now(), counts: d.counts || {} };
  } catch {
    trendingCache = { at: Date.now(), counts: {} };
  }
  return trendingCache.counts;
}

function openBrowse(tab) {
  if (tab) ui.browseTab = tab;
  $('browseModal').classList.remove('hidden');
  setBrowseTab(ui.browseTab);
}

function setBrowseTab(tab) {
  ui.browseTab = tab;
  document.querySelectorAll('.btab').forEach((b) => {
    const on = b.dataset.btab === tab;
    b.className = `btab px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap ${on ? 'bg-coral text-white' : 'bg-white/[0.06] text-slate-300'}`;
  });
  $('browseSearch').classList.toggle('hidden', tab !== 'search');
  if (tab === 'search') setTimeout(() => $('browseSearch').focus(), 50);
  renderBrowse();
}

function browseTile(a) {
  const followed = following().includes(a.id);
  const sub = a.legend ? a.era : `${a.age} · ${a.house ? 'AI companion' : 'Your companion'}`;
  return `<div role="button" tabindex="0" onclick="openFromBrowse('${a.id}')" class="relative rounded-2xl overflow-hidden bg-surface aspect-[3/4] cursor-pointer">
    ${imgTag(a.photo, a.name, 'w-full h-full object-cover')}
    <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent"></div>
    <div class="absolute top-1.5 right-1.5 flex gap-1">
      ${a.house ? `<button onclick="shareAgent('${a.id}', event)" aria-label="Share ${escapeHtml(a.name)}" class="w-7 h-7 rounded-full bg-black/50 backdrop-blur text-[12px]">🔗</button>` : ''}
      <button onclick="toggleFollow('${a.id}', event)" aria-label="${followed ? 'Unfollow' : 'Follow'} ${escapeHtml(a.name)}" class="w-7 h-7 rounded-full bg-black/50 backdrop-blur text-[13px] ${followed ? 'text-amber-300' : 'text-white'}">${followed ? '★' : '☆'}</button>
    </div>
    <div class="absolute bottom-0 inset-x-0 p-2 text-left">
      <div class="text-xs font-extrabold truncate">${escapeHtml(a.short || a.name)}</div>
      <div class="text-[10px] text-slate-300 truncate">${escapeHtml(sub)}</div>
    </div>
  </div>`;
}
const tileGrid = (list) => `<div class="grid grid-cols-3 gap-2">${list.map(browseTile).join('')}</div>`;
const browseEmpty = (t) => `<div class="py-12 text-center text-xs text-slate-400">${t}</div>`;

async function renderBrowse() {
  const body = $('browseBody');
  if (!body || $('browseModal').classList.contains('hidden')) return;
  const space = ui.space === 'people' ? 'companions' : ui.space;
  const meta = SPACES.find((x) => x.id === space);
  $('browseSpaceLabel').textContent = `· ${meta.icon} ${meta.label}`;
  const list = getAllVisibleAgents().filter((a) => !a.isPrivate && spaceOf(a) === space);
  const tab = ui.browseTab;
  if (tab === 'trending') {
    body.innerHTML = browseEmpty('Loading…');
    const counts = await loadTrending();
    if (ui.browseTab !== 'trending') return;
    const hot = Object.keys(counts).length > 0;
    body.innerHTML = `<p class="text-[11px] text-slate-400 mb-2">${hot ? 'Most-talked-to in the last 7 days.' : 'Just getting started: here are some favourites.'}</p>${tileGrid(trending(list, counts, 15))}`;
  } else if (tab === 'new') {
    body.innerHTML = `<p class="text-[11px] text-slate-400 mb-2">Newest arrivals first.</p>${tileGrid(newest(list, 15))}`;
  } else if (tab === 'categories') {
    const cats = categoriesFor(space, list);
    body.innerHTML = cats.length
      ? cats.map((c) => `<h4 class="text-xs font-extrabold mt-3 mb-1.5">${escapeHtml(c.label)} <span class="text-slate-500 font-semibold">${c.members.length}</span></h4>${tileGrid(c.members)}`).join('')
      : browseEmpty('No categories yet.');
  } else if (tab === 'following') {
    const ids = following();
    const mine = ids.map((id) => list.find((a) => a.id === id)).filter(Boolean);
    body.innerHTML = mine.length ? tileGrid(mine) : browseEmpty('Tap ☆ on anyone to follow them. They show up here.');
  } else {
    const q = $('browseSearch').value;
    const hits = searchAgents(list, q);
    body.innerHTML = !q.trim() ? browseEmpty('Search by name, city or interest, e.g. "Lagos", "chess", "Rome".') : hits.length ? tileGrid(hits) : browseEmpty('No one matches that yet.');
  }
}

/** Shows this character's card in the deck (switching space if needed). */
function jumpToAgent(id) {
  const a = findAgent(id);
  if (!a || a.retired || a.isPrivate) return false;
  if (spaceOf(a) !== ui.space) setSpace(spaceOf(a), { quiet: true });
  if (ui.genderFilter !== 'all') setGenderFilter('all');
  switchTab('pool');
  const idx = getPoolAgents().findIndex((x) => x.id === a.id);
  if (idx < 0) return false;
  ui.cardIdx = idx;
  ui.cardSlide = 0;
  renderCard({ enter: 'fade' });
  return true;
}

function openFromBrowse(id) {
  closeModal('browseModal');
  const a = findAgent(id);
  if (getVault()?.matches.includes(id)) {
    switchTab('chats');
    openChatRoom(id);
    return;
  }
  if (jumpToAgent(id) && a) showToast(a.legend ? `${firstName(a)}: Super Like ⭐ to start talking` : `Swipe right on ${firstName(a)} to say hi`);
}

/** Reports the referral code this person arrived with, once, after they sign in. */
function reportRefSignup() {
  const ref = cleanRef(storage.get(REF_KEY));
  const token = sessionToken();
  if (!ref || !token || storage.get(REF_SENT_KEY) === '1' || getVault()?.kind === 'guest') return;
  api
    .discover({ ref }, token)
    .then(() => storage.set(REF_SENT_KEY, '1'))
    .catch(() => {});
}

// ==================== TABS ====================
function switchTab(tab) {
  ui.tab = tab;
  ['pool', 'chats', 'studio'].forEach((t) => $('tab-' + t).classList.toggle('hidden', t !== tab));
  document.querySelectorAll('.nav-btn').forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('text-coral', active);
    b.classList.toggle('text-slate-400', !active);
  });
  if (tab === 'chats') renderMatches();
  if (tab === 'studio') renderDeployedAgents();
  window.scrollTo({ top: 0 });
}

// ==================== TAB 1: POOL & SWIPE DECK ====================
function setGenderFilter(g) {
  ui.genderFilter = g;
  ui.cardIdx = 0;
  ui.cardSlide = 0;
  document.querySelectorAll('.g-filter').forEach((b) => {
    b.className =
      b.dataset.g === g
        ? 'g-filter px-3 py-1 rounded-full text-xs font-semibold bg-coral text-white'
        : 'g-filter px-3 py-1 rounded-full text-xs font-semibold bg-white/5 text-slate-300';
  });
  renderCard();
}

function shuffleDeck() {
  ui.deckOrder = mixDeck(getAllVisibleAgents().filter((a) => !a.isPrivate)).map((a) => a.id);
  ui.cardIdx = 0;
  ui.cardSlide = 0;
  renderCard();
  showToast('Pool shuffled');
}

const CARD_PAGES = 3;
/** Short vibration on phones that support it; silent everywhere else. */
const buzz = (pattern) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {}
};
const userCommon = (a) => (a.house ? commonGround(a, { interests: prefs().interests || [], about: prefs().about || '' }) : []);

function renderCard({ enter = '' } = {}) {
  const list = getPoolAgents();
  $('poolCountBadge').textContent = list.length;
  const stage = $('cardStage');
  if (!list.length) {
    stage.innerHTML = `<div class="h-full flex flex-col items-center justify-center gap-5 text-center px-8">
      <div class="radar flex items-center justify-center"><span></span><span></span><span></span>
        <div class="relative w-14 h-14 rounded-full bg-gradient-to-br from-coral to-violetGlow flex items-center justify-center text-2xl shadow-lg shadow-coral/40">💘</div></div>
      <div><div class="text-sm font-bold">No one in this filter yet</div><div class="text-xs text-slate-400 mt-1">Try Everyone, or make your own companion in the Studio.</div></div></div>`;
    return;
  }
  const at = (k) => list[(ui.cardIdx + k) % list.length];
  const cur = at(0);
  const page = ui.cardSlide % CARD_PAGES;
  const v = getVault();
  const backs = list.length > 2 ? [2, 1] : list.length > 1 ? [1] : [];
  const status = likesUser(cur.id)
    ? '<span class="px-2.5 py-1 rounded-full bg-gradient-to-r from-pink-500 to-coral text-[10px] font-extrabold text-white shadow-lg shadow-pink-500/40">💘 Likes you</span>'
    : v?.matches.includes(cur.id)
      ? '<span class="px-2.5 py-1 rounded-full bg-emerald-500/85 text-[10px] font-extrabold text-white shadow-lg">Matched</span>'
      : v && (waitingOn(v, cur.id) || recentlyDeclined(v, cur.id))
        ? '<span class="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur text-[10px] font-bold text-white border border-white/15">💌 You liked</span>'
        : '';
  const shade = page === 0 ? 'from-black via-black/25 to-black/5' : 'from-black/95 via-black/70 to-black/35';

  stage.innerHTML =
    backs
      .map(
        (k) => `<div id="${k === 1 ? 'nextCard' : 'thirdCard'}" class="deck-card deck-back-${k} bg-surface pointer-events-none">
      ${imgTag(at(k).photo, at(k).name, 'w-full h-full object-cover')}</div>`,
      )
      .join('') +
    `<div id="activeCard" class="swipe-card deck-card bg-surface shadow-2xl shadow-black/70 ${enter === 'rewind' ? 'deck-rewind' : enter ? 'deck-enter' : ''}">
      <div class="absolute inset-0 overflow-hidden">${imgTag(cur.photo, cur.name, 'card-photo w-full h-full object-cover pointer-events-none', 'draggable="false"')}</div>
      <div class="absolute inset-0 bg-gradient-to-t ${shade} pointer-events-none transition-colors"></div>
      <div id="washLike" class="swipe-wash wash-like"></div>
      <div id="washNope" class="swipe-wash wash-nope"></div>
      <div id="washSuper" class="swipe-wash wash-super"></div>
      <div id="stampLike" class="stamp stamp-like">LIKE</div>
      <div id="stampNope" class="stamp stamp-nope">NOPE</div>
      <div id="stampSuper" class="stamp stamp-super">SUPER<br>LIKE</div>
      <div class="page-bars absolute top-2.5 left-3 right-3 flex gap-1 z-20">
        ${Array.from({ length: CARD_PAGES }, (_, i) => `<div class="h-[3px] flex-1 rounded-full ${i === page ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,.7)]' : 'bg-white/30'}"></div>`).join('')}
      </div>
      <div class="absolute top-6 left-3.5 right-3.5 flex items-center justify-between z-20 pointer-events-none">
        <span class="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/40 backdrop-blur text-[10px] font-bold text-white/90"><span class="live-dot"></span>Online now</span>
        ${status}
      </div>
      <div class="card-page absolute bottom-0 inset-x-0 px-5 pt-4 pb-14 space-y-2 z-20 pointer-events-none">
        ${cardHeader(cur)}
        ${page === 0 ? cardIntro(cur) : page === 1 ? cardStory(cur) : cardDetails(cur)}
      </div>
    </div>`;
}

/** Name, age and how much you have in common. */
function cardHeader(a) {
  const common = userCommon(a);
  const pct = Math.min(96, 38 + common.length * 19);
  const ring = common.length
    ? `<div class="ml-auto shrink-0 flex items-center gap-1.5">
        <div class="vibe-ring w-9 h-9 rounded-full p-[3px]" style="--p:${pct}"><div class="w-full h-full rounded-full bg-black/80 flex items-center justify-center text-[11px] font-extrabold">${common.length}</div></div>
        <div class="text-[9px] leading-tight font-bold uppercase tracking-wider text-white/70">in<br>common</div></div>`
    : '';
  return `<div class="flex items-end gap-2">
      <div class="min-w-0">
        <h2 class="text-[30px] font-extrabold tracking-tight leading-none drop-shadow-lg">${escapeHtml(firstName(a))} <span class="font-medium text-white/80">${Number(a.age)}</span></h2>
        <div class="flex items-center gap-1.5 mt-1.5 text-[11px] text-white/70 font-medium">
          <span class="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white/20 text-[9px] text-white font-black" aria-hidden="true">✦</span>
          <span class="truncate">${a.legend ? `AI legend · ⭐ Super Like to talk · ${escapeHtml(a.era)}` : `${a.house ? 'AI companion' : 'Your companion'} · ${escapeHtml(a.gender)}`}</span>
        </div>
      </div>${ring}
    </div>`;
}

/** Page 1: the hook. */
function cardIntro(a) {
  return `${sharedLine(a)}<p class="text-[13.5px] text-white/90 leading-snug line-clamp-3">${escapeHtml(a.bio)}</p>`;
}

/** Page 2: a Hinge-style prompt from their daily life, and what they're doing right now. */
function cardStory(a) {
  const life = a.persona?.life || a.bio;
  return `<div class="prompt-card rounded-2xl p-3.5 space-y-1">
      <div class="text-[10px] font-extrabold uppercase tracking-widest text-pink-200/90">A day in my life</div>
      <p class="text-[15px] font-semibold leading-snug text-white">${escapeHtml(life)}</p>
    </div>
    ${a.activity ? `<div class="prompt-card rounded-2xl px-3.5 py-2.5 flex items-center gap-2"><span class="live-dot shrink-0"></span><p class="text-[12px] text-white/85 leading-snug line-clamp-2"><b class="text-white">Right now:</b> ${escapeHtml(a.activity)}</p></div>` : ''}`;
}

/** "You both like …" on the card, so it's clear matches come from shared interests. */
function sharedLine(a) {
  const common = userCommon(a);
  if (!common.length) return '';
  return `<div class="inline-flex max-w-full items-center gap-1 px-2.5 py-1 rounded-full chip-shared text-[11px] font-bold text-white"><span>✨</span><span class="truncate">You both like ${escapeHtml(common.slice(0, 3).join(', '))}</span></div>`;
}

/** Page 3: what they're into (shared interests glow) and what they're looking for. */
function cardDetails(a) {
  const p = a.persona;
  if (!p) return `<p class="text-xs text-slate-200 leading-relaxed line-clamp-3">${escapeHtml(a.bio)}</p>`;
  const opt = (k) => STYLE_CHOICES[k].options.find(([id]) => id === p.style?.[k])?.[1] || '';
  const strong = TRAITS.filter((t) => Math.abs(p.traits?.[t.id] || 0) === 2).map((t) => (p.traits[t.id] < 0 ? t.lo : t.hi)).slice(0, 3);
  const shared = new Set(userCommon(a).map((x) => x.toLowerCase()));
  const isShared = (c) => [...shared].some((s) => c.toLowerCase().includes(s) || s.includes(c.toLowerCase()) || c.toLowerCase().split(/\s+/).some((w) => w.length > 3 && s.includes(w)));
  const chip = (c, kind) =>
    `<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold text-white ${kind === 'shared' ? 'chip-shared' : kind === 'trait' ? 'bg-violetGlow/30 border border-violet-300/25' : 'bg-white/15 backdrop-blur'}">${kind === 'shared' ? '✨ ' : ''}${escapeHtml(c)}</span>`;
  return `<div class="text-[10px] font-extrabold uppercase tracking-widest text-white/60">Into</div>
    <div class="flex flex-wrap gap-1.5">${(p.interests || []).map((c) => chip(c, isShared(c) ? 'shared' : '')).join('')}${strong.map((c) => chip(c, 'trait')).join('')}</div>
    <div class="grid grid-cols-2 gap-2 pt-1">
      <div class="prompt-card rounded-xl px-2.5 py-2"><div class="text-[9px] font-bold uppercase tracking-wider text-white/55">Looking for</div><div class="text-[12px] font-bold text-white truncate">${escapeHtml(opt('vibe'))}</div></div>
      <div class="prompt-card rounded-xl px-2.5 py-2"><div class="text-[9px] font-bold uppercase tracking-wider text-white/55">Love language</div><div class="text-[12px] font-bold text-white truncate">${escapeHtml(opt('love'))}</div></div>
    </div>`;
}

// Drag handling: listeners are attached once; they act on whatever card is current.
// Right = like, left = pass, up = super like. A quick flick counts even if it's short.
const SWIPE_X = 110;
const SWIPE_UP = 120;
const drag = { active: false, startX: 0, startY: 0, dx: 0, dy: 0, moved: false, samples: [], hot: '' };
function dragEls() {
  return {
    card: $('activeCard'),
    next: $('nextCard'),
    like: $('stampLike'),
    nope: $('stampNope'),
    sup: $('stampSuper'),
    wLike: $('washLike'),
    wNope: $('washNope'),
    wSuper: $('washSuper'),
  };
}
function setDockHot(kind) {
  if (drag.hot === kind) return;
  drag.hot = kind;
  $('dockNope')?.classList.toggle('dock-hot-nope', kind === 'nope');
  $('dockLike')?.classList.toggle('dock-hot-like', kind === 'like');
  $('dockSuper')?.classList.toggle('dock-hot-super', kind === 'super');
  ['dockNope', 'dockLike', 'dockSuper'].forEach((id) => {
    const el = $(id);
    if (el) el.style.transform = kind && id === { nope: 'dockNope', like: 'dockLike', super: 'dockSuper' }[kind] ? 'scale(1.18)' : '';
  });
  if (kind) buzz(12);
}
/** Paints stamps, washes and the card underneath for a drag offset (also used by the buttons). */
function paintSwipe(dx, dy) {
  const { next, like, nope, sup, wLike, wNope, wSuper } = dragEls();
  const up = dy < -20 && -dy > Math.abs(dx);
  const rx = Math.min(1, Math.abs(dx) / SWIPE_X);
  const ru = Math.min(1, -dy / SWIPE_UP);
  const show = (el, r, scaleFrom, rest) => {
    if (!el) return;
    el.style.opacity = r;
    el.style.transform = `${rest} scale(${scaleFrom - (scaleFrom - 1) * r})`;
  };
  show(like, !up && dx > 0 ? rx : 0, 1.25, 'rotate(-16deg)');
  show(nope, !up && dx < 0 ? rx : 0, 1.25, 'rotate(16deg)');
  show(sup, up ? ru : 0, 1.25, 'translateX(-50%) rotate(-8deg)');
  if (wLike) wLike.style.opacity = !up && dx > 0 ? rx * 0.9 : 0;
  if (wNope) wNope.style.opacity = !up && dx < 0 ? rx * 0.9 : 0;
  if (wSuper) wSuper.style.opacity = up ? ru * 0.9 : 0;
  const r = up ? ru : rx;
  if (next) {
    next.style.transition = 'none';
    next.style.transform = `translateY(${7 * (1 - r)}px) scale(${0.955 + 0.045 * r})`;
    next.style.filter = `brightness(${0.3 + 0.7 * r})`;
    next.style.opacity = 0.85 + 0.15 * r;
  }
  setDockHot(r >= 1 ? (up ? 'super' : dx > 0 ? 'like' : 'nope') : '');
}
function onDragStart(e) {
  if (!e.target.closest('#activeCard') || (e.button !== undefined && e.button !== 0)) return;
  const pt = e.touches ? e.touches[0] : e;
  const card = $('activeCard');
  const rect = card.getBoundingClientRect();
  Object.assign(drag, {
    active: true,
    startX: pt.clientX,
    startY: pt.clientY,
    dx: 0,
    dy: 0,
    moved: false,
    samples: [{ x: pt.clientX, y: pt.clientY, t: performance.now() }],
    // Grabbing the bottom half tilts the other way, like holding a real card.
    tilt: pt.clientY - rect.top > rect.height * 0.6 ? -1 : 1,
    tapX: (pt.clientX - rect.left) / rect.width,
  });
  card.style.transition = 'none';
  card.classList.remove('deck-enter', 'deck-rewind', 'card-bump');
}
function onDragMove(e) {
  if (!drag.active) return;
  const { card } = dragEls();
  if (!card) return;
  const pt = e.touches ? e.touches[0] : e;
  drag.dx = pt.clientX - drag.startX;
  drag.dy = pt.clientY - drag.startY;
  if (Math.abs(drag.dx) > 6 || Math.abs(drag.dy) > 6) drag.moved = true;
  const now = performance.now();
  drag.samples.push({ x: pt.clientX, y: pt.clientY, t: now });
  while (drag.samples.length > 2 && now - drag.samples[0].t > 110) drag.samples.shift();
  card.style.transform = `translate3d(${drag.dx}px, ${drag.dy}px, 0) rotate(${drag.dx * 0.06 * drag.tilt}deg)`;
  paintSwipe(drag.dx, drag.dy);
}
function resetCard() {
  const { card, next } = dragEls();
  if (card) {
    card.style.transition = 'transform 0.5s cubic-bezier(0.34,1.56,0.64,1)';
    card.style.transform = 'translate3d(0,0,0) rotate(0deg)';
  }
  paintSwipe(0, 0);
  if (next) {
    next.style.transition = '';
    next.style.transform = next.style.filter = next.style.opacity = '';
  }
  setDockHot('');
}
function onDragEnd() {
  if (!drag.active) return;
  drag.active = false;
  const { card } = dragEls();
  if (!card) return;
  if (!drag.moved) return flipPage(drag.tapX < 0.35 ? -1 : 1);
  const first = drag.samples[0];
  const last = drag.samples[drag.samples.length - 1];
  const dt = Math.max(16, last.t - first.t);
  const vx = (last.x - first.x) / dt;
  const vy = (last.y - first.y) / dt;
  const { dx, dy } = drag;
  const up = dy < 0 && -dy > Math.abs(dx);
  if (up && (dy < -SWIPE_UP || (vy < -0.8 && dy < -50))) {
    resetCard();
    return superLikeCard();
  }
  if (!up && (dx > SWIPE_X || (vx > 0.6 && dx > 40))) return triggerSwipe('right', { vx, dy, fromDrag: true });
  if (!up && (dx < -SWIPE_X || (vx < -0.6 && dx < -40))) return triggerSwipe('left', { vx, dy, fromDrag: true });
  resetCard();
}
/** Tap the left or right of the card to flip through their profile, like Tinder photos. */
function flipPage(step) {
  const page = ui.cardSlide % CARD_PAGES;
  if ((step < 0 && page === 0) || (step > 0 && page === CARD_PAGES - 1)) {
    const card = $('activeCard');
    card?.classList.remove('card-bump');
    void card?.offsetWidth;
    card?.classList.add('card-bump');
    return buzz(8);
  }
  ui.cardSlide = page + step;
  renderCard();
}
function initDrag() {
  const stage = $('cardStage');
  stage.addEventListener('mousedown', onDragStart);
  stage.addEventListener('touchstart', onDragStart, { passive: true });
  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('touchmove', onDragMove, { passive: true });
  window.addEventListener('mouseup', onDragEnd);
  window.addEventListener('touchend', onDragEnd);
  window.addEventListener('touchcancel', onDragEnd);
  document.addEventListener('keydown', (e) => {
    if (ui.tab !== 'pool' || e.target.closest('input, textarea, select') || document.querySelector('.fixed.inset-0:not(.hidden)')) return;
    if (e.key === 'ArrowRight') triggerSwipe('right');
    if (e.key === 'ArrowLeft') triggerSwipe('left');
    if (e.key === 'ArrowUp') superLikeCard();
    if (e.key === ' ') {
      e.preventDefault();
      flipPage(1);
    }
  });
}

/** Guests can browse; the first like or chat starts a guest session if there's no vault. */
function ensureVault() {
  if (getVault()) return true;
  activateGuestMode();
  return Boolean(getVault());
}

function triggerSwipe(dir, { vx = 0, dy = 0, fromDrag = false } = {}) {
  const list = getPoolAgents();
  if (!list.length || triggerSwipe.busy) return;
  const agent = list[ui.cardIdx % list.length];
  // Legends can't be liked: they unlock with a super like.
  if (dir === 'right' && agent.legend && !getVault()?.matches.includes(agent.id)) {
    resetCard();
    return showToast(`${firstName(agent)} is a Legend ⭐ Swipe up or tap the star to Super Like and start talking`);
  }
  if (!useSwipe()) {
    resetCard();
    return billing.openPlansModal('plans', `That's your ${FREE_SWIPES_PER_DAY} free swipes for today. Subscribe for unlimited swiping, or come back tomorrow.`);
  }
  triggerSwipe.busy = true;
  const card = $('activeCard');
  const sign = dir === 'right' ? 1 : -1;
  if (card) {
    // From the buttons: show the stamp first, then throw the card.
    if (!fromDrag) paintSwipe(sign * SWIPE_X, 0);
    const speed = Math.max(0.9, Math.abs(vx));
    const ms = Math.round(Math.max(220, Math.min(420, 360 / speed)));
    card.style.transition = `transform ${ms}ms cubic-bezier(.3,.6,.4,1), opacity ${ms}ms ease`;
    card.style.transform = `translate3d(${sign * window.innerWidth * 1.3}px, ${dy + 60}px, 0) rotate(${sign * 28}deg)`;
    card.style.opacity = '0.2';
  }
  buzz(dir === 'right' ? 18 : 10);
  ui.historyStack.push(ui.cardIdx);

  if (dir === 'right' && ensureVault()) onSwipeRight(agent);
  if (dir === 'left') onSwipeLeft(agent);
  setTimeout(() => {
    ui.cardIdx++;
    ui.cardSlide = 0;
    setDockHot('');
    renderCard({ enter: true });
    triggerSwipe.busy = false;
  }, 260);
}

/**
 * Free plan: FREE_SWIPES_PER_DAY swipes (likes and passes) a day, counted on this device.
 * Returns false when today's are used up. Subscribers and super likes are never limited.
 */
function useSwipe() {
  const v = getVault();
  if (!v) return true;
  const plan = billing.state.status?.plan;
  if (plan && plan !== 'free') return true;
  const day = new Date().toISOString().slice(0, 10);
  if (v.swipes?.day !== day) v.swipes = { day, n: 0 };
  if (v.swipes.n >= FREE_SWIPES_PER_DAY) {
    if (!plan) billing.refreshStatus().catch(() => {}); // plan not loaded yet: check, in case they subscribe
    return false;
  }
  v.swipes.n++;
  saveAppData();
  const left = FREE_SWIPES_PER_DAY - v.swipes.n;
  if (left === 3 || left === 1) setTimeout(() => showToast(`${left} free swipe${left === 1 ? '' : 's'} left today`), 450);
  return true;
}

function rewindCard() {
  if (!ui.historyStack.length) return showToast('Nothing to rewind');
  ui.cardIdx = ui.historyStack.pop();
  ui.cardSlide = 0;
  buzz(10);
  renderCard({ enter: 'rewind' });
}

function openTipFromCard() {
  const list = getPoolAgents();
  if (!list.length || !ensureVault()) return;
  const agent = list[ui.cardIdx % list.length];
  const v = getVault();
  if (!v.matches.includes(agent.id)) {
    v.matches.unshift(agent.id);
    saveAppData();
  }
  switchTab('chats');
  openChatRoom(agent.id).then(() => tipActiveAgent());
}

// ==================== MATCHING: YOUR PROFILE, "LIKED YOU", OPENERS ====================
// The dating-app experience people wish they had: companions who are into you, matches that
// sometimes take a moment (so they mean something), and the first message coming from them.
const PACE_OPTIONS = [
  ['pursued', "💘 Someone who's into me", 'They like you first, make the first move and show it.'],
  ['slow', '🌙 Slow and respectful', 'No flood, no pressure. Fewer, more thoughtful messages.'],
  ['talk', '☕ Just someone to talk to', 'Easy, friendly conversation. Flirting only if you start it.'],
];
const SHOW_OPTIONS = [
  ['Female', 'Women'],
  ['Male', 'Men'],
  ['all', 'Everyone'],
];
const LIKES_PER_DAY = { pursued: 2, slow: 1, talk: 1 };

/** The user's own profile (kept on this device, shared with companions as chat context). */
const prefs = () => appData.prefs || {};
const pf = { show: 'all', pace: 'pursued' };

function openProfileSetup(first = false) {
  const p = prefs();
  pf.show = SHOW_OPTIONS.some(([x]) => x === p.show) ? p.show : 'all';
  pf.pace = PACE_OPTIONS.some(([x]) => x === p.pace) ? p.pace : 'pursued';
  $('pfName').value = p.name || getVault()?.human?.name || '';
  $('pfAbout').value = p.about || '';
  $('pfInterests').value = (p.interests || []).join(', ');
  $('profileCloseBtn').classList.toggle('hidden', first === true);
  renderProfileChoices();
  renderInterestChips();
  $('profileModal').classList.remove('hidden');
}

function renderProfileChoices() {
  $('pfShow').innerHTML = SHOW_OPTIONS.map(
    ([id, label]) =>
      `<button type="button" onclick="setProfileShow('${id}')" class="py-2 rounded-xl text-xs font-bold border ${pf.show === id ? 'bg-coral border-coral text-white' : 'bg-white/5 border-white/10 text-slate-300'}">${label}</button>`,
  ).join('');
  $('pfPace').innerHTML = PACE_OPTIONS.map(
    ([id, title, desc]) =>
      `<button type="button" onclick="setProfilePace('${id}')" class="w-full text-left px-3 py-2.5 rounded-2xl border ${pf.pace === id ? 'bg-coral/15 border-coral' : 'bg-white/5 border-white/10'}"><div class="text-xs font-bold">${title}</div><div class="text-[10px] text-slate-400">${desc}</div></button>`,
  ).join('');
}

// Popular interests, chosen because each one matches several companions.
const POPULAR_INTERESTS = [
  ['music', '🎧'], ['cooking', '🍝'], ['travel', '✈️'], ['photography', '📷'], ['coffee', '☕'], ['fitness', '💪'],
  ['reading', '📚'], ['film', '🎬'], ['fashion', '👗'], ['gaming', '🎮'], ['nature', '🌿'], ['hiking', '🥾'],
  ['comedy', '😂'], ['design', '🎨'], ['science', '🔬'], ['technology', '💻'], ['beach', '🏖️'], ['poetry', '🖋️'],
  ['dancing', '💃'], ['jazz', '🎷'], ['startups', '🚀'], ['animals', '🐾'], ['sunsets', '🌅'], ['late nights', '🌙'],
  ['wine', '🍷'], ['cars', '🏎️'], ['football', '⚽'], ['anime', '🌸'], ['chess', '♟️'], ['karaoke', '🎤'],
];
const typedInterests = () => $('pfInterests').value.split(',').map((x) => x.trim()).filter(Boolean);

function renderInterestChips() {
  const mine = typedInterests().map((x) => x.toLowerCase());
  $('pfInterestChips').innerHTML = POPULAR_INTERESTS.map(([name, icon]) => {
    const on = mine.includes(name);
    return `<button type="button" onclick="toggleInterest('${name}')" class="interest-chip px-2.5 py-1.5 rounded-full text-[11px] font-semibold border ${on ? 'chip-shared border-transparent text-white' : 'bg-white/5 border-white/10 text-slate-300'}">${icon} ${name}</button>`;
  }).join('');
  // Tell people how many companions their interests reach, so they know it's working.
  const show = pf.show;
  const reach = mine.length ? HOUSE_AGENTS.filter((a) => (show === 'all' || a.gender === show) && commonGround(a, { interests: mine }).length).length : 0;
  $('pfInterestHint').innerHTML = mine.length
    ? `<span class="text-pink-300 font-bold">✨ ${reach} companion${reach === 1 ? '' : 's'}</span> share${reach === 1 ? 's' : ''} your interests${reach < 5 ? ' · add a few more for more matches' : ''}`
    : 'You match with companions who share your interests. Tap a few or type your own.';
}

function toggleInterest(name) {
  const list = typedInterests();
  const i = list.findIndex((x) => x.toLowerCase() === name);
  if (i >= 0) list.splice(i, 1);
  else if (list.length < 8) list.push(name);
  else return showToast('Up to 8 interests');
  $('pfInterests').value = list.join(', ');
  buzz(8);
  renderInterestChips();
}

function setProfileShow(id) {
  if (SHOW_OPTIONS.some(([x]) => x === id)) pf.show = id;
  renderProfileChoices();
  renderInterestChips();
}

function setProfilePace(id) {
  if (PACE_OPTIONS.some(([x]) => x === id)) pf.pace = id;
  renderProfileChoices();
}

function saveProfileSetup() {
  const first = !prefs().done;
  appData.prefs = {
    done: true,
    name: $('pfName').value.trim().slice(0, 40),
    show: pf.show,
    pace: pf.pace,
    about: $('pfAbout').value.trim().slice(0, 200),
    interests: $('pfInterests').value.split(',').map((x) => x.trim().slice(0, 24)).filter(Boolean).slice(0, 8),
  };
  saveAppData();
  closeModal('profileModal');
  setGenderFilter(pf.show);
  if (first && ensureVault()) seedLikes({ first: true });
  renderLikedYou();
  showToast(first ? "You're all set — happy swiping" : 'Profile saved');
}

/** What the app calls a companion: their first name, or a Legend's familiar name ("Caesar"). */
const firstName = (a) => a.short || a.name.split(' ')[0];
const pickWeighted = (list, weight) => {
  const total = list.reduce((s, a) => s + weight(a), 0);
  let r = Math.random() * total;
  for (const a of list) if ((r -= weight(a)) <= 0) return a;
  return list[list.length - 1];
};

/** Companions who like the user first: a few a day (more for people who want to feel wanted). */
function seedLikes({ first = false } = {}) {
  const v = getVault();
  if (!v) return;
  const p = prefs();
  const pace = p.pace || 'pursued';
  v.likedYou ||= [];
  const due = Date.now() - (v.likesSeededAt || 0) >= 864e5 / LIKES_PER_DAY[pace];
  if (!first && !due) return;
  const taken = new Set([...v.matches, ...v.likedYou.map((l) => l.id), ...(v.pending || []).map((x) => x.id), ...(v.passed || []), ...(v.declined || []).map((d) => d.id)]);
  // Only companions who share something with the user like them first.
  const common = (a) => commonGround(a, { interests: p.interests || [], about: p.about || '' }).length;
  const pool = HOUSE_AGENTS.filter((a) => !a.legend && !taken.has(a.id) && (!p.show || p.show === 'all' || a.gender === p.show) && common(a) > 0);
  // More in common and bolder characters are likelier to make the first move.
  const weight = (a) => common(a) * 2 + Math.max(0, a.persona?.traits?.confidence || 0) + Math.max(0, a.persona?.traits?.flirt || 0);
  const count = first ? (pace === 'pursued' ? 2 : 1) : 1;
  if (!pool.length) {
    v.likesSeededAt = Date.now();
    saveAppData();
    return;
  }
  for (let i = 0; i < count && pool.length; i++) {
    const a = pickWeighted(pool, weight);
    pool.splice(pool.indexOf(a), 1);
    v.likedYou.unshift({ id: a.id, at: Date.now() });
  }
  v.likedYou = v.likedYou.slice(0, 12);
  v.likesSeededAt = Date.now();
  saveAppData();
  renderLikedYou();
  if (!first && v.likedYou.length) {
    const a = findAgent(v.likedYou[0].id);
    if (a) showBanner(a, `${firstName(a)} liked you 💘`, 'Like them back and it’s a match', () => { switchTab('pool'); showLikedYou(a.id); });
  }
}

function renderLikedYou() {
  const v = getVault();
  const list = (v?.likedYou || []).map((l) => findAgent(l.id)).filter(Boolean);
  $('likedYouStrip').classList.toggle('hidden', !list.length);
  if (!list.length) return;
  $('likedYouCount').textContent = `· ${list.length}`;
  $('likedYouList').innerHTML = list
    .map(
      (a) => `<button type="button" onclick="showLikedYou('${a.id}')" title="${escapeHtml(firstName(a))}" aria-label="${escapeHtml(firstName(a))} liked you" class="shrink-0">
        <span class="glow-ring block p-[2px] rounded-full bg-gradient-to-tr from-coral to-violetGlow">${imgTag(a.photo, a.name, 'w-9 h-9 rounded-full object-cover border-2 border-obsidian')}</span>
      </button>`,
    )
    .join('');
}

/** Brings a companion who liked the user to the front of the deck. */
function showLikedYou(id) {
  let list = getPoolAgents();
  if (!list.some((a) => a.id === id)) {
    setGenderFilter('all');
    list = getPoolAgents();
  }
  const idx = list.findIndex((a) => a.id === id);
  if (idx === -1) return;
  ui.cardIdx = idx;
  ui.cardSlide = 0;
  renderCard();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const likesUser = (id) => Boolean(getVault()?.likedYou?.some((l) => l.id === id));

const recentlyDeclined = (v, id) => (v.declined || []).some((d) => d.id === id && Date.now() - d.at < DECLINE_COOLDOWN_MS);
const waitingOn = (v, id) => (v.pending || []).some((x) => x.id === id);

/** A right swipe. Companions who liked you first match straight away; everyone else decides. */
function onSwipeRight(agent) {
  const v = getVault();
  const name = firstName(agent);
  if (v.matches.includes(agent.id)) return;
  if (waitingOn(v, agent.id) || recentlyDeclined(v, agent.id)) return showToast(`You already liked ${name} 💌`);
  const mutual = likesUser(agent.id);
  v.likedYou = (v.likedYou || []).filter((l) => l.id !== agent.id);
  // Liked you first, or a companion the user made in Studio: always a match.
  if (mutual || !agent.house) {
    makeMatch(agent, { mutual, announce: 'modal' });
    renderLikedYou();
    return;
  }
  const p = prefs();
  if (!(p.interests || []).length && !p.about) {
    showToast('Add your interests so companions can match with you');
    setTimeout(() => openProfileSetup(), 900);
  }
  const { yes, delayMs } = decideLike(agent, {
    pace: p.pace || 'pursued',
    interests: p.interests || [],
    about: p.about || '',
    missStreak: v.missStreak || 0,
  });
  v.missStreak = yes ? 0 : (v.missStreak || 0) + 1;
  if (yes && !delayMs) {
    makeMatch(agent, { announce: 'modal' });
  } else {
    (v.pending ||= []).push({ id: agent.id, at: Date.now() + delayMs, yes });
    saveAppData();
    showToast(`You liked ${name} 💌 We'll tell you if it's mutual`);
  }
  renderLikedYou();
}

/**
 * Super like: an instant match whatever you have in common, and the companion texts first.
 * Free for subscribers (a few a day); otherwise 3 for $1. The server decides and charges.
 */
let superLiking = false;
/** Unlocks a Legend with a super like (from a chat). Matches them too if needed. True on success. */
async function unlockLegend(agent) {
  try {
    await billing.ensureAccount();
    const res = await api.billing({ action: 'superlike', handle: agent.handle }, sessionToken());
    const v = getVault();
    if (v && !v.matches.includes(agent.id)) makeMatch(agent, { superLike: true, announce: 'modal' });
    showToast(`${firstName(agent)} unlocked ⭐`);
    if (!res.free && Number.isFinite(res.superLikesLeft)) setTimeout(() => showToast(`${res.superLikesLeft} super like${res.superLikesLeft === 1 ? '' : 's'} left`), 1600);
    billing.refreshStatus().catch(() => {});
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 402) billing.buySuperLikes(`${err.message} A super like unlocks ${firstName(agent)} for good.`);
    else showToast(err instanceof ApiError ? err.message : 'Could not unlock — try again');
    return false;
  }
}

async function superLikeCard() {
  const list = getPoolAgents();
  if (!list.length || superLiking || !ensureVault()) return;
  const agent = list[ui.cardIdx % list.length];
  const v = getVault();
  if (v.matches.includes(agent.id)) return showToast(`You're already matched with ${firstName(agent)}`);
  if (!agent.house) return triggerSwipe('right'); // your own Studio companions always match anyway
  superLiking = true;
  try {
    await billing.ensureAccount();
    const res = await api.billing({ action: 'superlike', handle: agent.handle }, sessionToken());
    const card = $('activeCard');
    if (card) {
      paintSwipe(0, -SWIPE_UP);
      buzz([20, 40, 30]);
      setTimeout(() => {
        card.style.transition = 'transform 0.45s cubic-bezier(.5,-0.3,.6,1), opacity 0.4s ease';
        card.style.transform = 'translate3d(0, -140%, 0) rotate(-6deg) scale(0.92)';
        card.style.opacity = '0';
      }, 180);
    }
    v.likedYou = (v.likedYou || []).filter((l) => l.id !== agent.id);
    v.pending = (v.pending || []).filter((x) => x.id !== agent.id);
    v.declined = (v.declined || []).filter((d) => d.id !== agent.id);
    makeMatch(agent, { superLike: true, announce: 'modal' });
    renderLikedYou();
    if (!res.free && Number.isFinite(res.superLikesLeft)) showToast(`${res.superLikesLeft} super like${res.superLikesLeft === 1 ? '' : 's'} left`);
    billing.refreshStatus().catch(() => {});
    setTimeout(() => {
      ui.cardIdx++;
      ui.cardSlide = 0;
      setDockHot('');
      renderCard({ enter: true });
    }, 560);
  } catch (err) {
    resetCard();
    if (err instanceof ApiError && err.status === 402) billing.buySuperLikes(`${err.message} A super like matches you with ${firstName(agent)} instantly and they text you first.`);
    else showToast(err instanceof ApiError ? err.message : 'Could not send the super like — try again');
  } finally {
    superLiking = false;
  }
}

function onSwipeLeft(agent) {
  const v = getVault();
  if (!v) return;
  v.likedYou = (v.likedYou || []).filter((l) => l.id !== agent.id);
  v.passed = [...(v.passed || []).filter((x) => x !== agent.id), agent.id].slice(-150);
  saveAppData();
  renderLikedYou();
}

function makeMatch(agent, { mutual = false, superLike = false, announce = 'modal' } = {}) {
  const v = getVault();
  if (!v || v.matches.includes(agent.id)) return;
  v.matches.unshift(agent.id);
  v.activities[agent.id] ||= agent.activity;
  saveAppData();
  if (announce === 'modal') {
    const name = firstName(agent);
    const me = (prefs().name || v.human?.name || '').trim();
    const title = $('matchModalTitle');
    title.textContent = superLike ? 'Super Like!' : mutual ? "It's mutual!" : "It's a Match!";
    title.classList.toggle('is-super', superLike);
    $('matchModalKicker').textContent = superLike ? `${name} will text you first` : `You and ${name} liked each other`;
    $('matchModalImg').src = agent.photo;
    $('matchModalBg').src = agent.photo;
    $('matchModalMe').textContent = me ? me[0].toUpperCase() : '♥';
    $('matchModalIcon').classList.toggle('text-sky-400', superLike);
    $('matchModalIcon').classList.toggle('text-coral', !superLike);
    $('matchModalName').textContent = agent.name;
    $('matchModalSub').innerHTML = `${escapeHtml(name)} is typing <span class="inline-flex gap-1"><span class="typing-dot w-1.5 h-1.5 rounded-full bg-white/80"></span><span class="typing-dot w-1.5 h-1.5 rounded-full bg-white/80"></span><span class="typing-dot w-1.5 h-1.5 rounded-full bg-white/80"></span></span>`;
    $('matchModalChatBtn').textContent = `Message ${name}`;
    $('matchModalChatBtn').onclick = () => {
      closeModal('matchModal');
      switchTab('chats');
      openChatRoom(agent.id);
    };
    setTimeout(() => {
      $('matchModal').classList.remove('hidden');
      buzz([30, 60, 40, 60, 80]);
      burstConfetti($('matchConfetti'), superLike ? ['#38bdf8', '#a5f3fc', '#ffffff', '#8b5cf6'] : ['#ff4d6d', '#ec4899', '#fbcfe8', '#8b5cf6', '#ffffff']);
    }, superLike ? 520 : 240);
  } else {
    showBanner(agent, "It's a match! 💘", `${firstName(agent)} liked you back. Say hi?`, () => {
      switchTab('chats');
      openChatRoom(agent.id);
    });
  }
  renderMatches();
  sendOpener(agent.id);
}

/** Hearts and confetti for the match screen. Stops by itself; skipped if the user prefers less motion. */
function burstConfetti(canvas, colors) {
  if (!canvas || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = (canvas.width = canvas.clientWidth * dpr);
  const h = (canvas.height = canvas.clientHeight * dpr);
  const ctx = canvas.getContext('2d');
  const rnd = (a, b) => a + Math.random() * (b - a);
  const parts = Array.from({ length: 150 }, (_, i) => {
    const fromLeft = i % 2 === 0;
    return {
      x: fromLeft ? rnd(-0.05, 0.25) * w : rnd(0.75, 1.05) * w,
      y: rnd(0.55, 0.8) * h,
      vx: (fromLeft ? 1 : -1) * rnd(3, 11) * dpr,
      vy: -rnd(12, 24) * dpr,
      size: rnd(4, 9) * dpr,
      color: colors[i % colors.length],
      heart: Math.random() < 0.3,
      rot: rnd(0, Math.PI * 2),
      spin: rnd(-0.25, 0.25),
      wobble: rnd(0, 10),
    };
  });
  const heart = (x, y, sz) => {
    ctx.beginPath();
    ctx.moveTo(x, y + sz * 0.3);
    ctx.bezierCurveTo(x, y, x - sz, y, x - sz, y + sz * 0.35);
    ctx.bezierCurveTo(x - sz, y + sz * 0.8, x, y + sz * 1.05, x, y + sz * 1.3);
    ctx.bezierCurveTo(x, y + sz * 1.05, x + sz, y + sz * 0.8, x + sz, y + sz * 0.35);
    ctx.bezierCurveTo(x + sz, y, x, y, x, y + sz * 0.3);
    ctx.fill();
  };
  const start = performance.now();
  cancelAnimationFrame(burstConfetti.raf);
  const frame = (t) => {
    const age = t - start;
    ctx.clearRect(0, 0, w, h);
    for (const p of parts) {
      p.vy += 0.45 * dpr;
      p.vx *= 0.985;
      p.x += p.vx + Math.sin(age / 220 + p.wobble) * 0.8 * dpr;
      p.y += p.vy * 0.6;
      p.rot += p.spin;
      ctx.globalAlpha = Math.max(0, 1 - age / 3800);
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.heart ? 0 : p.rot);
      if (p.heart) heart(0, 0, p.size * 1.3);
      else ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    if (age < 3800 && !$('matchModal').classList.contains('hidden')) burstConfetti.raf = requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, w, h);
  };
  burstConfetti.raf = requestAnimationFrame(frame);
}

/** A slide-down card for things that happen while you're doing something else. */
function showBanner(agent, title, text, onOpen) {
  const el = $('matchBanner');
  el.innerHTML = `<button type="button" class="w-full flex items-center gap-3 p-2.5 pr-4 rounded-[22px] glass shadow-2xl shadow-black/70 border border-coral/30 text-left">
      <span class="block p-[2px] rounded-full bg-gradient-to-tr from-coral to-violetGlow shrink-0">${imgTag(agent.photo, agent.name, 'w-11 h-11 rounded-full object-cover border-2 border-obsidian')}</span>
      <span class="min-w-0 flex-1"><span class="block text-[13px] font-extrabold">${escapeHtml(title)}</span><span class="block text-[11px] text-slate-300 truncate">${escapeHtml(text)}</span></span>
      <span class="text-coral text-lg">›</span></button>`;
  el.firstElementChild.onclick = () => {
    el.classList.add('hidden');
    onOpen?.();
  };
  el.classList.remove('hidden', 'banner-in');
  void el.offsetWidth;
  el.classList.add('banner-in');
  buzz([20, 50, 20]);
  clearTimeout(showBanner.timer);
  showBanner.timer = setTimeout(() => el.classList.add('hidden'), 5500);
}

/** The companion sends the first message after a match. */
async function sendOpener(id) {
  if ((await getDecryptedMessages(id)).length) return;
  await new Promise((r) => setTimeout(r, 1500 + Math.random() * 2500));
  if ((await getDecryptedMessages(id)).length) return;
  await triggerCompanionReply(id, '', { event: 'opener' });
  if (ui.activeChatId !== id) renderMatches();
}

/** Likes that were waiting for an answer, and new "liked you"s. Runs on a timer and on focus. */
function checkMatches() {
  const v = getVault();
  if (!v) return;
  const now = Date.now();
  const due = (v.pending || []).filter((x) => x.at <= now);
  if (due.length) {
    v.pending = v.pending.filter((x) => x.at > now);
    for (const x of due) {
      // A "no" is never announced, just like on a dating app.
      if (x.yes === false) {
        v.declined = [...(v.declined || []).filter((d) => d.id !== x.id), { id: x.id, at: now }].slice(-150);
        continue;
      }
      const a = findAgent(x.id);
      if (a) makeMatch(a, { announce: 'toast' });
    }
    saveAppData();
  }
  if (prefs().done) seedLikes();
}

// ---- "Meet someone real" (opt-in list; introductions come later) ----
async function openIntroModal() {
  $('introModal').classList.remove('hidden');
  const body = $('introBody');
  const v = getVault();
  if (!v || !sessionToken() || v.kind === 'guest') {
    body.innerHTML = `<button onclick="closeModal('introModal'); openWalletModal()" class="w-full py-2.5 rounded-2xl bg-white/10 text-xs font-bold">Sign in to join the list</button>`;
    return;
  }
  body.innerHTML = '<p class="text-[11px] text-slate-500">Checking…</p>';
  try {
    const { joined } = await api.intro({ action: 'status' }, sessionToken());
    renderIntroBody(joined);
  } catch (err) {
    body.innerHTML = `<p class="text-[11px] text-slate-400">${escapeHtml(err instanceof ApiError ? err.message : 'Not available right now.')}</p>`;
  }
}

function renderIntroBody(joined) {
  $('introBody').innerHTML = joined
    ? `<div class="text-xs text-emerald-300 font-bold pb-2">✓ You're on the list. We'll let you know when introductions open.</div><button onclick="toggleIntro(false)" class="w-full py-2 rounded-2xl glass-light text-[11px] font-bold">Leave the list</button>`
    : `<button onclick="toggleIntro(true)" class="w-full py-2.5 rounded-2xl bg-gradient-to-r from-coral to-violetGlow text-xs font-extrabold text-white">Yes, I'd like that</button>`;
}

async function toggleIntro(join) {
  try {
    const p = prefs();
    const { joined } = await api.intro({ action: join ? 'join' : 'leave', show: p.show || 'all', pace: p.pace || null }, sessionToken());
    renderIntroBody(joined);
    showToast(joined ? "You're on the list 💞" : 'Removed from the list');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : 'Try again in a moment');
  }
}

// ---- Creator program (coming soon): waitlist only ----
async function openCreatorModal() {
  $('creatorModal').classList.remove('hidden');
  const body = $('creatorBody');
  const v = getVault();
  if (!v || !sessionToken() || v.kind === 'guest') {
    body.innerHTML = `<button onclick="closeModal('creatorModal'); openWalletModal()" class="w-full py-2.5 rounded-2xl bg-white/10 text-xs font-bold">Sign in to join the creator waitlist</button>`;
    return;
  }
  body.innerHTML = '<p class="text-[11px] text-slate-500">Checking…</p>';
  try {
    const { joined } = await api.intro({ list: 'creator', action: 'status' }, sessionToken());
    renderCreatorBody(joined);
  } catch (err) {
    body.innerHTML = `<p class="text-[11px] text-slate-400">${escapeHtml(err instanceof ApiError ? err.message : 'Not available right now.')}</p>`;
  }
}

function renderCreatorBody(joined) {
  const field = 'w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500';
  $('creatorBody').innerHTML = joined
    ? `<div class="text-xs text-emerald-300 font-bold pb-2">✓ You're on the creator waitlist. We'll be in touch when it opens.</div><button onclick="leaveCreatorList()" class="w-full py-2 rounded-2xl glass-light text-[11px] font-bold">Leave the waitlist</button>`
    : `<div class="space-y-2">
        <input id="creatorName" maxlength="40" placeholder="The name your fans know you by" class="${field}" />
        <input id="creatorSocial" maxlength="60" placeholder="Where fans find you (e.g. @you on Instagram), optional" class="${field}" />
        <select id="creatorAudience" class="${field}">
          <option value="small">Under 10k followers</option>
          <option value="mid">10k–100k followers</option>
          <option value="large">100k–1M followers</option>
          <option value="huge">Over 1M followers</option>
        </select>
        <label class="flex items-start gap-2 text-[11px] text-slate-300"><input id="creatorConsent" type="checkbox" class="mt-0.5" /> I'm 18 or over, and the face and voice I'll use are my own.</label>
        <button onclick="joinCreatorList()" class="w-full py-2.5 rounded-2xl bg-gradient-to-r from-coral to-violetGlow text-xs font-extrabold text-white">Join the creator waitlist</button>
      </div>`;
}

function openReportModal() {
  const a = findAgent(ui.activeChatId);
  if (!a) return;
  $('reportName').textContent = firstName(a);
  $('reportDetails').value = '';
  $('reportModal').classList.remove('hidden');
}

async function submitReport() {
  const a = findAgent(ui.activeChatId);
  if (!a) return;
  try {
    await api.intro({ list: 'report', handle: a.handle || 'custom', reason: $('reportReason').value, details: $('reportDetails').value.trim() }, sessionToken());
    closeModal('reportModal');
    showToast('Thanks. We got your report and will review it.');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : 'Try again in a moment');
  }
}

async function joinCreatorList() {
  const name = $('creatorName').value.trim();
  if (!name) return showToast('Add the name your fans know you by');
  if (!$('creatorConsent').checked) return showToast('Please confirm you are 18+ and it is your own face and voice');
  try {
    const { joined } = await api.intro({ list: 'creator', action: 'join', name, social: $('creatorSocial').value.trim(), audience: $('creatorAudience').value, consent: true }, sessionToken());
    renderCreatorBody(joined);
    showToast("You're on the creator waitlist 🎙️");
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : 'Try again in a moment');
  }
}

async function leaveCreatorList() {
  try {
    const { joined } = await api.intro({ list: 'creator', action: 'leave' }, sessionToken());
    renderCreatorBody(joined);
    showToast('Removed from the creator waitlist');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : 'Try again in a moment');
  }
}

// ==================== TAB 3: CHATS, STORIES, MEMORY & VOICE ====================
function getBondInfo(xp) {
  if (xp >= 220) return { lv: 5, label: 'Devoted', pct: 100 };
  if (xp >= 140) return { lv: 4, label: 'Intimate', pct: Math.min(100, ((xp - 140) / 80) * 100) };
  if (xp >= 75) return { lv: 3, label: 'Close', pct: Math.min(100, ((xp - 75) / 65) * 100) };
  if (xp >= 25) return { lv: 2, label: 'Spark', pct: Math.min(100, ((xp - 25) / 50) * 100) };
  return { lv: 1, label: 'Stranger', pct: Math.min(100, (xp / 25) * 100) };
}

function addBondXp(agentId, delta) {
  const v = getVault();
  if (!v) return;
  (v.bonds[agentId] ||= { xp: 0 }).xp += delta;
  saveAppData();
}

/** "now", "5m", "3h", "2d" for chat rows. */
function timeAgo(ts) {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

/** Red count on the Chats tab: conversations where they wrote last. */
function setChatsBadge(n) {
  const b = $('chatsBadge');
  if (!b) return;
  b.textContent = n > 9 ? '9+' : String(n);
  b.classList.toggle('hidden', !n);
}

async function renderMatches() {
  const token = ++ui.renderMatchesToken;
  const v = getVault();
  const strip = $('storiesStrip');
  const listEl = $('matchesList');

  const privIds = v ? v.deployedAgents.filter((a) => a.isPrivate).map((a) => a.id) : [];
  const combinedIds = [...new Set([...privIds, ...(v ? v.matches : [])])];
  const companions = combinedIds.map(findAgent).filter(Boolean);

  const storyCandidates = companions.length ? companions : HOUSE_AGENTS.slice(0, 6);
  strip.innerHTML = storyCandidates
    .map(
      (a) => `
    <button onclick="openStory('${a.id}')" class="flex flex-col items-center gap-1 shrink-0 w-16">
      <div class="story-ring rounded-full">${imgTag(a.photo, a.name, 'w-14 h-14 rounded-full object-cover border-2 border-obsidian bg-surface')}</div>
      <span class="text-[10px] text-slate-300 truncate w-full text-center">${escapeHtml(firstName(a))}</span>
    </button>`,
    )
    .join('');

  if (!companions.length) {
    setChatsBadge(0);
    listEl.innerHTML = `<div class="glass rounded-[26px] p-7 text-center space-y-3">
      <div class="mx-auto w-14 h-14 rounded-full bg-gradient-to-br from-coral to-violetGlow flex items-center justify-center text-2xl shadow-lg shadow-coral/40">💬</div>
      <div class="text-sm font-bold">No conversations yet</div>
      <p class="text-xs text-slate-400">Like someone who shares your interests. When it's a match, they text first.</p>
      <button onclick="switchTab('pool')" class="px-5 py-2.5 rounded-full bg-gradient-to-r from-coral to-pink-500 text-xs font-extrabold text-white">Start swiping</button></div>`;
    return;
  }

  const rows = [];
  let yourTurn = 0;
  for (const a of companions) {
    const msgs = await getDecryptedMessages(a.id);
    if (token !== ui.renderMatchesToken) return; // a newer render started
    const last = msgs.filter((m) => m.from === 'me' || m.from === 'them').slice(-1)[0];
    const preview = last
      ? last.type === 'voice' ? '🎙️ Voice note' : last.type === 'photo' ? '📷 Photo' : last.type === 'clip' ? '🎬 4s Clip' : last.text
      : 'New match · say hello 👋';
    const turn = last?.from === 'them';
    if (turn) yourTurn++;
    const bond = getBondInfo(v.bonds[a.id]?.xp || 0);
    rows.push({
      ts: last?.ts || 0,
      html: `
      <div onclick="openChatRoom('${a.id}')" class="group glass rounded-[22px] p-3 flex items-center gap-3 cursor-pointer hover:border-coral/40 active:scale-[.99] transition ${turn ? 'border-coral/25' : ''}">
        <div class="relative shrink-0">
          <span class="block p-[2px] rounded-full ${turn ? 'bg-gradient-to-tr from-coral via-pink-500 to-violetGlow' : 'bg-white/10'}">${imgTag(a.photo, a.name, 'w-[3.25rem] h-[3.25rem] rounded-full object-cover border-2 border-obsidian bg-surface')}</span>
          <span class="absolute bottom-0.5 right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-obsidian"></span>
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5">
            <span class="text-[13px] font-extrabold truncate">${escapeHtml(a.name)}</span>
            ${a.isPrivate ? '<span class="px-1.5 py-0.5 rounded bg-violetGlow/25 text-violet-200 text-[9px] font-bold">PRIVATE</span>' : ''}
            <span class="ml-auto shrink-0 text-[10px] ${turn ? 'text-coral font-bold' : 'text-slate-500'}">${last?.ts ? escapeHtml(timeAgo(last.ts)) : ''}</span>
          </div>
          <div class="flex items-center gap-2 mt-0.5">
            <div class="text-[12px] truncate ${turn ? 'text-white font-semibold' : 'text-slate-400'}">${escapeHtml(preview)}</div>
            ${turn ? '<span class="ml-auto shrink-0 px-2 py-0.5 rounded-full bg-gradient-to-r from-coral to-pink-500 text-[9px] font-extrabold uppercase tracking-wide text-white">Your turn</span>' : `<span class="ml-auto shrink-0 px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-[10px] font-mono text-coral">Lv.${bond.lv}</span>`}
          </div>
        </div>
      </div>`,
    });
  }
  // Most recent conversations first, like every messaging app.
  rows.sort((x, y) => y.ts - x.ts);
  setChatsBadge(yourTurn);
  listEl.innerHTML = rows.map((r) => r.html).join('');
}

async function openChatRoom(agentId) {
  if (!ensureVault()) return;
  const a = findAgent(agentId);
  if (!a) return;
  ui.activeChatId = agentId;
  clearReplyQuote();
  $('chatsListView').classList.add('hidden');
  $('chatRoomView').classList.remove('hidden');
  $('chatAvatar').src = a.photo;
  $('chatName').textContent = a.name;
  updateChatHeaderMeta(a);
  await renderChatMessages();
}

function updateChatHeaderMeta(a) {
  const v = getVault();
  const bond = getBondInfo(v?.bonds[a.id]?.xp || 0);
  $('chatBondBadge').textContent = `Lv.${bond.lv} ${bond.label}`;
  $('chatEqBadge').textContent = v?.eqPosture[a.id] || 'Standby';
  $('chatTipBtn')?.classList.toggle('hidden', Boolean(a.legend)); // Legends have nothing to unlock
}

function closeChatRoom() {
  ui.activeChatId = null;
  $('chatRoomView').classList.add('hidden');
  $('chatsListView').classList.remove('hidden');
  renderMatches();
}

async function renderChatMessages(typing = false) {
  const box = $('chatMessages');
  if (!ui.activeChatId) return;
  const chatId = ui.activeChatId;
  const a = findAgent(chatId);
  const msgs = await getDecryptedMessages(chatId);
  if (chatId !== ui.activeChatId || !a) return;

  if (!msgs.length && !typing) {
    box.innerHTML = `
      <div class="my-auto text-center space-y-2 px-6">
        ${imgTag(a.photo, a.name, 'w-16 h-16 rounded-full object-cover mx-auto border border-white/15 bg-surface')}
        <div class="text-xs font-bold text-white">${escapeHtml(a.name)} is on standby</div>
        <p class="text-[11px] text-slate-400 leading-relaxed">${escapeHtml(firstName(a))} is ${a.legend ? (a.sacred ? `an AI portrayal of ${escapeHtml(a.name)} drawn from scripture and tradition, for respectful conversation (no romance)` : `an AI portrayal of the historical ${escapeHtml(a.name)}, for conversation (no romance)`) : 'an AI companion'}. Chats are encrypted on this device; replies are generated by an AI model. Say hi whenever you're ready — and if you allow it, they may text you first now and then.</p>
      </div>`;
    return;
  }

  let html = '';
  const lastMineId = [...msgs].reverse().find((m) => m.from === 'me')?.id;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const prev = msgs[i - 1];
    const next = msgs[i + 1];
    const samePrev = prev && prev.from === m.from && m.from !== 'sys';
    const sameNext = next && next.from === m.from && m.from !== 'sys';
    const mt = samePrev ? 'mt-1' : 'mt-3.5';

    if (m.from === 'call') {
      html += `<div class="${mt} self-center flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-[11px] text-emerald-200"><svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.95.68l1.5 4.49a1 1 0 01-.5 1.21l-2.26 1.13a11.04 11.04 0 005.52 5.52l1.13-2.26a1 1 0 011.21-.5l4.49 1.5a1 1 0 01.68.95V19a2 2 0 01-2 2h-1C9.72 21 3 14.28 3 6V5z"/></svg>Voice call · ${fmtSecs(m.seconds)}</div>`;
      continue;
    }
    if (m.from === 'sys') {
      html += `<div class="${mt} self-center px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[10px] text-amber-300 text-center max-w-[90%]">${escapeHtml(m.text)}</div>`;
      continue;
    }
    if (m.from === 'err') {
      html += `<div class="${mt} self-start"><button onclick="retryLastTurn()" class="px-3 py-1.5 rounded-2xl bg-rose-500/20 border border-rose-500/40 text-[11px] text-rose-200 font-semibold text-left">${escapeHtml(m.text || 'Connection hiccup')} · Tap to retry</button></div>`;
      continue;
    }

    const mine = m.from === 'me';
    const timeStr = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const quoteHtml = m.quote ? `<div class="text-[10px] opacity-75 border-l-2 border-white/50 pl-2 mb-1 truncate">${escapeHtml(m.quote)}</div>` : '';

    let inner;
    if (m.type === 'photo' || m.type === 'clip') {
      inner = `
        <div class="relative rounded-2xl overflow-hidden cursor-pointer max-w-[230px]" onclick="openMessageMedia('${m.id}')">
          ${imgTag(m.url, a.name, `w-full h-56 object-cover ${m.type === 'clip' ? 'clip-motion' : ''}`)}
          ${m.type === 'clip' ? '<span class="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono text-white">▶ 0:04</span>' : ''}
        </div>
        ${m.text ? `<div class="mt-1.5 text-xs">${escapeHtml(m.text)}</div>` : ''}`;
    } else if (m.type === 'voice') {
      const bars = Array.from({ length: 16 }, (_, idx) => `<span class="wbar w-1 rounded-full bg-current" style="height:${6 + ((idx * 7) % 14)}px"></span>`).join('');
      const transcript = m.text ? escapeHtml(m.text) : mine ? '<span class="opacity-70">Transcribing…</span>' : '';
      inner = `
        <div id="vn_${m.id}" class="flex items-center gap-2.5 min-w-[180px]">
          <button onclick="playVoiceNote('${m.id}')" aria-label="Play voice note" class="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-xs shrink-0">▶</button>
          <div class="flex items-center gap-0.5 h-5 flex-1">${bars}</div>
          <span class="text-[10px] font-mono opacity-80">${escapeHtml(voice.fmtDuration(m.seconds || 0))}</span>
        </div>
        ${transcript ? `<button onclick="toggleTranscript('${m.id}')" class="mt-1 text-[10px] underline opacity-75 block">Transcript</button>
        <div id="tr_${m.id}" class="hidden mt-1 text-[11px] opacity-90 border-t border-white/15 pt-1">${transcript}</div>` : ''}`;
    } else {
      inner = `${quoteHtml}${escapeHtml(m.text)}`;
    }
    // Bubbles preserve whitespace for text; strip template indentation from media markup.
    if (m.type) inner = inner.replace(/\n\s*/g, '');

    // Reactions: yours (m.reaction) and the companion's (m.agentReaction), shown as badges.
    const badges = [m.reaction, m.agentReaction].filter(Boolean);
    const reactBadge = badges.length
      ? `<span class="absolute -bottom-3 ${mine ? 'left-2' : 'right-2'} flex gap-0.5 px-1.5 py-0.5 rounded-full bg-surface border border-white/15 text-[12px] leading-none shadow pop-in">${badges.map(escapeHtml).join('')}</span>`
      : '';
    const extraGap = badges.length ? 'mb-2' : '';

    if (mine) {
      html += `
        <div class="msg-row ${mt} ${extraGap} flex justify-end items-end gap-1.5 w-full" data-mid="${m.id}">
          <span class="swipe-hint text-slate-400 text-xs opacity-0">↩</span>
          <div data-mid="${m.id}" class="msg-bubble relative inline-block w-fit max-w-[78%] min-w-[44px] px-3.5 py-2.5 rounded-[20px] rounded-br-[6px] bg-gradient-to-br from-coral to-pink-600 text-white text-[13px] leading-relaxed break-words whitespace-pre-wrap shadow-md">${inner}${reactBadge}</div>
        </div>
        ${!sameNext ? `<div class="text-[9px] text-slate-500 text-right mt-1 pr-1">${timeStr}${m.id === lastMineId ? ` · <span class="${m.seen ? 'text-sky-300' : ''}">${m.seen ? 'Seen' : 'Delivered'}</span>` : ''}</div>` : ''}`;
    } else {
      const avatarCol = !sameNext ? imgTag(a.photo, a.name, 'w-[26px] h-[26px] rounded-full object-cover shrink-0 border border-white/15 bg-surface') : '<div class="w-[26px] shrink-0"></div>';
      html += `
        <div class="msg-row ${mt} ${extraGap} flex justify-start items-end gap-2 w-full" data-mid="${m.id}">
          <span class="swipe-hint text-slate-400 text-xs opacity-0 -mr-1">↩</span>
          ${avatarCol}
          <div data-mid="${m.id}" class="msg-bubble relative inline-block w-fit max-w-[78%] min-w-[44px] px-3.5 py-2.5 rounded-[20px] rounded-bl-[6px] bg-white/[0.09] border border-white/10 text-slate-100 text-[13px] leading-relaxed break-words whitespace-pre-wrap">${inner}${reactBadge}</div>
        </div>
        ${!sameNext ? `<div class="text-[9px] text-slate-500 mt-1 pl-9">${timeStr}</div>` : ''}`;
    }
  }

  if (typing) {
    html += `
      <div class="mt-3 flex items-end gap-2">
        ${imgTag(a.photo, a.name, 'w-[26px] h-[26px] rounded-full object-cover shrink-0 bg-surface')}
        <div class="px-3.5 py-2.5 rounded-[20px] rounded-bl-[6px] bg-white/[0.09] border border-white/10 flex items-center gap-1">
          <span class="typing-dot w-1.5 h-1.5 rounded-full bg-slate-300"></span>
          <span class="typing-dot w-1.5 h-1.5 rounded-full bg-slate-300"></span>
          <span class="typing-dot w-1.5 h-1.5 rounded-full bg-slate-300"></span>
        </div>
      </div>`;
  }

  box.innerHTML = html;
  box.scrollTop = box.scrollHeight;
}

function setReplyQuote(msgId) {
  const m = (ui.decryptedCache[ui.activeChatId] || []).find((x) => x.id === msgId);
  if (!m) return;
  ui.replyQuote = String(m.text || 'Media').slice(0, 90);
  $('replyQuoteText').textContent = ui.replyQuote;
  $('replyQuoteBar').classList.remove('hidden');
  $('chatInput').focus();
}
function clearReplyQuote() {
  ui.replyQuote = null;
  $('replyQuoteBar').classList.add('hidden');
}

const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];

async function setReaction(msgId, emoji) {
  if (!ui.activeChatId) return;
  await updateStoredMessage(ui.activeChatId, msgId, (m) => {
    m.reaction = m.reaction === emoji ? null : emoji;
  });
  navigator.vibrate?.(8);
  closeReactMenu();
  renderChatMessages();
}

function openReactMenu(msgId, bubble) {
  const m = (ui.decryptedCache[ui.activeChatId] || []).find((x) => x.id === msgId);
  if (!m) return;
  const menu = $('reactMenu');
  menu.innerHTML = `
    <div class="flex items-center gap-1 px-2 py-1.5 rounded-full bg-surface/95 border border-white/15 shadow-2xl backdrop-blur">
      ${REACTIONS.map((e) => `<button onclick="setReaction('${msgId}','${e}')" class="w-9 h-9 rounded-full text-xl flex items-center justify-center transition hover:scale-125 ${m.reaction === e ? 'bg-white/15' : ''}">${e}</button>`).join('')}
    </div>
    <div class="mt-1.5 flex gap-1.5 justify-center">
      <button onclick="replyFromMenu('${msgId}')" class="px-3 py-1.5 rounded-full bg-surface/95 border border-white/15 text-[11px] font-bold">Reply</button>
      ${m.text ? `<button onclick="copyMessage('${msgId}')" class="px-3 py-1.5 rounded-full bg-surface/95 border border-white/15 text-[11px] font-bold">Copy</button>` : ''}
    </div>`;
  menu.classList.remove('hidden');
  const r = bubble.getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  const top = r.top - h - 8 > 60 ? r.top - h - 8 : Math.min(window.innerHeight - h - 8, r.bottom + 8);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  bubble.classList.add('bubble-focus');
  navigator.vibrate?.(12);
}

function closeReactMenu() {
  $('reactMenu')?.classList.add('hidden');
  document.querySelectorAll('.bubble-focus').forEach((b) => b.classList.remove('bubble-focus'));
}

function replyFromMenu(msgId) {
  closeReactMenu();
  setReplyQuote(msgId);
}

function copyMessage(msgId) {
  const m = (ui.decryptedCache[ui.activeChatId] || []).find((x) => x.id === msgId);
  closeReactMenu();
  if (m?.text) navigator.clipboard?.writeText(m.text).then(() => showToast('Copied'));
}

/**
 * Message gestures (delegated on the chat list):
 *  - long-press or right-click: reaction bar + Reply/Copy
 *  - double-tap: ❤️
 *  - swipe right: reply
 */
function initMessageGestures() {
  const box = $('chatMessages');
  let g = null;
  let lastTap = { id: null, at: 0 };
  const LONG_PRESS = 420;
  const SWIPE = 64;

  box.addEventListener('pointerdown', (e) => {
    const bubble = e.target.closest('.msg-bubble');
    if (!bubble || e.target.closest('button, a, input') || e.button > 0) return;
    const row = bubble.closest('.msg-row');
    g = { id: bubble.dataset.mid, bubble, row, x: e.clientX, y: e.clientY, dx: 0, moved: false, swiping: false, longPressed: false };
    g.timer = setTimeout(() => {
      if (g && !g.moved) {
        g.longPressed = true;
        openReactMenu(g.id, bubble);
      }
    }, LONG_PRESS);
  });

  box.addEventListener('pointermove', (e) => {
    if (!g) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      g.moved = true;
      clearTimeout(g.timer);
    }
    if (!g.swiping && dx > 12 && Math.abs(dy) < Math.abs(dx)) g.swiping = true;
    if (g.swiping) {
      g.dx = Math.max(0, Math.min(90, dx));
      g.row.style.transition = 'none';
      g.row.style.transform = `translateX(${g.dx}px)`;
      const hint = g.row.querySelector('.swipe-hint');
      if (hint) hint.style.opacity = String(Math.min(1, g.dx / SWIPE));
    }
  });

  const end = () => {
    if (!g) return;
    clearTimeout(g.timer);
    const { id, row, swiping, dx, moved, longPressed, bubble } = g;
    g = null;
    if (swiping) {
      row.style.transition = 'transform .22s cubic-bezier(.22,1,.36,1)';
      row.style.transform = '';
      const hint = row.querySelector('.swipe-hint');
      if (hint) hint.style.opacity = '0';
      if (dx >= SWIPE) {
        navigator.vibrate?.(10);
        setReplyQuote(id);
      }
      return;
    }
    if (moved || longPressed) return;
    // Double-tap to heart.
    const now = Date.now();
    if (lastTap.id === id && now - lastTap.at < 320) {
      lastTap = { id: null, at: 0 };
      bubble.classList.add('heart-burst');
      setReaction(id, '❤️');
    } else lastTap = { id, at: now };
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('contextmenu', (e) => {
    const bubble = e.target.closest('.msg-bubble');
    if (!bubble) return;
    e.preventDefault();
    openReactMenu(bubble.dataset.mid, bubble);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#reactMenu') && !e.target.closest('.msg-bubble')) closeReactMenu();
  });
  box.addEventListener('scroll', closeReactMenu, { passive: true });
}

let currentAudio = null;
async function playVoiceNote(msgId) {
  const msg = (ui.decryptedCache[ui.activeChatId] || []).find((m) => m.id === msgId);
  if (!msg) return;
  const el = $('vn_' + msgId);
  const btn = el?.querySelector('button');
  if (currentAudio) {
    const wasThis = currentAudio.dataset?.id === msgId;
    currentAudio.pause();
    currentAudio.onended?.();
    if (wasThis) return; // tap again to stop
  }
  const blob = msg.audioId ? await voice.loadClip(msg.audioId, ui.e2eeKeyObj).catch(() => null) : null;
  if (!blob) {
    // Older notes without stored audio: read the transcript aloud.
    if (!msg.text || !('speechSynthesis' in window)) return showToast('Audio not available on this device');
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(msg.text));
    return;
  }
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.dataset.id = msgId;
  currentAudio = audio;
  el?.classList.add('wave-playing');
  if (btn) btn.textContent = '❚❚';
  audio.onended = audio.onerror = () => {
    el?.classList.remove('wave-playing');
    if (btn) btn.textContent = '▶';
    URL.revokeObjectURL(url);
    if (currentAudio === audio) currentAudio = null;
  };
  audio.play().catch(() => audio.onended());
}

function toggleTranscript(msgId) {
  $('tr_' + msgId)?.classList.toggle('hidden');
}

function openLightbox(url) {
  $('lightboxImg').src = url;
  $('lightboxModal').classList.remove('hidden');
}
function openMessageMedia(msgId) {
  const m = (ui.decryptedCache[ui.activeChatId] || []).find((x) => x.id === msgId);
  if (m?.url) openLightbox(m.url);
}
function openMoment(idx) {
  const m = getVault()?.moments[ui.activeChatId]?.[idx];
  if (m?.url) openLightbox(m.url);
}

// ---- Voice calls
const fmtSecs = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.round(s || 0) % 60).padStart(2, '0')}`;

const calls = createCalls({
  $,
  showToast,
  sessionToken: () => sessionToken(),
  onNeedCredits: (msg) => billing.openPlansModal('credits', msg),
  onCallEnded: async ({ agentId, seconds, transcript, balance }) => {
    const v = getVault();
    if (!v) return;
    await appendMessage(agentId, { from: 'call', seconds, transcript: transcript.slice(-30).map((l) => ({ who: l.who, text: l.text.slice(0, 400) })) });
    addBondXp(agentId, Math.min(40, Math.ceil(seconds / 30)));
    if (ui.activeChatId === agentId) renderChatMessages();
    billing.refreshStatus().catch(() => {});
    showToast(`Call ended · ${fmtSecs(seconds)}${balance != null ? ` · ${balance} credits left` : ''}`);
  },
});

async function startVoiceCall() {
  const a = findAgent(ui.activeChatId);
  const v = getVault();
  if (!a || !v) return;
  await billing.ensureAccount();
  calls.startCall(a, personaFor(a), chatContext(v, a, a.id));
}

// ---- Voice-note recording
let recorder = null;
let recTimer = null;

function showRecorder(on) {
  $('recBar').classList.toggle('hidden', !on);
  $('chatComposer').classList.toggle('hidden', on);
}

async function startVoiceNote() {
  if (!ui.activeChatId || recorder) return;
  if (!voice.recordingSupported()) return showToast('Voice notes are not supported in this browser');
  try {
    recorder = await voice.startRecording({ onLimit: () => sendVoiceNote() });
  } catch {
    recorder = null;
    return showToast('Allow microphone access to send voice notes');
  }
  showRecorder(true);
  $('recTime').textContent = '0:00';
  recTimer = setInterval(() => ($('recTime').textContent = voice.fmtDuration(recorder?.elapsed() || 0)), 250);
}

function cancelVoiceNote() {
  clearInterval(recTimer);
  recorder?.cancel();
  recorder = null;
  showRecorder(false);
}

async function sendVoiceNote() {
  if (!recorder) return;
  clearInterval(recTimer);
  const rec = recorder;
  recorder = null;
  showRecorder(false);
  const agentId = ui.activeChatId;
  const v = getVault();
  if (!agentId || !v) return;
  const { blob, seconds } = await rec.stop();
  if (seconds < 1 || blob.size < 1000) return showToast('Hold on a little longer to record');
  let wav;
  try {
    wav = await voice.toWav16kBase64(blob);
  } catch {
    return showToast('Could not process that recording');
  }
  const id = `m_${Date.now()}_${randId()}`;
  const audioId = `${v.id}:${id}`;
  await voice.saveClip(audioId, blob, ui.e2eeKeyObj).catch(() => {});
  await appendMessage(agentId, { id, from: 'me', type: 'voice', audioId, seconds, text: '' });
  if (ui.activeChatId === agentId) await renderChatMessages(); // show it now, not after their reply delay
  addBondXp(agentId, 10);
  replyQueue.cancel(agentId); // the voice-note reply covers anything typed just before it
  await triggerCompanionReply(agentId, '', { audio: { mimeType: 'audio/wav', data: wav }, voiceMsgId: id });
}

function requestPhotoPrompt() {
  const input = $('chatInput');
  input.value = 'Send me a quick photo of what you are up to right now';
  input.focus();
}

/** Turns stored messages into the history the API expects. */
function historyFor(msgs) {
  return msgs
    .filter((m) => m.from === 'me' || m.from === 'them' || m.from === 'call')
    .slice(-40)
    .map((m) => {
      if (m.from === 'call') {
        const said = (m.transcript || []).map((l) => `${l.who === 'you' ? 'them' : 'you'}: ${l.text}`).join(' / ');
        return { role: 'model', text: `[You two just had a ${fmtSecs(m.seconds)} voice call. ${said ? 'What was said: ' + said.slice(-600) : ''}]` };
      }
      let text = m.text || (m.type === 'photo' ? '[sent a photo]' : m.type === 'clip' ? '[sent a clip]' : m.type === 'voice' ? '[voice note]' : '');
      if (m.type === 'voice' && m.text) text = `[voice note] ${m.text}`;
      if (m.quote) text = `(Replying to "${m.quote}") ${text}`;
      if (m.reaction && m.from === 'them') text += ` [User reacted ${m.reaction}]`;
      return { role: m.from === 'me' ? 'user' : 'model', text };
    });
}

async function sendHumanChatMessage(e) {
  e.preventDefault();
  const input = $('chatInput');
  const text = input.value.trim();
  if (!text || !ui.activeChatId) return;
  input.value = '';
  const quote = ui.replyQuote;
  clearReplyQuote();
  await appendMessage(ui.activeChatId, { from: 'me', text: text.slice(0, 1000), quote });
  await renderChatMessages(); // your message shows the moment you send it
  nudges.cancel(ui.activeChatId);
  addBondXp(ui.activeChatId, 8);
  replyQueue.bump(ui.activeChatId);
}

/** Typing in the message box holds a pending reply, so it doesn't land mid-sentence. */
function chatTyping() {
  if (ui.activeChatId) replyQueue.typing(ui.activeChatId);
}

async function retryLastTurn() {
  if (!ui.activeChatId) return;
  const v = getVault();
  const msgs = await getDecryptedMessages(ui.activeChatId);
  if (msgs.length && msgs[msgs.length - 1].from === 'err') {
    const gone = msgs.pop();
    v.encryptedChats[ui.activeChatId].pop();
    tombstone(v, 'msg', ui.activeChatId, gone.id);
    saveAppData();
  }
  await triggerCompanionReply(ui.activeChatId);
}

/** What the companion should know about this user and moment (sent with chats and calls). */
function chatContext(v, a, agentId) {
  const bond = getBondInfo(v.bonds[agentId]?.xp || 0);
  const since = v.activityAt?.[agentId];
  return {
    memories: v.memories[agentId] || [],
    activity: v.activities[agentId] || a.activity,
    activityAgeHours: since ? Math.round((Date.now() - since) / 36e5) : null,
    localTime: new Date().toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' }),
    bondLevel: bond.lv,
    bondLabel: bond.label,
    humanName: prefs().name || v.human?.name || '',
    locale: (navigator.language || '').slice(0, 20),
    pace: prefs().pace || null,
    aboutUser: prefs().about || '',
    userInterests: prefs().interests || [],
    humanVibe: v.human?.vibe || '',
    userAge: v.profile?.age ?? null,
    userStyle: v.profile?.stylePref || 'auto',
    detectedStyle: v.profile?.detectedStyle || null,
  };
}

async function triggerCompanionReply(agentId, extraNote = '', { audio = null, voiceMsgId = null, event = null, queued = false } = {}) {
  const a = findAgent(agentId);
  const v = getVault();
  if (!a || !v) return;
  if (ui.replyBusy[agentId]) {
    // They're still answering the last burst: answer the new messages once that's done.
    if (queued) ui.replyAgain[agentId] = true;
    return;
  }
  ui.replyBusy[agentId] = true;
  const isActive = () => ui.activeChatId === agentId;

  try {
    const msgs = await getDecryptedMessages(agentId);
    const history = historyFor(msgs);
    if (extraNote) history.push({ role: 'user', text: extraNote });
    const bond = getBondInfo(v.bonds[agentId]?.xp || 0);

    const pending = api.chat(
      {
        mode: 'companion',
        agent: personaFor(a),
        history,
        audio,
        ...(event ? { event } : {}),
        context: chatContext(v, a, agentId),
      },
      sessionToken(),
    );
    // Like a person: they see your message after a moment, then start typing.
    // Occasionally they're a bit slower to pick up their phone.
    const lastMine = [...msgs].reverse().find((m) => m.from === 'me');
    // A queued reply has already waited for the user to finish, so it only needs a short beat.
    const slow = !queued && Math.random() < 0.15;
    const beat = queued ? 500 + Math.random() * 700 : slow ? 3500 + Math.random() * 3000 : 700 + Math.random() * 1100;
    await new Promise((r) => setTimeout(r, beat));
    if (lastMine && !lastMine.seen) {
      await updateStoredMessage(agentId, lastMine.id, (m) => {
        m.seen = true;
      });
    }
    if (isActive()) await renderChatMessages(true);
    const res = await pending;

    // Treat the reply as untrusted: types and sizes are checked before anything is stored.
    const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
    if (str(res.posture, 30)) v.eqPosture[agentId] = str(res.posture, 30);
    res.react = REACTION_SET.includes(res.react) ? res.react : null;
    res.userAge = Number.isInteger(res.userAge) && res.userAge >= 13 && res.userAge <= 110 ? res.userAge : null;
    res.new_activity = str(res.new_activity, 160);
    res.new_memories = (Array.isArray(res.new_memories) ? res.new_memories : []).map((m) => str(m, 160)).filter(Boolean).slice(0, 5);
    // Remember how this person likes to text, across every companion. Classic is permanent.
    const prof = (v.profile ||= { stylePref: 'auto' });
    if (res.userAge) prof.age = res.userAge;
    if (res.styleSignal === 'classic') prof.detectedStyle = 'classic';
    else if (res.styleSignal === 'casual' && prof.detectedStyle !== 'classic') prof.detectedStyle = 'casual';
    // The companion sometimes reacts to your latest message.
    if (res.react) {
      const lastMine = [...(await getDecryptedMessages(agentId))].reverse().find((m) => m.from === 'me');
      if (lastMine) await updateStoredMessage(agentId, lastMine.id, (m) => { m.agentReaction = res.react; });
    }
    if (res.new_activity) {
      v.activities[agentId] = res.new_activity;
      (v.activityAt ||= {})[agentId] = Date.now();
    }
    if (!v.activityAt?.[agentId]) (v.activityAt ||= {})[agentId] = Date.now();
    for (const fact of res.new_memories || []) {
      const mems = (v.memories[agentId] ||= []);
      if (!mems.some((x) => x.toLowerCase() === fact.toLowerCase())) {
        mems.push(fact);
        if (mems.length > 80) mems.splice(0, mems.length - 80);
        addBondXp(agentId, 5);
      }
    }
    v.tiers[agentId] = TIERS[res.tier] || 'pg';
    if (res.follow_up && typeof res.follow_up.text === 'string') {
      nudges.schedule(a, { in_hours: Number(res.follow_up.in_hours), text: res.follow_up.text.slice(0, 500) }).catch(() => {});
      maybeOfferPush(a);
    }
    if (res.plan === 'free') billing.refreshStatus().catch(() => {});
    saveAppData();
    if (isActive()) updateChatHeaderMeta(a);

    // Fill in the transcript of the user's voice note.
    if (voiceMsgId && res.heard) {
      await updateStoredMessage(agentId, voiceMsgId, (m) => {
        m.text = res.heard;
      });
      if (isActive()) await renderChatMessages(true);
    }

    if (res.voice?.data) {
      // The companion answered with a voice note.
      const id = `m_${Date.now()}_${randId()}`;
      const audioId = `${v.id}:${id}`;
      await voice.saveClip(audioId, voice.base64ToBlob(res.voice.data, res.voice.mimeType), ui.e2eeKeyObj).catch(() => {});
      await appendMessage(agentId, { id, from: 'them', type: 'voice', audioId, seconds: res.voice.seconds, text: res.bubbles.join(' ') });
      if (isActive()) await renderChatMessages(false);
    }
    for (let i = 0; i < (res.voice?.data ? 0 : res.bubbles.length); i++) {
      if (i > 0) {
        if (isActive()) await renderChatMessages(true);
        // Pause like someone typing: longer texts take longer.
        const len = res.bubbles[i].length;
        await new Promise((r) => setTimeout(r, Math.min(2800, 450 + len * 38 + Math.random() * 500)));
      }
      await appendMessage(agentId, { from: 'them', text: res.bubbles[i] });
      if (isActive()) await renderChatMessages(false);
    }

    await maybeSuggestTip(a, agentId);

    if (res.imageNote) {
      await appendMessage(agentId, { from: 'sys', text: `${res.imageNote} Tap Upgrade to unlock photos.` });
      if (isActive()) await renderChatMessages(false);
    }
    if (res.media?.scene) {
      if (isActive()) await renderChatMessages(true);
      let url;
      try {
        const img = await api.image({ kind: 'selfie', agent: personaFor(a), scene: res.media.scene }, sessionToken());
        url = await compressImage(img.dataUrl);
        billing.refreshStatus().catch(() => {});
      } catch (err) {
        // Over the daily photo allowance (or no photos on this plan): say so instead of faking a photo.
        const note = err instanceof ApiError && err.status === 402 ? err.message : 'Photo failed to send — try asking again.';
        await appendMessage(agentId, { from: 'sys', text: note });
        if (isActive()) await renderChatMessages(false);
        // Out of today's photos: extra ones are a few credits each.
        if (err instanceof ApiError && err.status === 402 && /credits/.test(err.message) && !TENDER_POSTURES.includes(v.eqPosture[agentId])) {
          billing.openPlansModal(billing.state.status?.plan && billing.state.status.plan !== 'free' ? 'credits' : 'plans', note);
        }
        return;
      }
      const type = res.media.type === 'clip' ? 'clip' : 'photo';
      await appendMessage(agentId, { from: 'them', type, url, text: '' });
      (v.moments[agentId] ||= []).unshift({ type, url, caption: res.media.scene, ts: Date.now() });
      v.moments[agentId] = v.moments[agentId].slice(0, 24);
      saveAppData();
      if (isActive()) await renderChatMessages(false);
    }
  } catch (err) {
    if (event === 'opener') return; // a missed opener just means the user says hi first
    if (err instanceof ApiError && err.code === 'legend_locked') {
      await appendMessage(agentId, { from: 'sys', text: err.message });
      if (isActive()) await renderChatMessages(false);
      const agent = findAgent(agentId);
      if (agent && confirm(`${firstName(agent)} is a Legend. Use a Super Like to unlock them for good?`) && (await unlockLegend(agent))) {
        setTimeout(() => triggerCompanionReply(agentId), 300);
      }
      return;
    }
    if (err instanceof ApiError && err.status === 402) {
      // Free daily allowance used up. Never interrupt a hard moment with a sales screen:
      // if the conversation is emotional, leave a quiet note instead of opening plans.
      const recent = (await getDecryptedMessages(agentId)).filter((m) => m.from === 'me').slice(-4).map((m) => m.text || '');
      const tender = recent.some((t) => DISTRESS_RE.test(t)) || TENDER_POSTURES.includes(v.eqPosture[agentId]);
      // Subscribers only see this past the fair-use ceiling; credits keep the chat going.
      const subscribed = billing.state.status?.plan && billing.state.status.plan !== 'free';
      await appendMessage(agentId, { from: 'sys', text: tender ? `You've reached today's ${subscribed ? 'message limit' : 'free messages'}. ${subscribed ? 'It resets' : 'They reset'} tomorrow.` : err.message });
      if (isActive()) await renderChatMessages(false);
      if (!tender) billing.openPlansModal(subscribed ? 'credits' : 'plans', subscribed ? err.message : null);
      return;
    }
    const text = err instanceof ApiError && err.status !== 500 ? err.message : 'Connection hiccup';
    await appendMessage(agentId, { from: 'err', text });
    if (isActive()) await renderChatMessages(false);
  } finally {
    ui.replyBusy[agentId] = false;
    if (ui.replyAgain[agentId]) {
      delete ui.replyAgain[agentId];
      replyQueue.bump(agentId);
    }
  }
}

const TENDER_POSTURES = ['Calming', 'Empathy', 'Sympathy'];
const TIP_HINT_AFTER = 30; // your messages in one chat before the (one-time) tip hint

/**
 * Once per companion, after a good long run of chatting, a quiet note that tips exist. Never in
 * a hard moment, never for companions whose chats don't unlock (Legends), never once tipped.
 */
async function maybeSuggestTip(a, agentId) {
  const v = getVault();
  if (!v || a.legend || (v.tipHinted ||= {})[agentId] || (v.tiers[agentId] && v.tiers[agentId] !== 'pg')) return;
  if (TENDER_POSTURES.includes(v.eqPosture[agentId])) return;
  const mine = (await getDecryptedMessages(agentId)).filter((m) => m.from === 'me');
  if (mine.length < TIP_HINT_AFTER || mine.slice(-4).some((m) => DISTRESS_RE.test(m.text || ''))) return;
  v.tipHinted[agentId] = Date.now();
  saveAppData();
  await appendMessage(agentId, { from: 'sys', text: `Enjoying ${firstName(a)}? Tap the gold tip button up top to say thanks. Tips from $3 unlock flirtier chats with them.` });
  if (ui.activeChatId === agentId) await renderChatMessages(false);
}

/** Tip the companion in the open chat: choose an amount, then approve the payment in a wallet. */
function tipActiveAgent() {
  const a = findAgent(ui.activeChatId);
  if (!a) return;
  if (a.legend) return showToast(`Tips are off for Legends: chats with ${firstName(a)} stay friendly, so there's nothing to unlock.`);
  const first = firstName(a);
  billing.openTip({
    handle: a.handle,
    name: first,
    onPaid: async ({ usd, tier }) => {
      const v = getVault();
      if (!v) return;
      const unlock = TIP_TIERS.find((x) => x.tier === tier);
      if (tier > Math.max(0, TIERS.indexOf(v.tiers[a.id]))) v.tiers[a.id] = TIERS[tier];
      addBondXp(a.id, Math.min(60, Math.round(usd * 4)));
      v.txs = [{ kind: 'tip', summary: `Tip for ${a.name}`, amount: `$${usd.toFixed(2)}`, time: new Date().toLocaleString() }, ...(v.txs || [])].slice(0, 100);
      saveAppData();
      await appendMessage(a.id, { from: 'sys', text: `💝 You tipped ${first} $${usd.toFixed(2)}${unlock ? ` · ${unlock.label} chats unlocked` : ''}` });
      if (ui.activeChatId === a.id) await renderChatMessages(false);
      await triggerCompanionReply(a.id, '', { event: 'tip' });
    },
  });
}

// ==================== STORIES VIEWER ====================
function openStory(agentId) {
  const a = findAgent(agentId);
  if (!a) return;
  const v = getVault();
  ui.storyAgentId = agentId;
  ui.storyPaused = false;
  ui.storyPct = 0;
  $('storyAvatar').src = a.photo;
  $('storyImg').src = a.photo;
  $('storyName').textContent = a.name;
  $('storyCaption').textContent = v?.activities[a.id] || a.activity;
  $('storyModal').classList.remove('hidden');
  clearInterval(ui.storyTimer);
  ui.storyTimer = setInterval(() => {
    if (ui.storyPaused) return;
    ui.storyPct += 2;
    $('storyProgress').style.width = ui.storyPct + '%';
    if (ui.storyPct >= 100) closeStory();
  }, 100);
}

function toggleStoryPause() {
  ui.storyPaused = !ui.storyPaused;
}
function closeStory() {
  clearInterval(ui.storyTimer);
  $('storyModal').classList.add('hidden');
}

async function replyToStory(e) {
  e.preventDefault();
  const inp = $('storyReplyInput');
  const txt = inp.value.trim();
  if (!txt || !ui.storyAgentId || !ensureVault()) return;
  inp.value = '';
  const aid = ui.storyAgentId;
  const a = findAgent(aid);
  const v = getVault();
  const activity = v.activities[aid] || a.activity;
  if (!v.matches.includes(aid)) v.matches.unshift(aid);
  saveAppData();
  closeStory();
  switchTab('chats');
  await openChatRoom(aid);
  await appendMessage(aid, { from: 'me', text: txt.slice(0, 1000), quote: `Story: ${activity}` });
  if (ui.activeChatId === aid) await renderChatMessages();
  addBondXp(aid, 10);
  replyQueue.bump(aid);
}

// ==================== MEMORY & MOMENTS DRAWER ====================
function openMemoryDrawer() {
  if (!ui.activeChatId) return;
  setMemTab('memory');
  renderMemoryDrawer();
  $('memoryDrawer').classList.remove('hidden');
}

function setMemTab(which) {
  const isMem = which === 'memory';
  $('memPanelMemory').classList.toggle('hidden', !isMem);
  $('memPanelMoments').classList.toggle('hidden', isMem);
  $('memTabBtn').className = `px-3 py-1 rounded-full text-[11px] font-bold ${isMem ? 'bg-coral text-white' : 'text-slate-400'}`;
  $('momTabBtn').className = `px-3 py-1 rounded-full text-[11px] font-bold ${!isMem ? 'bg-coral text-white' : 'text-slate-400'}`;
}

function renderMemoryDrawer() {
  const v = getVault();
  const a = findAgent(ui.activeChatId);
  if (!v || !a) return;
  const xp = v.bonds[a.id]?.xp || 0;
  const bond = getBondInfo(xp);
  $('memBondTitle').textContent = `Lv. ${bond.lv} · ${bond.label}`;
  $('memBondXp').textContent = `${xp} XP`;
  $('memBondBar').style.width = `${Math.max(8, bond.pct)}%`;
  $('memActivity').textContent = `Right now: ${v.activities[a.id] || a.activity}`;
  renderStyleChooser();

  const mems = v.memories[a.id] || [];
  $('memFactsList').innerHTML = mems.length
    ? mems
        .map(
          (m, i) => `
      <div class="bg-white/5 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs">
        <span>${escapeHtml(m)}</span>
        <button onclick="removeMemory(${i})" aria-label="Remove memory" class="text-slate-500 hover:text-rose-400">✕</button>
      </div>`,
        )
        .join('')
    : `<div class="text-[11px] text-slate-500">Things you share get remembered here (encrypted).</div>`;

  const moms = v.moments[a.id] || [];
  $('momentsGrid').innerHTML = moms.length
    ? moms
        .map(
          (m, i) => `
      <div onclick="openMoment(${i})" class="relative aspect-square rounded-xl overflow-hidden cursor-pointer border border-white/10">
        ${imgTag(m.url, a.name, 'w-full h-full object-cover')}
        ${m.type === 'clip' ? '<span class="absolute bottom-1 right-1 px-1 rounded bg-black/70 text-[8px] font-mono">0:04</span>' : ''}
      </div>`,
        )
        .join('')
    : `<div class="col-span-3 text-center py-8 text-xs text-slate-500">Shared photos and clips appear here.</div>`;
}

const STYLE_OPTIONS = [
  ['auto', 'Auto', 'Adapts to how you text and your age if you share it.'],
  ['casual', 'Casual', 'lol, haha, wyd: relaxed and short texts.'],
  ['balanced', 'Balanced', 'Relaxed but easy to read, light slang only.'],
  ['classic', 'Classic', 'Full sentences, no slang or abbreviations.'],
];

function renderStyleChooser() {
  const v = getVault();
  if (!v) return;
  const pref = v.profile?.stylePref || 'auto';
  $('styleChooser').innerHTML = STYLE_OPTIONS.map(
    ([id, label]) => `<button onclick="setTextingStyle('${id}')" class="py-1.5 rounded-xl text-[11px] font-bold ${pref === id ? 'bg-coral text-white' : 'bg-white/5 text-slate-300'}">${label}</button>`,
  ).join('');
  const detected = v.profile?.detectedStyle;
  const hint = STYLE_OPTIONS.find(([id]) => id === pref)[2];
  $('styleHint').textContent = pref === 'auto' && detected === 'classic' ? `${hint} Currently using Classic.` : hint;
}

function setTextingStyle(id) {
  const v = getVault();
  if (!v) return;
  const prof = (v.profile ||= { stylePref: 'auto' });
  prof.stylePref = id;
  // Choosing Auto again lets the companions re-learn your style from scratch.
  if (id === 'auto') prof.detectedStyle = null;
  saveAppData();
  renderStyleChooser();
  showToast(id === 'auto' ? 'Companions will adapt to how you text' : `Texting style: ${STYLE_OPTIONS.find(([k]) => k === id)[1]}`);
}

function addManualMemory(e) {
  e.preventDefault();
  const inp = $('manualMemInput');
  const val = inp.value.trim().slice(0, 160);
  const v = getVault();
  if (!val || !ui.activeChatId || !v) return;
  inp.value = '';
  (v.memories[ui.activeChatId] ||= []).push(val);
  saveAppData();
  renderMemoryDrawer();
}

function removeMemory(idx) {
  const v = getVault();
  if (!v?.memories[ui.activeChatId]) return;
  const [gone] = v.memories[ui.activeChatId].splice(idx, 1);
  if (gone) tombstone(v, 'mem', ui.activeChatId, gone.toLowerCase());
  saveAppData();
  renderMemoryDrawer();
}

function clearActiveMemories() {
  const v = getVault();
  if (!v || !ui.activeChatId) return;
  for (const m of v.memories[ui.activeChatId] || []) tombstone(v, 'mem', ui.activeChatId, m.toLowerCase());
  v.memories[ui.activeChatId] = [];
  saveAppData();
  renderMemoryDrawer();
}

// ==================== TAB 4: STUDIO ====================
const PRESETS = Array.from({ length: 8 }, (_, i) => `/avatars/preset-${i + 1}.svg`);

function initStudioPresets() {
  const cur = $('studioPreviewImg').getAttribute('src');
  $('studioPresets').innerHTML = PRESETS.map(
    (u, i) =>
      `<button type="button" onclick="pickPreset(${i})" aria-label="Avatar preset ${i + 1}" aria-pressed="${cur === u}" class="studio-preset ${cur === u ? 'is-on' : ''}"><img src="${u}" alt="" class="w-full h-full object-cover" /></button>`,
  ).join('');
}
function pickPreset(i) {
  $('studioPreviewImg').src = PRESETS[i];
}
/** A random avatar that isn't the current one. */
function studioSurprise() {
  const cur = PRESETS.indexOf($('studioPreviewImg').getAttribute('src'));
  let i = Math.floor(Math.random() * PRESETS.length);
  if (i === cur) i = (i + 1) % PRESETS.length;
  pickPreset(i);
  buzz(15);
}

function setStudioType(t) {
  ui.studioType = t;
  $('typePoolBtn').classList.toggle('studio-choice-on', t === 'pool');
  $('typePrivBtn').classList.toggle('studio-choice-on', t === 'private');
  studioSync();
}

// ---- Studio 2.0: steps, live card ----
const STUDIO_STEPS = [
  ['Pick their photo', 'The first thing anyone sees on their card.'],
  ['The basics', 'A name, an age and who they are.'],
  ['Their personality', "Describe them like you'd describe a friend."],
  ['Fine-tune their vibe', 'Slide each dial. The middle is balanced.'],
  ['How they text', "Their texting style, what they're into and their days."],
  ['Voice & go live', 'Pick how they sound, then bring them to life.'],
];
ui.studioStep = 0;

function studioGo(i) {
  const n = STUDIO_STEPS.length;
  const step = Math.max(0, Math.min(n - 1, i));
  ui.studioStep = step;
  document.querySelectorAll('#tab-studio .studio-step').forEach((el) => el.classList.toggle('hidden', Number(el.dataset.step) !== step));
  $('studioStepTitle').textContent = STUDIO_STEPS[step][0];
  $('studioStepHint').textContent = STUDIO_STEPS[step][1];
  $('studioStepCount').textContent = `${step + 1} / ${n}`;
  $('studioBars').innerHTML = STUDIO_STEPS.map(
    ([title], k) =>
      `<button type="button" role="tab" aria-selected="${k === step}" aria-label="Step ${k + 1}: ${escapeHtml(title)}" onclick="studioGo(${k})" class="studio-bar ${k === step ? 'is-on' : k < step ? 'is-done' : ''}"></button>`,
  ).join('');
  const showCard = step === 0 || step === n - 1;
  $('studioCardWrap').classList.toggle('hidden', !showCard);
  $('studioCard').classList.toggle('is-final', step === n - 1);
  $('studioMini').classList.toggle('hidden', showCard);
  $('studioBack').classList.toggle('hidden', step === 0);
  $('studioNext').classList.toggle('hidden', step === n - 1);
  $('deployBtn').classList.toggle('hidden', step !== n - 1);
  studioSync();
}

function studioStep(d) {
  if (d > 0 && ui.studioStep === 1) {
    if (!$('stName').value.trim()) return showToast('Give them a name first');
    const age = Number($('stAge').value);
    if (!Number.isFinite(age) || age < 18) return showToast('Companions must be adults (18+)');
  }
  studioGo(ui.studioStep + d);
  $('tab-studio').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function studioGender(g) {
  $('stGender').value = g === 'Male' ? 'Male' : 'Female';
  // The AI portrait follows along, so a generated face matches.
  $('fgGender').value = g === 'Male' ? 'Man' : 'Woman';
  renderStudioVoices();
  studioSync();
}

function studioAge(d) {
  const cur = Number($('stAge').value) || 24;
  $('stAge').value = Math.max(18, Math.min(99, Math.round(cur) + d));
  studioSync();
}

function studioHandleEdited() {
  ui.handleTouched = true;
}

const studioInterests = () =>
  $('stInterests')
    .value.split(',')
    .map((x) => x.trim())
    .filter(Boolean);

const INTEREST_IDEAS = ['music', 'travel', 'coffee', 'gaming', 'fitness', 'cooking', 'books', 'movies', 'art', 'hiking', 'dancing', 'tech', 'fashion', 'photography', 'pets', 'football'];

function toggleStudioInterest(tag) {
  const list = studioInterests();
  const has = list.some((x) => x.toLowerCase() === tag);
  const next = has ? list.filter((x) => x.toLowerCase() !== tag) : [...list, tag].slice(0, PERSONA_LIMITS.interests);
  $('stInterests').value = next.join(', ');
  studioSync();
}

/** Keeps the live card, the compact preview, the handle and the Create button in step with the form. */
function studioSync() {
  if (!$('studioCard')) return;
  const name = $('stName').value.trim() || 'Your companion';
  const first = name.split(/\s+/)[0];
  const age = Number($('stAge').value);
  const ageText = Number.isFinite(age) && age >= 18 ? String(Math.round(age)) : '';
  const male = $('stGender').value === 'Male';
  if (!ui.handleTouched) {
    const auto = normalizeHandle(name).replace(/[^a-z0-9_]/g, '').slice(0, 31);
    $('stHandle').value = '@' + (auto.length >= 2 ? auto : 'companion');
  }
  $('studioCardName').textContent = first;
  $('studioCardAge').textContent = ageText;
  $('studioCardSub').textContent = `Your companion · ${male ? 'Man' : 'Woman'}`;
  $('studioCardBio').textContent = $('stBio').value.trim();
  const tags = studioInterests().slice(0, 4);
  $('studioCardTags').innerHTML = tags.map((t) => `<span class="px-2 py-0.5 rounded-full bg-white/15 backdrop-blur text-[10.5px] font-bold text-white">${escapeHtml(t)}</span>`).join('');
  $('studioCardMode').textContent = ui.studioType === 'private' ? '🔒 Private' : '💘 In my deck';
  $('studioMiniName').textContent = ageText ? `${first}, ${ageText}` : first;
  $('studioMiniSub').textContent = tags.length ? tags.join(' · ') : 'Live preview';
  $('studioCtaName').textContent = first;
  $('stGenderF').classList.toggle('studio-choice-on', !male);
  $('stGenderM').classList.toggle('studio-choice-on', male);
  const chosen = new Set(studioInterests().map((x) => x.toLowerCase()));
  $('studioInterestChips').innerHTML = INTEREST_IDEAS.map((t) => `<button type="button" onclick="toggleStudioInterest('${t}')" aria-pressed="${chosen.has(t)}" class="${chip(chosen.has(t))}">${chosen.has(t) ? '✓ ' : '+ '}${t}</button>`).join('');
}

/** The mini preview copies the main photo whenever it changes (preset, upload or AI portrait). */
function watchStudioPhoto() {
  const img = $('studioPreviewImg');
  const sync = () => {
    $('studioMiniImg').src = img.src;
    initStudioPresets();
  };
  new MutationObserver(sync).observe(img, { attributes: true, attributeFilter: ['src'] });
  sync();
}

function toggleFaceGen() {
  $('aiFacePanel').classList.toggle('hidden');
}

function handleStudioUpload(e) {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (!f.type.startsWith('image/') || f.size > 8 * 1024 * 1024) return showToast('Pick an image under 8 MB');
  const ok = confirm(
    'Only upload artwork you own or have rights to. Do not upload photos of real people — companions can be used for romantic conversations, and using someone\'s likeness without consent is not allowed.\n\nContinue?',
  );
  if (!ok) return;
  const r = new FileReader();
  r.onload = async () => {
    try {
      $('studioPreviewImg').src = await compressImage(r.result, 512);
    } catch {
      showToast('Could not read that image');
    }
  };
  r.readAsDataURL(f);
}

async function generateStudioFace() {
  const btn = $('fgBtn');
  btn.textContent = 'Generating...';
  btn.disabled = true;
  try {
    const { dataUrl } = await api.image({
      kind: 'portrait',
      fields: {
        gender: $('fgGender').value,
        age: $('fgAge').value,
        hair: $('fgHair').value,
        eyes: $('fgEyes').value,
        style: $('fgStyle').value,
        light: $('fgLight').value,
      },
    }, sessionToken());
    $('studioPreviewImg').src = await compressImage(dataUrl, 512);
    showToast('Portrait generated');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : 'Image generation failed');
  } finally {
    btn.textContent = 'Generate Illustrated Portrait';
    btn.disabled = false;
  }
}

// ---- Personality form ----
const studio = {
  traits: Object.fromEntries(TRAITS.map((t) => [t.id, 0])),
  style: Object.fromEntries(Object.entries(STYLE_CHOICES).map(([k, d]) => [k, d.options[0][0]])),
  voice: 'warm',
};

const BIO_PROMPTS = [
  ['How they talk', ' They talk in a way that '],
  ['Makes them laugh', ' They laugh hardest at '],
  ['Cares about', ' What they care about most is '],
  ['A quirk', ' A quirk of theirs: '],
  ['Shows they care', ' They show they care by '],
  ['Pet peeve', ' A pet peeve: '],
];

const chip = (on, extra = '') =>
  `px-3 py-1.5 rounded-full text-[11px] font-bold border transition ${on ? 'bg-coral border-coral text-white shadow-md shadow-coral/30' : 'bg-white/5 border-white/10 text-slate-300'} ${extra}`;

const TRAIT_ICONS = { energy: '⚡', warmth: '🤗', humour: '😄', flirt: '😏', confidence: '💪', depth: '🌊', directness: '🎯', curiosity: '🔍', expressive: '🎭' };
/** Where a dial sits, in words: "Balanced", or the end it leans to with one or two dots. */
const traitWord = (t, v) => (v === 0 ? 'Balanced' : `${v < 0 ? t.lo : t.hi} ${Math.abs(v) === 2 ? '●●' : '●'}`);
const traitFill = (v) => `${((v + 2) / 4) * 100}%`;

/** One-tap starting points for the dials. Anything not listed is balanced. */
const STUDIO_VIBES = {
  '🍯 Sweet': { warmth: 2, humour: 1, depth: 1, directness: -1, curiosity: 1 },
  '🎉 Playful': { energy: 2, humour: 2, flirt: 1, confidence: 1, expressive: 1 },
  '🌙 Mysterious': { energy: -1, warmth: -1, depth: 2, expressive: -1, curiosity: 1, confidence: 1 },
  '🔥 Bold': { confidence: 2, directness: 2, energy: 1, flirt: 1 },
  '☕ Chill': { energy: -2, humour: 1, directness: -1, expressive: -1 },
};

function studioVibe(name) {
  const v = STUDIO_VIBES[name];
  if (!v) return;
  for (const t of TRAITS) studio.traits[t.id] = v[t.id] || 0;
  renderStudioForm();
  showToast(`${name.split(' ').slice(1).join(' ')} vibe set. Adjust any dial you like`);
}

function renderStudioForm() {
  $('stBioPrompts').innerHTML = BIO_PROMPTS.map(([label], i) => `<button type="button" onclick="addBioPrompt(${i})" class="${chip(false)}">+ ${label}</button>`).join('');
  $('studioVibes').innerHTML = Object.keys(STUDIO_VIBES).map((name) => `<button type="button" onclick="studioVibe('${name}')" class="${chip(false)}">${name}</button>`).join('');
  $('stTraits').innerHTML = TRAITS.map(
    (t) => `<div class="studio-trait">
      <div class="flex items-center justify-between gap-2 mb-2">
        <span class="text-[13px] font-extrabold">${TRAIT_ICONS[t.id] || '✦'} ${t.label}</span>
        <span id="traitWord-${t.id}" class="px-2 py-0.5 rounded-full bg-coral/15 text-[10.5px] font-bold text-pink-200">${traitWord(t, studio.traits[t.id])}</span>
      </div>
      <input type="range" min="-2" max="2" step="1" value="${studio.traits[t.id]}" oninput="setTrait('${t.id}', this.value)" aria-label="${t.label}: ${t.lo} to ${t.hi}" class="trait-dial w-full" style="--fill:${traitFill(studio.traits[t.id])}" />
      <div class="flex justify-between text-[10px] text-slate-500 mt-1"><span>${t.lo}</span><span>${t.hi}</span></div>
    </div>`,
  ).join('');
  renderStudioStyles();
  renderStudioVoices();
  updateBioCount();
}

function renderStudioStyles() {
  $('stStyles').innerHTML = Object.entries(STYLE_CHOICES)
    .map(
      ([k, d]) => `<div class="space-y-1.5">
      <div class="studio-label">${d.label}</div>
      <div class="flex flex-wrap gap-1.5">${d.options.map(([id, label]) => `<button type="button" onclick="setStudioChoice('${k}','${id}')" class="${chip(studio.style[k] === id)}">${label}</button>`).join('')}</div>
    </div>`,
    )
    .join('');
}

function renderStudioVoices() {
  const list = STUDIO_VOICES[$('stGender').value === 'Male' ? 'Male' : 'Female'];
  if (!list.some(([id]) => id === studio.voice)) studio.voice = list[0][0];
  $('stVoices').innerHTML = list
    .map(
      ([id, label, , desc]) =>
        `<button type="button" onclick="pickVoice('${id}')" aria-pressed="${studio.voice === id}" class="studio-choice ${studio.voice === id ? 'studio-choice-on' : ''}"><span class="block text-[13px]">${studio.voice === id ? '🔊' : '🎙️'} ${label}</span><span class="block text-[10px] font-medium opacity-75 mt-0.5 leading-snug line-clamp-2">${desc.charAt(0).toUpperCase() + desc.slice(1)}</span></button>`,
    )
    .join('');
}

function setTrait(id, value) {
  if (!(id in studio.traits)) return;
  const v = (studio.traits[id] = Math.max(-2, Math.min(2, Math.round(Number(value)) || 0)));
  const t = TRAITS.find((x) => x.id === id);
  const word = $(`traitWord-${id}`);
  if (word && t) word.textContent = traitWord(t, v);
  const dial = document.querySelector(`#stTraits input[oninput*="'${id}'"]`);
  if (dial) dial.style.setProperty('--fill', traitFill(v));
}

function setStudioChoice(k, id) {
  if (STYLE_CHOICES[k]?.options.some(([o]) => o === id)) studio.style[k] = id;
  renderStudioStyles();
}

function pickVoice(id) {
  studio.voice = id;
  renderStudioVoices();
}

function addBioPrompt(i) {
  const el = $('stBio');
  const p = BIO_PROMPTS[i];
  if (!p) return;
  el.value = (el.value.trimEnd() + p[1]).slice(0, PERSONA_LIMITS.description);
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
  updateBioCount();
}

function updateBioCount() {
  $('stBioCount').textContent = `${$('stBio').value.length}/${PERSONA_LIMITS.description}`;
}

async function improveStudioBio() {
  const btn = $('improveBtn');
  const draft = $('stBio').value.trim();
  if (draft.length < 3) return showToast('Write a few words about their personality first');
  btn.disabled = true;
  btn.textContent = 'Improving…';
  try {
    const { description } = await api.chat(
      { mode: 'improve', description: draft, name: $('stName').value.trim(), gender: $('stGender').value, age: Number($('stAge').value) },
      sessionToken(),
    );
    if (description) {
      ui.bioBefore = draft;
      $('stBio').value = description.slice(0, PERSONA_LIMITS.description);
      updateBioCount();
      showToast('Rewritten — edit anything you like');
    }
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : 'Could not improve it right now');
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Improve with AI';
  }
}

async function deployAgent() {
  const v = getVault();
  if (!v || !sessionToken() || v.kind === 'guest') {
    showToast('Sign in to create a companion');
    return openWalletModal();
  }
  if (v.deployedAgents.length >= MAX_COMPANIONS) return showToast(`You can have up to ${MAX_COMPANIONS} companions — remove one to make room`);

  const name = $('stName').value.trim().slice(0, 40) || 'Nadia';
  const handle = normalizeHandle($('stHandle').value || name);
  if (!HANDLE_RE.test(handle)) return showToast('Handle: 2–31 chars, lowercase letters, numbers or _');
  if (HOUSE_AGENTS.some((a) => a.handle === handle) || v.deployedAgents.some((a) => a.handle === handle)) {
    return showToast('That handle is taken');
  }
  const age = Number($('stAge').value);
  if (!Number.isFinite(age) || age < 18) return showToast('Companions must be adults (18+)');
  const gender = $('stGender').value === 'Male' ? 'Male' : 'Female';
  const persona = cleanPersona(
    {
      traits: studio.traits,
      style: studio.style,
      interests: $('stInterests').value.split(','),
      life: $('stLife').value,
      voice: { id: studio.voice, accent: $('stAccent').value },
    },
    gender,
  );
  const cost = billing.state.rates.deploy || DEPLOY_CREDITS;
  if (!confirm(`Create ${name} for ${cost} credits?`)) return;

  const btn = $('deployBtn');
  btn.disabled = true;
  try {
    await api.billing({ action: 'deploy' }, sessionToken());
  } catch (err) {
    btn.disabled = false;
    if (err instanceof ApiError && err.status === 402) {
      return billing.openPlansModal('credits', `Creating a companion costs ${cost} credits. Top up to continue.`);
    }
    return showToast(err instanceof ApiError ? err.message : 'Could not create the companion — try again');
  }
  btn.disabled = false;

  const isPrivate = ui.studioType === 'private';
  v.deployedAgents.unshift({
    id: handle,
    handle,
    name,
    age: Math.min(99, Math.round(age)),
    gender,
    photo: $('studioPreviewImg').src,
    bio: $('stBio').value.trim().slice(0, PERSONA_LIMITS.description),
    persona,
    isPrivate,
    activity: 'Just arrived and settling in',
    deployedAt: Date.now(),
  });
  v.txs = [{ kind: 'deploy', summary: `Created ${name}`, amount: `${cost} credits`, time: new Date().toLocaleString() }, ...(v.txs || [])].slice(0, 100);
  if (v.syncDel?.agents) v.syncDel.agents = v.syncDel.agents.filter((x) => x !== handle);
  if (!isPrivate) ui.deckOrder.unshift(handle);
  saveAppData();
  billing.refreshStatus().catch(() => {});
  updateHeaderUI();
  renderDeployedAgents();
  renderCard();
  showToast(`${name} is ready to chat (${v.deployedAgents.length}/${MAX_COMPANIONS})`);
  $('myDeployedList').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderDeployedAgents() {
  const v = getVault();
  const el = $('myDeployedList');
  if (!v || !v.deployedAgents.length) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML =
    `<div class="flex items-center justify-between px-1 pt-1"><div class="studio-label">Your companions</div><div class="text-[10px] font-bold text-slate-400">${v.deployedAgents.length}/${MAX_COMPANIONS}</div></div>` +
    v.deployedAgents
      .map(
        (a) => `
    <div class="glass rounded-[22px] p-2.5 pr-3 flex items-center justify-between gap-2">
      <div class="flex items-center gap-3 min-w-0">
        ${imgTag(a.photo, a.name, 'w-14 h-14 rounded-2xl object-cover shrink-0 bg-surface')}
        <div class="min-w-0">
          <div class="text-sm font-extrabold truncate">${escapeHtml(a.name)} <span class="font-medium text-slate-400">${Number(a.age) || ''}</span></div>
          <div class="text-[10px] font-mono text-slate-400 truncate">@${escapeHtml(a.handle)}</div>
          <span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold ${a.isPrivate ? 'bg-violetGlow/20 text-violet-200' : 'bg-coral/15 text-pink-200'}">${a.isPrivate ? '🔒 PRIVATE' : '💘 IN DECK'}</span>
        </div>
      </div>
      <div class="flex gap-1.5 shrink-0">
        <button onclick="removeCustomAgent('${a.id}')" class="px-2.5 py-1.5 rounded-xl glass-light text-[10px] font-bold">Remove</button>
        <button onclick="switchTab('chats'); openChatRoom('${a.id}')" class="px-3 py-1.5 rounded-xl bg-coral text-[10px] font-extrabold text-white shadow-md shadow-coral/30">Chat</button>
      </div>
    </div>`,
      )
      .join('');
}

function removeCustomAgent(id) {
  const v = getVault();
  const a = v?.deployedAgents.find((x) => x.id === id);
  if (!a) return;
  if (!confirm(`Remove ${a.name}? Your chat with them is deleted too. Credits aren't refunded.`)) return;
  v.deployedAgents = v.deployedAgents.filter((x) => x.id !== id);
  v.matches = v.matches.filter((m) => m !== id);
  delete v.encryptedChats[id];
  delete v.memories[id];
  delete ui.decryptedCache[id];
  const del = (v.syncDel ||= { mem: {}, msg: {} });
  del.agents = [...new Set([...(del.agents || []), id])].slice(-100);
  ui.deckOrder = ui.deckOrder.filter((h) => h !== a.handle);
  saveAppData();
  updateHeaderUI();
  renderDeployedAgents();
  renderMatches();
  renderCard();
}

// ==================== AGE GATE ====================
function confirmAge() {
  storage.set(AGE_KEY, '1');
  $('ageGate').classList.add('hidden');
  if (!prefs().done) openProfileSetup(true);
}

// ==================== GLOBALS FOR INLINE HANDLERS ====================
Object.assign(window, billing.globals);
Object.assign(window, {
  closeModal,
  openWalletModal,
  connectWallet: connectWalletUI,
  connectEvmWallet: () => connectEvmWallet(),
  disconnectWallet: disconnectWalletUI,
  signInWithWallet: () => signInWithWallet(),
  activateGuestMode,
  switchTab,
  setGenderFilter,
  shuffleDeck,
  rewindCard,
  triggerSwipe,
  openTipFromCard,
  superLikeCard,
  toggleInterest,
  renderInterestChips,
  openProfileSetup: () => openProfileSetup(false),
  setProfileShow,
  setProfilePace,
  saveProfileSetup,
  showLikedYou,
  setSpace,
  openBrowse,
  setBrowseTab,
  renderBrowse,
  toggleFollow,
  shareAgent,
  openFromBrowse,
  openIntroModal,
  toggleIntro,
  openCreatorModal,
  openReportModal,
  submitReport,
  joinCreatorList,
  leaveCreatorList,
  togglePush,
  syncTurnOn,
  syncUnlock,
  syncUnlockWallet,
  syncNowUI,
  syncTurnOff,
  copyRecoveryCode,
  syncCodeSaved,
  pushPromptYes,
  pushPromptNo,
  renderStudioVoices,
  studioGo,
  studioStep,
  studioGender,
  studioAge,
  studioSurprise,
  studioSync,
  studioVibe,
  studioHandleEdited,
  toggleStudioInterest,
  setStudioChoice,
  setTrait,
  pickVoice,
  addBioPrompt,
  improveStudioBio,
  updateBioCount,
  removeCustomAgent,
  openChatRoom,
  closeChatRoom,
  openE2eeModal,
  rotateE2eeKey,
  burnSession,
  openMemoryDrawer,
  setMemTab,
  addManualMemory,
  removeMemory,
  clearActiveMemories,
  tipActiveAgent,
  requestPhotoPrompt,
  startVoiceNote,
  startVoiceCall,
  endVoiceCall: () => calls.endCall('hangup'),
  toggleCallMute: () => calls.toggleMute(),
  cancelVoiceNote,
  sendVoiceNote,
  sendHumanChatMessage,
  chatTyping,
  setReplyQuote,
  clearReplyQuote,
  setReaction,
  replyFromMenu,
  copyMessage,
  setTextingStyle,
  playVoiceNote,
  toggleTranscript,
  openMessageMedia,
  openMoment,
  retryLastTurn,
  openStory,
  closeStory,
  toggleStoryPause,
  replyToStory,
  setStudioType,
  toggleFaceGen,
  handleStudioUpload,
  generateStudioFace,
  pickPreset,
  deployAgent,
  confirmAge,
});

// ==================== BOOT ====================
const ID_PARAM_RE = /^[a-z0-9_]{2,31}$/;

/** Pulls synced changes and delivered "text me first" messages. */
async function catchUp() {
  checkMatches();
  if (!getVault() || !ui.keys) return;
  const n = await nudges.processInbox().catch(() => 0);
  if (n) onNewNudges();
  if (sync.enabled()) sync.syncNow().catch(() => {});
}

(async function boot() {
  if (storage.get(AGE_KEY) !== '1') $('ageGate').classList.remove('hidden');
  loadAppData();
  await ensureE2eeKey();
  initStudioPresets();
  renderStudioForm();
  watchStudioPhoto();
  studioGo(0);
  if (prefs().show && prefs().show !== 'all') ui.genderFilter = prefs().show;
  initDrag();
  initMessageGestures();
  updateHeaderUI();
  renderCard();
  if (!storage.persistent) showToast('Private browsing: nothing will be saved after you close this tab');

  billing.ensureAccount().then(() => billing.refreshStatus()).then(applyPrices).catch(() => {});
  chain.onWalletChange(onWalletChanged);
  api.health().then((h) => {
    ui.health = h;
  });
  chain.connectWallet({ silent: true }).catch(() => {});

  // Opened from a notification (?chat=<companion>).
  const want = new URLSearchParams(location.search).get('chat');
  if (want) history.replaceState(null, '', location.pathname);

  // Spaces: restore the last one, then follow a profile link (/@handle → /?u=handle[&ref=code]).
  setSpace(storage.get(SPACE_KEY) || 'companions', { quiet: true });
  const qs = new URLSearchParams(location.search);
  const linkRef = cleanRef(qs.get('ref'));
  if (linkRef && !storage.get(REF_KEY)) storage.set(REF_KEY, linkRef); // first touch wins
  const linkTo = normalizeHandle(qs.get('u') || '');
  if (qs.has('u') || qs.has('ref')) history.replaceState(null, '', location.pathname);
  if (linkTo && HANDLE_RE.test(linkTo)) setTimeout(() => jumpToAgent(linkTo), 0);
  reportRefSignup();

  if (sessionToken()) {
    nudges.refreshDeviceKey().catch(() => {});
    if (sync.enabled()) sync.start();
  }
  await catchUp();
  if (want && ID_PARAM_RE.test(want) && findAgent(want)) {
    switchTab('chats');
    openChatRoom(want);
  }

  navigator.serviceWorker?.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.type === 'nudge') catchUp();
    if (d.type === 'open-chat' && ID_PARAM_RE.test(String(d.agent))) {
      catchUp().then(() => {
        if (findAgent(d.agent)) {
          switchTab('chats');
          openChatRoom(d.agent);
        }
      });
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') catchUp();
  });

  document.querySelectorAll('.g-filter').forEach((b) => b.dataset.g === ui.genderFilter && setGenderFilter(ui.genderFilter));
  if (storage.get(AGE_KEY) === '1' && !prefs().done) openProfileSetup(true);
  checkMatches();
  renderLikedYou();
  setInterval(checkGuestExpiry, 15000);
  setInterval(checkMatches, 20000);
})();
