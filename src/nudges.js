// Companions texting first ("morning ☀️", "how did the exam go??").
//
// After a reply, the model may suggest a follow-up for later. The browser encrypts it with the
// user's chat key and asks the server to hold it until then. When it's due, the server sends a
// web-push notification (the service worker decrypts it on the device) and the app picks it up
// from the encrypted inbox the next time it opens. The server never sees the text or which
// companion it's from.
import { api, ApiError } from './lib/api.js';
import * as K from './keys.js';

const QUIET_START = 23; // no messages between 23:00 and 08:00 local time
const QUIET_END = 8;

function b64urlToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob((s + pad).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

/** Moves a time out of the night: anything in quiet hours goes to 8–10am the next morning. */
export function outsideQuietHours(t, rand = Math.random) {
  const d = new Date(t);
  const h = d.getHours();
  if (h >= QUIET_START || h < QUIET_END) {
    if (h >= QUIET_START) d.setDate(d.getDate() + 1);
    d.setHours(QUIET_END, Math.floor(rand() * 120), 0, 0);
  }
  return d.getTime();
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;

export function createNudges(deps) {
  // deps: { getVault, getKeys, sessionToken, deliver(agentId, msg) -> Promise<bool>, showToast }
  const enabled = () => deps.getVault()?.profile?.nudges !== false;

  async function slotFor(agentId) {
    return K.recordId(deps.getKeys(), `nudge:${agentId}`, 16);
  }

  /** Schedules (or replaces) a companion's follow-up. `inHours` comes from the model. */
  async function schedule(agent, followUp) {
    const keys = deps.getKeys();
    if (!enabled() || !keys || !followUp?.text) return;
    const hours = Math.max(0.5, Math.min(72, Number(followUp.in_hours) || 0));
    if (!hours) return;
    let at = outsideQuietHours(Date.now() + hours * 3600_000);
    at = Math.max(Date.now() + 12 * 60_000, Math.min(at, Date.now() + 3.9 * 86400_000));
    const payload = await K.seal(keys.aes, JSON.stringify({ g: agent.id, n: agent.name, t: String(followUp.text).slice(0, 500) }), 'nudge');
    try {
      const res = await api.push({ action: 'schedule', slot: await slotFor(agent.id), sendAt: at, payload }, deps.sessionToken());
      if (res.account) K.shareWithServiceWorker(res.account, keys);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500) console.warn('follow-up not scheduled', err?.message);
    }
  }

  /** The user replied, so a pending "checking in" message would be stale: drop it. */
  async function cancel(agentId) {
    if (!deps.getKeys()) return;
    api.push({ action: 'cancel', slot: await slotFor(agentId) }, deps.sessionToken()).catch(() => {});
  }

  let busy = false;
  /** Fetches due follow-ups, decrypts and adds them to their chats, then deletes them from the server. */
  async function processInbox() {
    const keys = deps.getKeys();
    if (busy || !keys || !deps.getVault()) return 0;
    busy = true;
    let added = 0;
    try {
      const { items } = await api.push({ action: 'inbox' }, deps.sessionToken());
      const done = [];
      for (const it of items || []) {
        let m;
        try {
          m = JSON.parse(await K.openText(keys.aes, it.payload, 'nudge'));
        } catch {
          continue; // encrypted for another device's key: leave it for that device
        }
        if (!/^[0-9a-f-]{36}$/i.test(String(it.id))) continue;
        if (typeof m?.g !== 'string' || !/^[a-z0-9_]{2,31}$/.test(m.g) || typeof m?.t !== 'string') continue;
        const ok = await deps.deliver(m.g, { id: `n_${it.id}`, from: 'them', text: m.t.slice(0, 500), ts: Number(it.at) || Date.now(), nudge: true });
        if (ok) added++;
        done.push(it.id);
      }
      if (done.length) await api.push({ action: 'ack', ids: done }, deps.sessionToken());
    } catch (err) {
      if (!(err instanceof ApiError) || ![401, 503].includes(err.status)) console.warn('inbox failed', err?.message);
    } finally {
      busy = false;
    }
    return added;
  }

  // ------------------------------------------------------------ device notifications

  async function registration() {
    return navigator.serviceWorker.register('/sw.js', { scope: '/' });
  }

  async function pushState() {
    if (!pushSupported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  }

  async function enablePush() {
    if (!pushSupported()) {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      throw new Error(ios ? 'On iPhone, add this app to your Home Screen (Share → Add to Home Screen), then turn this on from there.' : 'This browser can\'t show notifications.');
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notifications are blocked — allow them in your browser settings.');
    const cfg = await api.push({ action: 'config' }, deps.sessionToken());
    if (!cfg.publicKey) throw new Error('Notifications aren\'t set up on this deployment yet.');
    const reg = await registration();
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey) {
      // A subscription made for another server key can't be reused.
      const cur = new Uint8Array(sub.options.applicationServerKey);
      const want = b64urlToBytes(cfg.publicKey);
      if (cur.length !== want.length || cur.some((b, i) => b !== want[i])) {
        await sub.unsubscribe();
        sub = null;
      }
    }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(cfg.publicKey) });
    const json = sub.toJSON();
    const res = await api.push({ action: 'subscribe', subscription: { endpoint: json.endpoint, keys: json.keys } }, deps.sessionToken());
    if (res.account && deps.getKeys()) await K.shareWithServiceWorker(res.account, deps.getKeys());
    const v = deps.getVault();
    if (v) (v.profile ||= {}).nudges = true;
  }

  async function disablePush() {
    const reg = await navigator.serviceWorker?.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api.push({ action: 'unsubscribe', endpoint: sub.endpoint }, deps.sessionToken()).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
  }

  /** Keeps the service worker's key in step with the active account (e.g. after signing in). */
  async function refreshDeviceKey() {
    if ((await pushState().catch(() => 'off')) !== 'on' || !deps.getKeys()) return;
    const cfg = await api.push({ action: 'config' }, deps.sessionToken()).catch(() => null);
    if (cfg?.account) await K.shareWithServiceWorker(cfg.account, deps.getKeys());
  }

  return { schedule, cancel, processInbox, pushState, enablePush, disablePush, refreshDeviceKey, enabled };
}
