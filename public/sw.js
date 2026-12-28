'use strict';

const CACHE_NAME = 'nj-shop-static-v12';
const PRECACHE_URLS = [
  '/offline.html',
  '/css/tokens.css?v=12',
  '/css/store.css?v=12',
  '/css/admin.css?v=12',
  '/css/verify.css?v=12',
  '/js/utils.js',
  '/js/pwa.js',
  '/js/searchSuggest.js?v=12',
  '/js/shippingLabel.js?v=12',
  '/js/chatWidget.js?v=12',
  '/images/logo.jpg',
  '/images/favicon.png',
  '/images/icons/shop-192.png',
  '/images/icons/admin-192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

function isStaticAsset(pathname) {
  return (
    pathname.startsWith('/css/') ||
    pathname.startsWith('/js/') ||
    pathname.startsWith('/images/') ||
    pathname === '/offline.html'
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API calls or web manifests
  if (url.pathname.startsWith('/api/') || url.pathname.endsWith('manifest.json') || url.pathname === '/manifest-shop.json') {
    return;
  }

  // HTML page navigations: always hit network first so bot guard & sessions are never bypassed
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return cache.match('/offline.html');
      })
    );
    return;
  }

  // Static CSS / JS / Images: stale-while-revalidate
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return networkPromise;
      })
    );
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }

  const kind = payload.kind || 'order';
  const title = payload.title || '🔔 Nhok Jin Admin';
  const body = payload.body || 'Bạn có thông báo mới trên hệ thống quản trị.';
  const tag = payload.tag || `nj-${kind}-${Date.now()}`;
  const vibrate = kind === 'order' ? [260, 120, 260, 120, 380] : [180, 90, 180];
  const targetUrl = payload.url || '/nj-portal-quan-tri';

  const showPromise = self.registration.showNotification(title, {
    body,
    icon: '/images/icons/admin-192.png',
    badge: '/images/icons/admin-192.png',
    tag,
    renotify: true,
    requireInteraction: true,
    vibrate,
    data: {
      url: targetUrl,
      kind,
      orderId: payload.orderId || null,
      convId: payload.convId || null
    }
  });

  const notifyClientsPromise = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: 'NJ_PUSH_EVENT', payload });
      }
    });

  event.waitUntil(Promise.all([showPromise, notifyClientsPromise]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || '/nj-portal-quan-tri';
  let targetPath = '/nj-portal-quan-tri';
  try {
    targetPath = new URL(targetUrl, self.location.origin).pathname;
  } catch {
    targetPath = '/nj-portal-quan-tri';
  }

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clients) => {
        const matched = clients.find((c) => {
          try {
            return new URL(c.url).pathname === targetPath;
          } catch {
            return false;
          }
        });
        if (matched) {
          await matched.focus();
          matched.postMessage({ type: 'NJ_OPEN_TARGET', data });
          return;
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});
