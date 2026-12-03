// Companions texting first: web push + an encrypted "inbox" of follow-up messages.
//
// The browser encrypts each follow-up with the user's chat key before scheduling it, so this
// server only ever stores and forwards ciphertext. It doesn't know what was said or which
// companion said it. The service worker decrypts on the device to show the notification.
import { timingSafeEqual } from 'node:crypto';
import webpush from 'web-push';
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { accountIds } from '../server/billing.js';
import {
  dbConfigured,
  inbox,
  inboxAck,
  nudgeCancel,
  nudgeSchedule,
  nudgesDue,
  pushSubscribe,
  pushTargets,
  pushUnsubscribe,
  rateOk,
} from '../server/db.js';

const limit = rateLimiter({ limit: 60, windowMs: 60_000 });

export const pushConfigured = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

/**
 * Only real browser push services. The server POSTs to these URLs, so anything else (internal
 * hosts, other sites) is refused.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
];

export function validPushEndpoint(endpoint) {
  let u;
  try {
    u = new URL(String(endpoint));
  } catch {
    return false;
  }
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((re) => re.test(u.hostname)) && endpoint.length <= 1000;
}

const B64U = /^[A-Za-z0-9_-]+$/;
const CIPHER = /^[A-Za-z0-9+/=._-]{20,3000}$/;
const SLOT = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cronAuthorized(request) {
  const want = process.env.CRON_SECRET || '';
  const got = request.headers.get('x-cron-secret') || '';
  if (want.length < 32 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** Sends due follow-ups. Called every few minutes by the database scheduler (pg_cron). */
async function dispatch() {
  if (!pushConfigured()) return { sent: 0 };
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://agenticmatch-starknet.vercel.app', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const due = await nudgesDue(100);
  let sent = 0;
  for (const n of due) {
    const targets = await pushTargets(n.account_id);
    // Web push encrypts this again for the device; the push service sees neither layer.
    const body = JSON.stringify({ v: 1, a: n.account_id, id: n.id, c: n.payload });
    await Promise.all(
      targets.map(async (t) => {
        if (!validPushEndpoint(t.endpoint)) return pushUnsubscribe(t.endpoint);
        try {
          await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, body, { TTL: 6 * 3600, urgency: 'normal', timeout: 8000 });
          sent++;
        } catch (err) {
          if (err?.statusCode === 404 || err?.statusCode === 410) await pushUnsubscribe(t.endpoint).catch(() => {});
          else console.error('push failed', err?.statusCode || err?.message);
        }
      }),
    );
  }
  return { due: due.length, sent };
}

export const POST = withErrors(async (request) => {
  if (!dbConfigured()) throw new HttpError(503, 'Not configured on this deployment');
  const body = await readJson(request, 8 * 1024);

  if (body.action === 'dispatch') {
    if (!cronAuthorized(request)) throw new HttpError(401, 'Unauthorized');
    return json(await dispatch());
  }

  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many requests');
  const ids = accountIds(request);
  if (!ids.length) throw new HttpError(401, 'No account');
  const account = ids[0];

  switch (body.action) {
    case 'config':
      return json({ publicKey: pushConfigured() ? process.env.VAPID_PUBLIC_KEY : null, account });

    case 'subscribe': {
      const s = body.subscription || {};
      if (!pushConfigured()) throw new HttpError(503, 'Notifications are not configured on this deployment');
      if (!validPushEndpoint(s.endpoint)) throw new HttpError(400, 'Unsupported push service');
      const { p256dh, auth } = s.keys || {};
      if (!B64U.test(String(p256dh || '')) || String(p256dh).length > 200 || !B64U.test(String(auth || '')) || String(auth).length > 100) {
        throw new HttpError(400, 'Bad subscription');
      }
      if (!(await rateOk(`pushsub:${account}`, 3600, 20))) throw new HttpError(429, 'Too many requests');
      await pushSubscribe(account, s.endpoint, p256dh, auth);
      // The device stores its decryption key for notifications under this account id.
      return json({ ok: true, account });
    }

    case 'unsubscribe': {
      // Only the device itself knows its endpoint (it's a secret capability URL).
      if (validPushEndpoint(body.endpoint)) await pushUnsubscribe(body.endpoint);
      return json({ ok: true });
    }

    case 'schedule': {
      const slot = String(body.slot || '');
      const payload = String(body.payload || '');
      const sendAt = new Date(Number(body.sendAt));
      if (!SLOT.test(slot) || !CIPHER.test(payload) || Number.isNaN(sendAt.getTime())) throw new HttpError(400, 'Bad follow-up');
      if (!(await rateOk(`nudge:${account}`, 3600, 60))) throw new HttpError(429, 'Too many requests');
      const id = await nudgeSchedule(account, slot, sendAt.toISOString(), payload);
      return json({ id, account });
    }

    case 'cancel': {
      const slot = String(body.slot || '');
      if (!SLOT.test(slot)) throw new HttpError(400, 'Bad slot');
      await nudgeCancel(account, slot);
      return json({ ok: true });
    }

    case 'inbox':
      return json({ items: (await inbox(ids)).map((n) => ({ id: n.id, payload: n.payload, at: Date.parse(n.send_at) })) });

    case 'ack': {
      const list = (Array.isArray(body.ids) ? body.ids : []).map(String).filter((x) => UUID.test(x)).slice(0, 50);
      if (list.length) await inboxAck(ids, list);
      return json({ ok: true });
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
