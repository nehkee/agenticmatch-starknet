// Cloudflare Workers entry point. Serves the built site (dist/) and runs the
// same /api handlers as Vercel. Security headers come from vercel.json so both
// hosts stay identical. Secrets are Worker secrets; with nodejs_compat they
// appear on process.env exactly as on Vercel.
import vercel from '../vercel.json';
import * as billing from '../api/billing.js';
import * as call from '../api/call.js';
import * as chat from '../api/chat.js';
import * as discover from '../api/discover.js';
import * as health from '../api/health.js';
import * as image from '../api/image.js';
import * as intro from '../api/intro.js';
import * as push from '../api/push.js';
import * as session from '../api/session.js';
import * as sync from '../api/sync.js';

const ROUTES = { billing, call, chat, discover, health, image, intro, push, session, sync };

function headersFor(pathname) {
  const out = {};
  for (const rule of vercel.headers || []) {
    const re = new RegExp('^' + rule.source.replace(/\(\.\*\)/g, '.*') + '$');
    if (re.test(pathname)) for (const h of rule.headers) out[h.key] = h.value;
  }
  return out;
}

function withHeaders(response, pathname) {
  const res = new Response(response.body, response);
  for (const [k, v] of Object.entries(headersFor(pathname))) res.headers.set(k, v);
  return res;
}

async function handleApi(request, name) {
  const mod = ROUTES[name];
  if (!mod) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  const fn = mod[request.method];
  if (typeof fn !== 'function') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { 'content-type': 'application/json' } });
  return fn(request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/api\/([a-z]+)\/?$/);
    const at = url.pathname.match(/^\/@([a-z0-9_]{2,31})\/?$/i); // profile links, like the vercel.json rewrite
    let response;
    if (at) {
      const u = new URL(url);
      u.pathname = '/api/discover';
      u.searchParams.set('handle', at[1]);
      response = await handleApi(new Request(u, request), 'discover');
    } else if (m) response = await handleApi(request, m[1]);
    else if (url.pathname.startsWith('/api/')) response = new Response('{"error":"Not found"}', { status: 404, headers: { 'content-type': 'application/json' } });
    else response = await env.ASSETS.fetch(request);
    return withHeaders(response, url.pathname);
  },
};
