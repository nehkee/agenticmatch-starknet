// Shared helpers for the API functions: JSON responses, body limits, origin check, rate limits.

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

export const fail = (status, error, extra = {}) => json({ error, ...extra }, status);

export async function readJson(request, maxBytes = 64 * 1024) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) throw new HttpError(413, 'Request too large');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Request too large');
  try {
    return JSON.parse(text || '{}');
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

export class HttpError extends Error {
  constructor(status, message, { code } = {}) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

/**
 * Rejects cross-site browser calls. Allowed origins: the request's own host, plus any listed in
 * ALLOWED_ORIGINS (comma-separated). Requests without an Origin header (curl, server-to-server)
 * are still rate limited.
 */
export function checkOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return;
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, 'Bad origin');
  }
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const allowed = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (originHost === host || allowed.includes(origin)) return;
  throw new HttpError(403, 'Origin not allowed');
}

export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}

/**
 * Fixed-window, in-memory rate limiter. It is per serverless instance, so it is a speed bump,
 * not a guarantee — put a shared store (e.g. Upstash/Vercel KV) behind this for production.
 */
export function rateLimiter({ limit, windowMs }) {
  const hits = new Map();
  return function check(key, now = Date.now()) {
    const entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      hits.set(key, { start: now, count: 1 });
      if (hits.size > 10_000) hits.delete(hits.keys().next().value);
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}

export function withErrors(handler) {
  return async (request) => {
    try {
      return await handler(request);
    } catch (err) {
      if (err instanceof HttpError) return fail(err.status, err.message, err.code ? { code: err.code } : {});
      console.error(err);
      return fail(500, 'Internal error');
    }
  };
}
