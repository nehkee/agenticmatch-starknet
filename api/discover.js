// Discovery (Growth Pilot, phase 2).
// GET  /@<handle>[?ref=code]   (rewritten to ?handle=)  a small profile page with link-preview tags,
//                                which forwards to the app at /?u=<handle>. Logs a referral visit.
// GET  ?trending=1             chat counts per character over the last 7 days (anonymous).
// GET  ?stats=1                the founder's dashboard numbers; needs the x-stats-key header (STATS_KEY).
// POST {ref}                   attributes a signed-in account to the referral code it arrived with (once).
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { dbConfigured, founderStats, logRef, trendingCounts } from '../server/db.js';
import { sessionAccountId } from '../server/billing.js';
import { readSession } from '../server/session.js';
import { HOUSE_BY_HANDLE } from '../src/data/agents.js';
import { HANDLE_RE, normalizeHandle } from '../src/lib/networks.js';
import { cleanRef } from '../src/data/spaces.js';

const limit = rateLimiter({ limit: 60, windowMs: 60_000 });

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The link-preview page for a house character (or null for an unknown or retired handle). */
export function profilePage(handle, origin, ref = '') {
  const a = HOUSE_BY_HANDLE[handle];
  if (!a || a.retired) return null;
  const url = `${origin}/@${a.handle}`;
  const target = `/?u=${encodeURIComponent(a.handle)}${ref ? `&ref=${encodeURIComponent(ref)}` : ''}`;
  const title = a.legend ? `Talk to ${a.name} on Buddy & Me` : `${a.name}, ${a.age} · Buddy & Me`;
  const kind = a.legend ? `AI legend · ${a.era}` : 'AI companion';
  const desc = `${kind}. ${a.bio}`.slice(0, 200);
  const img = `${origin}/avatars/${a.handle}.webp`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
<link rel="canonical" href="${esc(url)}" />
<meta property="og:type" content="profile" />
<meta property="og:site_name" content="Buddy &amp; Me" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:image" content="${esc(img)}" />
<meta property="og:url" content="${esc(url)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(desc)}" />
<meta name="twitter:image" content="${esc(img)}" />
<meta http-equiv="refresh" content="0; url=${esc(target)}" />
<style>body{margin:0;background:#0b0a12;color:#e2e8f0;font:15px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;text-align:center}img{width:120px;height:120px;border-radius:50%;object-fit:cover}a{color:#fda4af}</style>
</head>
<body>
<main><img src="/avatars/${esc(a.handle)}.webp" alt="" /><h1>${esc(a.name)}</h1><p>${esc(kind)} · AI character</p><p><a href="${esc(target)}">Open Buddy &amp; Me</a></p></main>
<script>location.replace(${JSON.stringify(target)})</script>
</body>
</html>`;
}

function statsKeyOk(request) {
  const want = process.env.STATS_KEY || '';
  const got = request.headers.get('x-stats-key') || '';
  if (want.length < 16 || !got) return false;
  const h = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(want), h(got));
}

export const GET = withErrors(async (request) => {
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many requests');
  const url = new URL(request.url);
  const origin = `https://${request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host}`;

  if (url.searchParams.has('handle')) {
    const handle = normalizeHandle(url.searchParams.get('handle'));
    const ref = cleanRef(url.searchParams.get('ref'));
    const page = HANDLE_RE.test(handle) ? profilePage(handle, origin, ref) : null;
    if (!page) return Response.redirect(`${origin}/`, 302);
    if (ref && dbConfigured()) await logRef(ref, 'visit', handle).catch(() => {});
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }

  if (url.searchParams.has('trending')) {
    const counts = dbConfigured() ? await trendingCounts().catch(() => ({})) : {};
    return json({ counts }, 200, { 'cache-control': 'public, max-age=300' });
  }

  if (url.searchParams.has('stats')) {
    if (!process.env.STATS_KEY) throw new HttpError(503, 'Set STATS_KEY in the environment to use the stats page');
    if (!statsKeyOk(request)) throw new HttpError(401, 'Wrong stats key');
    if (!dbConfigured()) throw new HttpError(503, 'Database not configured');
    return json(await founderStats());
  }

  throw new HttpError(400, 'Unknown request');
});

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Too many requests');
  const session = readSession(request);
  if (!session) throw new HttpError(401, 'Sign in first');
  const body = await readJson(request, 1024);
  const ref = cleanRef(body.ref);
  if (!ref) throw new HttpError(400, 'Missing code');
  if (!dbConfigured()) return json({ counted: false });
  return json({ counted: await logRef(ref, 'signup', null, sessionAccountId(session)) });
});
