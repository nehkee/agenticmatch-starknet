import { aiConfigured } from '../server/gemini.js';
import { sessionsEnabled } from '../server/session.js';
import { contractFor } from '../server/chain.js';
import { NETWORKS } from '../src/lib/networks.js';
import { json } from '../server/http.js';

export function GET() {
  return json({
    ai: aiConfigured(),
    sessions: sessionsEnabled(),
    contracts: Object.fromEntries(Object.values(NETWORKS).map((n) => [n.key, Boolean(contractFor(n))])),
  });
}
