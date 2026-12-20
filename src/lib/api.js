// Thin client for the serverless API in /api.

export class ApiError extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Anonymous account token (lets people subscribe without a Starknet wallet).
let accountToken = null;
export const setAccountToken = (t) => {
  accountToken = t;
};

async function post(path, body, token) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(accountToken ? { 'x-account': accountToken } : {}),
    },
    body: JSON.stringify(body),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`, data.code || null);
  return data;
}

export const api = {
  health: () => fetch('/api/health').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  chat: (body, token) => post('/api/chat', body, token),
  image: (body, token) => post('/api/image', body, token),
  billing: (body, token) => post('/api/billing', body, token),
  intro: (body, token) => post('/api/intro', body, token),
  discover: (body, token) => post('/api/discover', body, token),
  call: (body, token) => post('/api/call', body, token),
  push: (body, token) => post('/api/push', body, token),
  sync: (body, token) => post('/api/sync', body, token),
  challenge: (address, chainId) => post('/api/session', { action: 'challenge', address, chainId }),
  verify: (token, signature, address) => post('/api/session', { action: 'verify', token, signature, address }),
  googleVerify: (credential) => post('/api/session', { kind: 'google', action: 'verify', credential }),
  evmChallenge: (address) => post('/api/session', { kind: 'evm', action: 'challenge', address }),
  evmVerify: (token, signature, message) => post('/api/session', { kind: 'evm', action: 'verify', token, signature, message }),
};
