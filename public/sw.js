// Service worker: shows companions' "texting first" messages as notifications.
//
// Push payloads are end-to-end encrypted: the server relays { v, a, id, c } where `c` is the
// message sealed in the browser with the user's chat key (AES-GCM, associated data "nudge").
// The key lives in this origin's IndexedDB as a non-extractable CryptoKey. If it isn't there
// (e.g. another device's message), a generic notification is shown instead — never ciphertext.

const DB = 'agenticmatch-keys';
const STORE = 'keys';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

function getKey(account) {
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      try {
        const g = req.result.transaction(STORE, 'readonly').objectStore(STORE).get(`push:${account}`);
        g.onsuccess = () => resolve(g.result?.aes || null);
        g.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    };
  });
}

async function openNudge(key, sealed) {
  const all = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: new TextEncoder().encode('nudge') }, key, all.subarray(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, n);

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = null;
      try {
        data = event.data?.json();
      } catch {
        /* ignore */
      }
      let title = 'AgenticMatch';
      let body = 'You have a new message';
      let agent = null;
      if (data?.v === 1 && typeof data.a === 'string' && typeof data.c === 'string') {
        const key = await getKey(data.a);
        if (key) {
          try {
            const m = await openNudge(key, data.c);
            title = clean(m.n, 40) || title;
            body = clean(m.t, 180) || body;
            agent = /^[a-z0-9_]{2,31}$/.test(String(m.g)) ? m.g : null;
          } catch {
            /* not decryptable here: keep the generic text */
          }
        }
      }
      // Don't interrupt someone who already has the app open and visible.
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const visible = wins.find((w) => w.visibilityState === 'visible');
      if (visible) {
        visible.postMessage({ type: 'nudge' });
        return;
      }
      await self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: agent ? `nudge-${agent}` : 'nudge',
        data: { agent },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const agent = event.notification.data?.agent;
  const url = agent ? `/?chat=${encodeURIComponent(agent)}` : '/';
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin) {
          await w.focus();
          w.postMessage({ type: 'open-chat', agent });
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
