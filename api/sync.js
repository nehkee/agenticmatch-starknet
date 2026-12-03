// End-to-end encrypted sync of chats, memories and settings across a signed-in user's devices.
//
// Everything here is ciphertext produced in the browser with the user's chat key, which never
// leaves their devices unencrypted. Record keys are HMACs, so even which companion a record belongs
// to is hidden. The server can store, return and delete blobs — it cannot read them.
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { sessionAccountId } from '../server/billing.js';
import { readSession } from '../server/session.js';
import { dbConfigured, keysGet, keysPut, rateOk, syncPull, syncPut, syncWipe } from '../server/db.js';

const limit = rateLimiter({ limit: 120, windowMs: 60_000 });
const RKEY = /^[0-9a-f]{64}$/;
const BLOB = /^[A-Za-z0-9+/=]+$/;

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many requests');
  if (!dbConfigured()) throw new HttpError(503, 'Sync is not configured on this deployment');
  const session = readSession(request);
  if (!session) throw new HttpError(401, 'Sign in to sync your chats');
  const account = sessionAccountId(session);
  // Sync payloads can hold a few photos; keep requests under the platform's 4.5 MB body limit.
  const body = await readJson(request, 4 * 1024 * 1024);
  if (!(await rateOk(`sync:${account}`, 60, 120))) throw new HttpError(429, 'Too many requests');

  switch (body.action) {
    case 'keys':
      return json({ keys: (await keysGet(account)).map((k) => ({ kind: k.kind, wrapped: k.wrapped })) });

    case 'add-key': {
      const kind = String(body.kind || '');
      const wrapped = String(body.wrapped || '');
      if (!['recovery', 'wallet'].includes(kind) || !/^[A-Za-z0-9+/=.:_-]{20,1000}$/.test(wrapped)) throw new HttpError(400, 'Bad key');
      return json({ added: await keysPut(account, kind, wrapped) });
    }

    case 'put': {
      const records = Array.isArray(body.records) ? body.records : [];
      if (!records.length || records.length > 40) throw new HttpError(400, 'Bad records');
      const clean = records.map((r) => {
        const k = String(r?.k || '');
        const d = String(r?.d || '');
        const b = Number(r?.b || 0);
        if (!RKEY.test(k) || !BLOB.test(d) || d.length > 1_500_000 || !Number.isSafeInteger(b) || b < 0) throw new HttpError(400, 'Bad record');
        return { k, d, b };
      });
      return json({ results: await syncPut(account, clean) });
    }

    case 'pull': {
      const since = Number(body.since || 0);
      if (!Number.isSafeInteger(since) || since < 0) throw new HttpError(400, 'Bad cursor');
      const rows = await syncPull(account, since, 10);
      // Keep each response well under the platform's response size limit.
      const out = [];
      let size = 0;
      for (const r of rows) {
        if (out.length && size + r.data.length > 3_000_000) break;
        out.push({ k: r.rkey, rev: Number(r.rev), d: r.data });
        size += r.data.length;
      }
      return json({ records: out, more: out.length < rows.length || rows.length === 10 });
    }

    case 'wipe':
      await syncWipe(account);
      return json({ ok: true });

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
