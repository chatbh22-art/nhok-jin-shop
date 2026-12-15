'use strict';

const CACHE_NAME = 'nj-shop-static-v6';
const PRECACHE_URLS = [
  '/offline.html',
  '/css/tokens.css?v=6',
  '/css/store.css?v=6',
  '/css/admin.css?v=6',
  '/css/verify.css?v=6',
  '/js/utils.js',
  '/js/pwa.js',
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
