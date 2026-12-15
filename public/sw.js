// Astraea offline service worker (zero external dependencies, CSP-compliant).
// - Hashed /assets/* bundles, fonts, and WASM: cache-first.
// - Entry documents (/, /app/, /index.html, /app/index.html) and navigations:
//   network-first with offline cache fallback.
// - Cross-origin APIs (ThrustCurve.org, Open-Meteo, etc.): NEVER intercepted or cached.

const CACHE_PREFIX = 'astraea-offline-';
const CACHE_NAME = `${CACHE_PREFIX}v1`;

function scopeUrl(relativePath) {
  return new URL(relativePath, self.registration.scope).href;
}

function isCacheableSameOrigin(response) {
  return Boolean(response && response.ok && (response.type === 'basic' || response.type === 'cors'));
}

async function matchCached(request) {
  return (await caches.match(request, { ignoreVary: true }))
    || (typeof request === 'string' ? undefined : await caches.match(request.url, { ignoreVary: true }));
}

async function precacheAppShell(cache) {
  const appUrl = scopeUrl('./app/');
  await Promise.allSettled([
    cache.add(scopeUrl('./')),
    cache.add(scopeUrl('./manifest.webmanifest')),
    cache.add(scopeUrl('./favicon.svg')),
  ]);
  try {
    const response = await fetch(appUrl);
    if (!isCacheableSameOrigin(response)) return;
    await cache.put(appUrl, response.clone());
    const html = await response.text();
    const assetUrls = new Set();
    const pattern = /(?:src|href)=["']([^"']*assets\/[^"']+)["']/g;
    let match;
    while ((match = pattern.exec(html)) !== null) {
      const resolved = new URL(match[1], appUrl);
      if (resolved.origin === self.location.origin) assetUrls.add(resolved.href);
    }
    await Promise.allSettled([...assetUrls].map((href) => cache.add(href)));
  } catch {
    // Best effort during install; runtime fetch handlers still cache on demand.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => precacheAppShell(cache))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'CACHE_ASSETS' || !Array.isArray(data.urls)) return;
  const safeUrls = data.urls.filter((raw) => {
    if (typeof raw !== 'string') return false;
    try {
      const parsed = new URL(raw, self.location.origin);
      return parsed.origin === self.location.origin && parsed.pathname.includes('/assets/');
    } catch {
      return false;
    }
  });
  if (safeUrls.length === 0) return;
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        safeUrls.map(async (href) => {
          if (await matchCached(href)) return;
          await cache.add(href);
        }),
      ),
    ),
  );
});

function isHashedAsset(pathname) {
  return pathname.includes('/assets/');
}

function isAppShellDocument(request, pathname) {
  if (request.mode === 'navigate') return true;
  return (
    pathname === '/'
    || pathname === '/index.html'
    || pathname === '/app'
    || pathname === '/app/'
    || pathname === '/app/index.html'
    || pathname.endsWith('/app/')
    || pathname.endsWith('/app/index.html')
    || pathname.endsWith('/index.html')
  );
}

async function cacheFirst(request) {
  const cached = await matchCached(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (isCacheableSameOrigin(response)) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
    }
    return response;
  } catch {
    const lateCached = await matchCached(request);
    if (lateCached) return lateCached;
    // Resolve cleanly instead of rejecting event.respondWith(), which causes
    // Firefox to log a ServiceWorker error when a tab navigates/closes mid-prefetch.
    return new Response('', { status: 503, statusText: 'Service Unavailable' });
  }
}

async function networkFirstDocument(request, pathname) {
  try {
    const response = await fetch(request);
    if (isCacheableSameOrigin(response)) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
    }
    return response;
  } catch {
    const cached = await matchCached(request);
    if (cached) return cached;
    if (pathname.includes('/app')) {
      const appFallback = await matchCached(scopeUrl('./app/')) || await matchCached(scopeUrl('./app/index.html'));
      if (appFallback) return appFallback;
    }
    const rootFallback = await matchCached(scopeUrl('./')) || await matchCached(scopeUrl('./index.html'));
    if (rootFallback) return rootFallback;
    return new Response('Offline — open Astraea once while online to cache it for launch-field use.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function networkFirstStatic(request) {
  try {
    const response = await fetch(request);
    if (isCacheableSameOrigin(response)) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
    }
    return response;
  } catch {
    const cached = await matchCached(request);
    if (cached) return cached;
    return new Response('', { status: 503, statusText: 'Service Unavailable' });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept or cache cross-origin API calls (ThrustCurve, Open-Meteo, etc.).
  if (url.origin !== self.location.origin) return;
  // Never cache the service worker script itself.
  if (url.pathname.endsWith('/sw.js')) return;
  // Never intercept ranged media requests or large video assets (206 responses cannot be cached).
  if (request.headers.has('range') || url.pathname.endsWith('.mp4')) return;

  if (isHashedAsset(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (isAppShellDocument(request, url.pathname)) {
    event.respondWith(networkFirstDocument(request, url.pathname));
    return;
  }

  event.respondWith(networkFirstStatic(request));
});
