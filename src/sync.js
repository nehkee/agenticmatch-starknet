// End-to-end encrypted sync of a signed-in account across devices.
//
// Records (all sealed with the account's chat key before upload, record ids are HMACs):
//   "agent:<id>"  one per companion: messages + memories, bond, moments, activity...
//   "profile"     the user's own profile, settings and created companions
// Merging is conflict-friendly: messages are a union by id (tombstones for deletions), memories a
// union minus removed ones, bonds take the max, everything else last-writer-wins.
import { api } from './lib/api.js';
import * as K from './keys.js';
import { cleanPersona } from './lib/persona.js';

const ID_RE = /^[a-z0-9_]{2,31}$/;

const MAX_RECORD_CHARS = 1_000_000; // plaintext; sealed+base64 stays under the server's 1.5 MB
const enc = new TextEncoder();

const sha = async (s) => K.b64(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** Server account id of a signed-in session token (mirrors server/billing.js sessionAccountId). */
export function accountIdFromSession(token) {
  try {
    const p = JSON.parse(atob(String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
    if (p.chainId === 'evm') return `evm:${p.address}`;
    if (p.chainId === 'google') return `g:${p.address}`;
    if (BigInt(p.chainId) === 0x534e5f4d41494en) return `sn:${p.address}`;
    return `sn-test:${p.address}`;
  } catch {
    return null;
  }
}

export function createSync(deps) {
  // deps: { getVault, sessionToken, getKeys, getMessages(agentId), replaceMessages(agentId, list),
  //         saveAppData, onMerged(), showToast }
  let timer = null;
  let running = null;
  let pullTimer = null;

  const st = (v) => (v.sync ||= { enabled: false, cursor: 0, revs: {}, hashes: {} });
  const enabled = () => {
    const v = deps.getVault();
    return Boolean(v && v.sync?.enabled && deps.sessionToken() && deps.getKeys());
  };

  // ------------------------------------------------------------ building records

  function agentIds(v) {
    return [...new Set([...v.matches, ...Object.keys(v.encryptedChats || {}), ...Object.keys(v.memories || {})])];
  }

  async function agentRecord(v, id) {
    // Error notes stay on the device they happened on.
    const messages = (await deps.getMessages(id)).filter((m) => m.from !== 'err').map((m) => ({ ...m }));
    const meta = {
      matched: v.matches.includes(id),
      memories: v.memories[id] || [],
      memDel: v.syncDel?.mem?.[id] || [],
      msgDel: v.syncDel?.msg?.[id] || [],
      bond: v.bonds[id]?.xp || 0,
      tier: v.tiers[id] || null,
      posture: v.eqPosture[id] || null,
      activity: v.activities[id] || null,
      activityAt: v.activityAt?.[id] || 0,
      moments: v.moments[id] || [],
    };
    let rec = { t: `agent:${id}`, messages, meta };
    // Too big (mostly photos): drop the oldest pictures from the synced copy, keep the words.
    let json = JSON.stringify(rec);
    for (let i = 0; json.length > MAX_RECORD_CHARS && i < messages.length; i++) {
      if (messages[i].url) messages[i] = { ...messages[i], url: null };
      if (i % 5 === 4) json = JSON.stringify(rec);
    }
    while (json.length > MAX_RECORD_CHARS && meta.moments.length) {
      meta.moments = meta.moments.slice(0, -1);
      json = JSON.stringify(rec);
    }
    if (json.length > MAX_RECORD_CHARS) {
      rec = { ...rec, messages: messages.slice(-500) };
      json = JSON.stringify(rec);
    }
    return json;
  }

  function profileRecord(v) {
    return JSON.stringify({
      t: 'profile',
      at: st(v).profileAt || 0,
      human: v.human || null,
      profile: v.profile || null,
      deployedAgents: v.deployedAgents || [],
      agentDel: v.syncDel?.agents || [],
    });
  }

  // ------------------------------------------------------------ merging

  async function mergeAgent(v, id, remote) {
    const meta = remote.meta || {};
    const del = (v.syncDel ||= { mem: {}, msg: {} });
    // Tombstones first, so a deletion on any device sticks.
    const msgDel = new Set([...(del.msg[id] || []), ...(meta.msgDel || [])]);
    del.msg[id] = [...msgDel].slice(-300);
    const local = await deps.getMessages(id);
    const byId = new Map(local.map((m) => [m.id, m]));
    let changed = false;
    for (const m of Array.isArray(remote.messages) ? remote.messages : []) {
      if (!m || typeof m.id !== 'string' || msgDel.has(m.id)) continue;
      const clean = sanitizeMessage(m);
      if (!clean) continue;
      const mine = byId.get(m.id);
      if (!mine) {
        byId.set(m.id, clean);
        changed = true;
      } else if ((clean.u || clean.ts || 0) > (mine.u || mine.ts || 0)) {
        // Keep what only this device has: a photo stripped from the synced copy for size, a voice clip.
        byId.set(m.id, { ...clean, url: clean.url || mine.url, audioId: mine.audioId });
        changed = true;
      }
    }
    for (const mid of msgDel) if (byId.delete(mid)) changed = true;
    if (changed) await deps.replaceMessages(id, [...byId.values()].sort((a, b) => (a.ts || 0) - (b.ts || 0)));

    if (meta.matched && !v.matches.includes(id)) v.matches.push(id);
    const memDel = new Set([...(del.mem[id] || []), ...(meta.memDel || [])].map((s) => String(s).toLowerCase()));
    del.mem[id] = [...memDel].slice(-300);
    const mems = [...(v.memories[id] || [])];
    for (const f of Array.isArray(meta.memories) ? meta.memories : []) {
      if (typeof f === 'string' && f.length <= 300 && !mems.some((x) => x.toLowerCase() === f.toLowerCase())) mems.push(f);
    }
    v.memories[id] = mems.filter((f) => !memDel.has(f.toLowerCase())).slice(-80);
    if (Number(meta.bond) > (v.bonds[id]?.xp || 0)) v.bonds[id] = { xp: Math.min(1e6, Number(meta.bond)) };
    if (!v.tiers[id] && typeof meta.tier === 'string') v.tiers[id] = meta.tier;
    if (Number(meta.activityAt) > (v.activityAt?.[id] || 0)) {
      (v.activityAt ||= {})[id] = Number(meta.activityAt);
      if (typeof meta.activity === 'string') v.activities[id] = meta.activity.slice(0, 160);
      if (typeof meta.posture === 'string') v.eqPosture[id] = meta.posture.slice(0, 30);
    }
    const moments = [...(v.moments[id] || [])];
    for (const m of Array.isArray(meta.moments) ? meta.moments : []) {
      if (m && !moments.some((x) => x.ts === m.ts)) moments.push({ type: m.type === 'clip' ? 'clip' : 'photo', url: safeImg(m.url), caption: String(m.caption || '').slice(0, 300), ts: Number(m.ts) || 0 });
    }
    v.moments[id] = moments.filter((m) => m.url).sort((a, b) => b.ts - a.ts).slice(0, 24);
  }

  function mergeProfile(v, remote) {
    const s = st(v);
    if (!(Number(remote.at) > (s.profileAt || 0))) return;
    s.profileAt = Number(remote.at);
    if (remote.human && typeof remote.human === 'object') v.human = { name: String(remote.human.name || '').slice(0, 40), vibe: String(remote.human.vibe || '').slice(0, 200), registeredAt: remote.human.registeredAt };
    if (remote.profile && typeof remote.profile === 'object') {
      const p = remote.profile;
      v.profile = {
        ...(v.profile || {}),
        stylePref: ['auto', 'casual', 'balanced', 'classic'].includes(p.stylePref) ? p.stylePref : 'auto',
        detectedStyle: ['casual', 'classic'].includes(p.detectedStyle) ? p.detectedStyle : null,
        age: Number.isInteger(p.age) && p.age >= 13 && p.age <= 110 ? p.age : v.profile?.age ?? null,
        nudges: p.nudges !== false,
      };
    }
    // Companions removed on any device stay removed.
    const del = (v.syncDel ||= { mem: {}, msg: {} });
    const gone = new Set([...(del.agents || []), ...(Array.isArray(remote.agentDel) ? remote.agentDel : [])].filter((x) => ID_RE.test(String(x))));
    del.agents = [...gone].slice(-100);
    if (gone.size) v.deployedAgents = v.deployedAgents.filter((a) => !gone.has(a.id));
    if (Array.isArray(remote.deployedAgents)) {
      const ids = new Set([...v.deployedAgents.map((a) => a.id), ...gone]);
      for (const a of remote.deployedAgents) {
        const clean = sanitizeAgent(a);
        if (clean && !ids.has(clean.id) && v.deployedAgents.length < 20) v.deployedAgents.push(clean);
      }
    }
  }

  // ------------------------------------------------------------ push / pull

  async function pull() {
    const v = deps.getVault();
    const keys = deps.getKeys();
    const s = st(v);
    let more = true;
    let merged = false;
    while (more) {
      const res = await api.sync({ action: 'pull', since: s.cursor || 0 }, deps.sessionToken());
      for (const r of res.records) {
        s.cursor = Math.max(s.cursor || 0, r.rev);
        let rec;
        try {
          rec = JSON.parse(await K.openText(keys.aes, r.d, r.k));
        } catch {
          continue; // not ours / corrupted: never trust it
        }
        if ((await K.recordId(keys, rec.t)) !== r.k) continue;
        s.revs[r.k] = r.rev;
        if (rec.t === 'profile') mergeProfile(v, rec);
        else if (typeof rec.t === 'string' && rec.t.startsWith('agent:') && ID_RE.test(rec.t.slice(6))) await mergeAgent(v, rec.t.slice(6), rec);
        merged = true;
      }
      more = res.more && res.records.length > 0;
    }
    deps.saveAppData({ fromSync: true });
    if (merged) deps.onMerged();
    return merged;
  }

  async function push() {
    const v = deps.getVault();
    const keys = deps.getKeys();
    const s = st(v);
    const items = [];
    const labels = ['profile', ...agentIds(v).map((id) => `agent:${id}`)];
    for (const label of labels) {
      let json = label === 'profile' ? profileRecord(v) : await agentRecord(v, label.slice(6));
      const k = await K.recordId(keys, label);
      let h = await sha(json);
      if (s.hashes[k] === h) continue;
      if (label === 'profile') {
        // The profile changed on this device: it wins over older copies elsewhere.
        s.profileAt = Date.now();
        json = profileRecord(v);
        h = await sha(json);
      }
      items.push({ k, h, d: await K.seal(keys.aes, json, k), b: s.revs[k] || 0 });
    }
    let conflict = false;
    // Small batches keep each request under the size limit.
    for (let i = 0; i < items.length; ) {
      const batch = [];
      let size = 0;
      while (i < items.length && (batch.length === 0 || size + items[i].d.length < 3_000_000) && batch.length < 20) {
        size += items[i].d.length;
        batch.push(items[i++]);
      }
      const { results } = await api.sync({ action: 'put', records: batch.map(({ k, d, b }) => ({ k, d, b })) }, deps.sessionToken());
      for (const r of results) {
        const it = batch.find((x) => x.k === r.k);
        if (r.conflict) conflict = true;
        else {
          s.revs[r.k] = r.rev;
          s.hashes[r.k] = it.h;
        }
      }
    }
    deps.saveAppData({ fromSync: true });
    return conflict;
  }

  /** Pull, merge, push (and once more if another device wrote at the same time). */
  async function syncNow() {
    if (!enabled()) return;
    if (running) return running;
    running = (async () => {
      try {
        await pull();
        if (await push()) {
          await pull();
          await push();
        }
      } catch (err) {
        if (err?.status !== 401) console.warn('sync failed', err?.message);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /** Called after local changes; batches them into one sync a few seconds later. */
  function schedule() {
    if (!enabled()) return;
    clearTimeout(timer);
    timer = setTimeout(syncNow, 4000);
  }

  function start() {
    clearInterval(pullTimer);
    pullTimer = setInterval(() => document.visibilityState === 'visible' && syncNow(), 60_000);
    syncNow();
  }

  // ------------------------------------------------------------ setup & unlock

  /** What the server holds for this account: { keys: [{kind}], hasRecovery, hasWallet }. */
  async function remoteKeys() {
    const { keys } = await api.sync({ action: 'keys' }, deps.sessionToken());
    return { keys, recovery: keys.find((k) => k.kind === 'recovery')?.wrapped, wallet: keys.find((k) => k.kind === 'wallet')?.wrapped };
  }

  /**
   * First device: uploads wrapped copies of this device's key and turns sync on.
   * `walletSignature` (bytes) is optional. Returns the recovery code to show the user once.
   */
  async function enableFirstDevice({ accountId, walletSignature }) {
    const v = deps.getVault();
    const keys = deps.getKeys();
    const code = K.newRecoveryCode();
    const added = await api.sync({ action: 'add-key', kind: 'recovery', wrapped: await K.wrapWithCode(keys, code, accountId) }, deps.sessionToken());
    if (!added.added) throw new Error('This account already has sync set up on another device — unlock it instead');
    if (walletSignature) {
      await api.sync({ action: 'add-key', kind: 'wallet', wrapped: await K.wrapWithSignature(keys, walletSignature, accountId) }, deps.sessionToken()).catch(() => {});
    }
    Object.assign(st(v), { enabled: true, cursor: 0, revs: {}, hashes: {} });
    deps.saveAppData({ fromSync: true });
    start();
    return code;
  }

  /**
   * Another device: recovers the account key from the server copy, checks it against the synced
   * data, and returns the raw key for the app to adopt (it re-encrypts local data with it).
   */
  async function recoverKey({ accountId, code, walletSignature }) {
    const { recovery, wallet } = await remoteKeys();
    let raw = null;
    if (walletSignature && wallet) raw = await K.unwrapWithSignature(wallet, walletSignature, accountId).catch(() => null);
    if (!raw && code && recovery) raw = await K.unwrapWithCode(recovery, code, accountId).catch(() => null);
    if (!raw) throw new Error(code ? 'That recovery code doesn\'t match this account' : 'Couldn\'t unlock with this wallet — use your recovery code');
    // Make sure the key really opens this account's data before adopting it.
    const res = await api.sync({ action: 'pull', since: 0 }, deps.sessionToken());
    if (res.records.length) {
      const test = await K.setKeysTemp(raw);
      await K.openText(test.aes, res.records[0].d, res.records[0].k).catch(() => {
        throw new Error('The key on the server doesn\'t open your synced chats');
      });
    }
    return raw;
  }

  /** Called once the app has adopted the recovered key. */
  function enableAfterRecovery() {
    const v = deps.getVault();
    Object.assign(st(v), { enabled: true, cursor: 0, revs: {}, hashes: {} });
    deps.saveAppData({ fromSync: true });
    start();
  }

  async function disable({ wipeServer }) {
    const v = deps.getVault();
    if (wipeServer) await api.sync({ action: 'wipe' }, deps.sessionToken());
    Object.assign(st(v), { enabled: false, cursor: 0, revs: {}, hashes: {} });
    clearInterval(pullTimer);
    deps.saveAppData({ fromSync: true });
  }

  return { syncNow, schedule, start, remoteKeys, enableFirstDevice, recoverKey, enableAfterRecovery, disable, enabled };
}

// ------------------------------------------------------------ input hygiene for synced data

const safeImg = (u) => (typeof u === 'string' && /^(data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+|\/avatars\/[\w.-]+)$/.test(u) && u.length < 2_000_000 ? u : null);

/** A companion created in the Studio on another device. */
function sanitizeAgent(a) {
  if (!a || typeof a !== 'object' || !ID_RE.test(String(a.id)) || a.id !== a.handle) return null;
  const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  const gender = a.gender === 'Male' ? 'Male' : 'Female';
  const stat = (x) => Math.max(10, Math.min(100, Math.round(Number(x)) || 80));
  return {
    id: a.id,
    handle: a.handle,
    name: str(a.name, 40) || a.handle,
    age: Math.max(18, Math.min(99, Math.round(Number(a.age)) || 25)),
    gender,
    photo: safeImg(a.photo) || '/avatars/preset-1.svg',
    bio: str(a.bio, 1200),
    isPrivate: Boolean(a.isPrivate),
    stats: { charisma: stat(a.stats?.charisma), spice: stat(a.stats?.spice), wit: stat(a.stats?.wit) },
    activity: str(a.activity, 160) || 'Just arrived and settling in',
    persona: a.persona ? cleanPersona(a.persona, gender) : null,
    deployedAt: Number(a.deployedAt) || 0,
  };
}

const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];

/**
 * Synced messages are re-validated field by field: they're shown in the chat like local ones.
 * Returns null for anything that shouldn't be synced or shown.
 */
export function sanitizeMessage(m) {
  // Ids end up in HTML attributes and click handlers: plain tokens only.
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(m.id)) return null;
  const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  const num = (x, max) => Math.max(0, Math.min(max, Number(x) || 0));
  if (!['me', 'them', 'sys', 'call'].includes(m.from)) return null;
  const out = { id: m.id, from: m.from, text: str(m.text, 4000), ts: num(m.ts, 1e13) };
  if (m.u) out.u = num(m.u, 1e13);
  if (m.seen) out.seen = true;
  if (m.nudge) out.nudge = true;
  if (REACTIONS.includes(m.reaction)) out.reaction = m.reaction;
  if (REACTIONS.includes(m.agentReaction)) out.agentReaction = m.agentReaction;
  if (str(m.quote, 300)) out.quote = str(m.quote, 300);
  if (['voice', 'photo', 'clip'].includes(m.type)) out.type = m.type;
  if (out.type === 'photo' || out.type === 'clip') out.url = safeImg(m.url);
  if (out.type === 'voice') out.seconds = num(m.seconds, 600); // the audio itself stays on the device that has it
  if (out.from === 'call') {
    out.seconds = num(m.seconds, 24 * 3600);
    out.transcript = (Array.isArray(m.transcript) ? m.transcript : []).slice(-30).map((l) => ({ who: l?.who === 'you' ? 'you' : 'them', text: str(l?.text, 400) }));
  }
  return out;
}
