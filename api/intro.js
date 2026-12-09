// "Meet someone real": an opt-in list of people who'd like to be introduced to compatible real
// people later. It stores only the account, when they joined and broad preferences — never chats.
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { sessionAccountId } from '../server/billing.js';
import { readSession } from '../server/session.js';
import { dbConfigured, introWaitlist } from '../server/db.js';

const limit = rateLimiter({ limit: 20, windowMs: 60_000 });
const SHOW = ['all', 'Female', 'Male'];
const PACE = ['pursued', 'slow', 'talk'];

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
  const show = SHOW.includes(body.show) ? body.show : 'all';
  const pace = PACE.includes(body.pace) ? body.pace : null;
  return json({ joined: await introWaitlist(account, action, show, pace) });
});
