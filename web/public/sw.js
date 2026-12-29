/* global self, caches, fetch, URL */
// Service Worker minimale di ProxPulse: mette in cache SOLO gli asset immutabili con hash (/assets/*).
// Non intercetta mai /api/*, /agent/*, /sblocco/*, /tv/* o /vista/* per evitare dati obsoleti o cache di sessioni.
const CACHE = 'proxpulse-assets-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/assets/')) return;

  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(req).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        });
      }),
    ),
  );
});
