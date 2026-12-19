// Two opt-in lists, sharing one function:
// - "Meet someone real": people who'd like to be introduced to compatible real people later.
//   It stores only the account, when they joined and broad preferences — never chats.
// - The creator program (list: 'creator', coming soon): a stage name, an optional public social
//   handle and a broad audience band. Joining is not identity verification.
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { sessionAccountId } from '../server/billing.js';
import { readSession } from '../server/session.js';
import { creatorWaitlist, dbConfigured, introWaitlist } from '../server/db.js';

const limit = rateLimiter({ limit: 20, windowMs: 60_000 });
const SHOW = ['all', 'Female', 'Male'];
const PACE = ['pursued', 'slow', 'talk'];
export const AUDIENCE = ['small', 'mid', 'large', 'huge'];

/** Cleans the creator-waitlist fields; throws on a join without a usable stage name or consent. */
export function cleanCreator(body) {
  const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  const name = line(body.name, 40);
  const social = line(body.social, 60) || null;
  const audience = AUDIENCE.includes(body.audience) ? body.audience : 'small';
  if (body.action === 'join') {
    if (!name) throw new HttpError(400, 'Add the name your fans know you by');
    if (body.consent !== true) throw new HttpError(400, 'Please confirm you are 18+ and it is your own face and voice');
  }
  return { name, social, audience };
}

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many requests');
  if (!dbConfigured()) throw new HttpError(503, 'Not available on this deployment');
  const session = readSession(request);
  if (!session) throw new HttpError(401, 'Sign in to join');
  const account = sessionAccountId(session);
  const body = await readJson(request, 4096);
  const action = ['join', 'leave', 'status'].includes(body.action) ? body.action : null;
  if (!action) throw new HttpError(400, 'Unknown action');
  if (body.list === 'creator') {
    const c = cleanCreator(body);
    return json({ joined: await creatorWaitlist(account, action, c.name, c.social, c.audience) });
  }
  const show = SHOW.includes(body.show) ? body.show : 'all';
  const pace = PACE.includes(body.pace) ? body.pace : null;
  return json({ joined: await introWaitlist(account, action, show, pace) });
});
