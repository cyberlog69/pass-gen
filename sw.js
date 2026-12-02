// Cache-first for the app shell; network-first for the breach database so the
// weekly harvester update reaches already-installed clients without a new SW.
const CACHE_NAME = 'passgen-v8';
const ASSETS = [
  './',
  './css/styles.css',
  './css/fonts.css',
  './fonts/Inter.woff2',
  './fonts/JetBrainsMono.woff2',
  './js/qrcode.js',
  './js/words.js',
  './js/vault.js',
  './js/leaks.js',
  './js/app.js',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './manifest.json'
];

const DB_ASSET = '/js/leaks.js';

self.addEventListener('message', (event) => {
  if (event.data && event.data.action === 'skipWaiting') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // `cache: 'reload'` bypasses the HTTP cache; otherwise a new SW can
    // precache a stale JS/CSS file served with a previous max-age header.
    await Promise.all(ASSETS.map(async (asset) => {
      const request = new Request(asset, { cache: 'reload' });
      const response = await fetch(request);
      if (!response.ok) {
        throw new Error(`Failed to precache ${asset}: HTTP ${response.status}`);
      }
      await cache.put(request, response);
    }));
    // Do not call skipWaiting() here. The page deliberately shows an update
    // banner and sends skipWaiting only when the user accepts.
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

function offlineResponse() {
  return new Response('Offline — asset not cached', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain' }
  });
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  // A navigation to an unknown/clean URL still gets the app shell.
  if (request.mode === 'navigate') {
    const fallback = await caches.match('./');
    if (fallback) return fallback;
  }

  return offlineResponse();
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);

  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response && response.ok) {
      await cache.put(request, response.clone());
      return response;
    }
  } catch (_) {
    // Fall through to the cached copy.
  }

  const cached = await cache.match(request);
  return cached || offlineResponse();
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  let isDatabase = false;
  try {
    const url = new URL(event.request.url);
    isDatabase = url.origin === self.location.origin && url.pathname.endsWith(DB_ASSET);
  } catch (_) {}

  event.respondWith(isDatabase ? networkFirst(event.request) : cacheFirst(event.request));
});
