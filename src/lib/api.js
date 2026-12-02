// Thin client for the serverless API in /api.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function post(path, body, token) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  health: () => fetch('/api/health').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  chat: (body, token) => post('/api/chat', body, token),
  image: (body) => post('/api/image', body),
  challenge: (address, chainId) => post('/api/session', { action: 'challenge', address, chainId }),
  verify: (token, signature, address) => post('/api/session', { action: 'verify', token, signature, address }),
};
