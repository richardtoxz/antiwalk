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
    // Names carry a content hash or one fixed copy, so request headers never select another version.
    return await cache.match(request, { ignoreVary: true });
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
      try {
        const page = await fetch('/', { cache: 'reload' });
        const copy = cloneIfCacheable(page);
        if (copy) {
          // The saved page only opens offline together with the files it asks for.
          const files = new Set((await page.text()).match(/\/_next\/static\/[^"'\\\s<>)]+/g));
          await Promise.allSettled([...files].map(url => fetch(url).then(response =>
            isCacheable(response) ? putInCache(CHUNK_CACHE, url, response) : undefined)));
          await putInCache(SHELL_CACHE, '/', copy);
        }
      } catch {
        // Precache is best-effort; navigation populates the shell cache on first online load.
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

// Shared with lib/transport/boarding-alerts.ts. Only the alert id is sent to
// windows, never the owner token or subscription.
async function finishBoardingAlert(id) {
  try {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('antiwalk-boarding');
      request.onerror = reject;
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('alerts')) {
          request.result.createObjectStore('alerts');
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction('alerts', 'readwrite');
          tx.oncomplete = resolve;
          tx.onerror = reject;
          tx.onabort = reject;
          tx.objectStore('alerts').delete(id);
          db.close();
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    });
  } catch {
    // Notifications still work without persistent storage.
  }
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) client.postMessage({ type: 'boarding-alert-fired', id });
}

self.addEventListener('push', event => {
  let data;
  try {
    data = event.data?.json();
  } catch {
    // Even an unreadable push must result in a visible notification.
  }
  const title = typeof data?.title === 'string' && data.title.trim() ? data.title : 'Antiwalk';
  const tag = typeof data?.tag === 'string' ? data.tag : undefined;
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data?.body === 'string' ? data.body : 'Abra o app para acompanhar seu ônibus.',
    tag,
    // A repeated alert replaces the one of yesterday, and has to be heard too.
    renotify: Boolean(tag),
    icon: '/icon-192x192.png',
    data: { url: data?.url },
  }));
  const boarding = tag && /^board-([\w-]{22})$/.exec(tag);
  if (boarding) event.waitUntil(finishBoardingAlert(boarding[1]));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = windows.find(client => {
      const url = new URL(client.url);
      return url.origin === self.location.origin && url.pathname === '/';
    });
    // Only a query of this same page: a push never opens another address.
    const { url } = event.notification.data ?? {};
    const target = typeof url === 'string' && url.startsWith('/?') ? url : '/';
    if (!app) return self.clients.openWindow(target);
    app.postMessage({ type: 'open-link', search: target.slice(1) });
    return app.focus();
  })());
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
