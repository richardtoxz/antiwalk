const SHELL_CACHE = 'transporte-df-v5';
const STATIC_CACHE = 'transporte-df-static-v5';
const CHUNK_CACHE = 'transporte-df-chunks-v5';
const MAP_ASSETS_CACHE = 'transporte-df-map-assets-v2';
const ACTIVE_CACHES = new Set([SHELL_CACHE, STATIC_CACHE, CHUNK_CACHE, MAP_ASSETS_CACHE]);

const STATIC_ASSETS = [
  '/manifest.json',
  '/favicon.ico',
  '/icon.svg',
  '/icon-32x32.png',
  '/icon-192x192.png',
  '/icon-512x512.png',
  '/icon-maskable-512x512.png',
  '/apple-icon.png',
];
const MAX_CHUNKS = 120;
// Map fonts and icons: they change rarely and the map needs them for labels when offline.
const MAP_ASSETS_ORIGIN = 'https://protomaps.github.io';
const MAP_ASSETS_PREFIX = '/basemaps-assets/';
const MAX_MAP_ASSETS = 80;
const NAV_TIMEOUT_MS = 4000;

function isCacheable(response) {
  return Boolean(response) && response.ok && response.status === 200 && response.type !== 'opaque';
}

function cloneIfCacheable(response) {
  if (!isCacheable(response)) return null;
  try {
    return response.clone();
  } catch {
    return null;
  }
}

async function openCache(name) {
  try {
    return await caches.open(name);
  } catch {
    return null;
  }
}

async function matchCache(cacheName, request) {
  const cache = await openCache(cacheName);
  if (!cache) return undefined;
  try {
    return await cache.match(request);
  } catch {
    return undefined;
  }
}

async function putInCache(cacheName, request, responseClone, maxEntries) {
  if (!responseClone) return;
  const cache = await openCache(cacheName);
  if (!cache) return;
  try {
    await cache.put(request, responseClone);
  } catch {
    return;
  }
  if (typeof maxEntries === 'number') {
    try {
      const keys = await cache.keys();
      if (keys.length > maxEntries) {
        await Promise.allSettled(
          keys.slice(0, keys.length - maxEntries).map(key => cache.delete(key).catch(() => false))
        );
      }
    } catch {
      // Best-effort eviction; never propagate storage errors.
    }
  }
}

function runInBackground(event, promise) {
  if (event && typeof event.waitUntil === 'function') {
    event.waitUntil(promise);
  } else {
    void promise;
  }
}

self.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      const shellCache = await openCache(SHELL_CACHE);
      if (shellCache) {
        try {
          await shellCache.add('/');
        } catch {
          // Precache is best-effort; navigation populates the shell cache on first online load.
        }
      }
      const staticCache = await openCache(STATIC_CACHE);
      if (staticCache) {
        await Promise.allSettled(
          STATIC_ASSETS.map(url => staticCache.add(url).catch(() => undefined))
        );
      }
    })()
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      try {
        const names = await caches.keys();
        await Promise.allSettled(
          names
            .filter(name => name.startsWith('transporte-df-') && !ACTIVE_CACHES.has(name))
            .map(name => caches.delete(name).catch(() => false))
        );
      } catch {
        // Best-effort cleanup; never block activation on storage errors.
      }
      if (self.clients && typeof self.clients.claim === 'function') {
        await self.clients.claim();
      }
    })()
  );
});

async function navigation(request, event) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAV_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(request, { signal: controller.signal });
  } catch {
    clearTimeout(timer);
    return (
      (await matchCache(SHELL_CACHE, '/')) ||
      new Response('Abra o aplicativo com conexão para preparar o acesso offline.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }
  clearTimeout(timer);

  // A proxy or CDN answers 5xx when the server behind it is down: the saved copy is better then.
  if (response.status >= 500) {
    return (await matchCache(SHELL_CACHE, '/')) || response;
  }

  const copy = cloneIfCacheable(response);
  if (copy) {
    runInBackground(event, putInCache(SHELL_CACHE, '/', copy));
  }
  return response;
}

async function staticAsset(request, event) {
  const cached = await matchCache(STATIC_CACHE, request);
  if (cached) {
    const revalidate = fetch(request)
      .then(response => {
        const copy = cloneIfCacheable(response);
        return copy ? putInCache(STATIC_CACHE, request, copy) : undefined;
      })
      .catch(() => undefined);
    runInBackground(event, revalidate);
    return cached;
  }

  const response = await fetch(request);
  const copy = cloneIfCacheable(response);
  if (copy) {
    runInBackground(event, putInCache(STATIC_CACHE, request, copy));
  }
  return response;
}

async function chunkAsset(request, event) {
  const cached = await matchCache(CHUNK_CACHE, request);
  if (cached) return cached;
  const response = await fetch(request);
  const copy = cloneIfCacheable(response);
  if (copy) {
    runInBackground(event, putInCache(CHUNK_CACHE, request, copy, MAX_CHUNKS));
  }
  return response;
}

async function mapAsset(request, event) {
  const cached = await matchCache(MAP_ASSETS_CACHE, request);
  if (cached) return cached;
  const response = await fetch(request);
  const copy = cloneIfCacheable(response);
  if (copy) {
    runInBackground(event, putInCache(MAP_ASSETS_CACHE, request, copy, MAX_MAP_ASSETS));
  }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method === 'GET' &&
    url.origin === MAP_ASSETS_ORIGIN &&
    url.pathname.startsWith(MAP_ASSETS_PREFIX)
  ) {
    event.respondWith(mapAsset(request, event));
    return;
  }
  // Live API streams, maps, third-party requests and development modules pass through.
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/@vite') ||
    url.pathname.startsWith('/node_modules/') ||
    url.searchParams.has('_rsc')
  ) {
    return;
  }
  if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(navigation(request, event));
  } else if (STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(staticAsset(request, event));
  } else if (/^\/(assets\/|_next\/static\/)/.test(url.pathname)) {
    event.respondWith(chunkAsset(request, event));
  }
});
