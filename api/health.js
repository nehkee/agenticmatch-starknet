import { aiConfigured } from '../server/gemini.js';
import { sessionsEnabled } from '../server/session.js';
import { contractFor } from '../server/chain.js';
import { NETWORKS } from '../src/lib/networks.js';
import { json } from '../server/http.js';
import { dbConfigured } from '../server/db.js';
import { googleClientId } from '../server/google.js';

export function GET() {
  return json({
    ai: aiConfigured(),
    sessions: sessionsEnabled(),
    billing: dbConfigured(),
    google: Boolean(googleClientId()),
    push: process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? process.env.VAPID_PUBLIC_KEY : null,
    sync: dbConfigured() && sessionsEnabled(),
    contracts: Object.fromEntries(Object.values(NETWORKS).map((n) => [n.key, Boolean(contractFor(n))])),
  });
}
