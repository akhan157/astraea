/**
 * Production browser service-worker registration for launch-field offline use.
 *
 * Intentionally no-ops in dev, Vitest, Tauri desktop builds, and non-secure
 * contexts, and suppresses registration errors (e.g., private browsing) so an
 * unavailable SW never causes console errors or blocks the workstation.
 */

export function resolveServiceWorkerPaths(href: string): { scriptUrl: string; scope: string } {
  const url = new URL(href);
  const isAppPath = /\/app(?:\/(?:index\.html)?)?$/.test(url.pathname);
  const base = isAppPath
    ? new URL(url.pathname.endsWith('/app') ? './' : '../', url)
    : new URL('./', url);
  return {
    scriptUrl: new URL('sw.js', base).pathname,
    scope: base.pathname,
  };
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if ('__TAURI__' in window || '__TAURI_INTERNALS__' in window) return;
  if (!('serviceWorker' in navigator)) return;
  const { protocol, hostname, href } = window.location;
  const secure = protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
  if (!secure) return;

  const warmLoadedAssets = (worker: ServiceWorker | null | undefined): void => {
    if (!worker || typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return;
    const urls = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => {
        try {
          const parsed = new URL(name, window.location.origin);
          return parsed.origin === window.location.origin && parsed.pathname.includes('/assets/');
        } catch {
          return false;
        }
      });
    if (urls.length > 0) worker.postMessage({ type: 'CACHE_ASSETS', urls });
  };

  const start = (): void => {
    const { scriptUrl, scope } = resolveServiceWorkerPaths(href);
    void navigator.serviceWorker
      .register(scriptUrl, { scope })
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        warmLoadedAssets(reg.active ?? navigator.serviceWorker.controller);
      })
      .catch(() => undefined);
  };

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
