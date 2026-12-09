import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveServiceWorkerPaths } from './pwa';

describe('PWA support', () => {
  it('resolves service worker script and scope across root, /app/, and subpath hosts', () => {
    expect(resolveServiceWorkerPaths('https://astraea.app/app/')).toEqual({ scriptUrl: '/sw.js', scope: '/' });
    expect(resolveServiceWorkerPaths('https://astraea.app/app/index.html')).toEqual({ scriptUrl: '/sw.js', scope: '/' });
    expect(resolveServiceWorkerPaths('https://astraea.app/app')).toEqual({ scriptUrl: '/sw.js', scope: '/' });
    expect(resolveServiceWorkerPaths('https://user.github.io/astraea/app/')).toEqual({ scriptUrl: '/astraea/sw.js', scope: '/astraea/' });
    expect(resolveServiceWorkerPaths('https://astraea.app/')).toEqual({ scriptUrl: '/sw.js', scope: '/' });
  });

  it('ships a valid standalone web app manifest pointing to /app/', () => {
    const manifest = JSON.parse(new TextDecoder().decode(readFileSync('public/manifest.webmanifest')));
    expect(manifest.name).toBe('Astraea');
    expect(manifest.short_name).toBe('Astraea');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toBe('#0B0C0E');
    expect(manifest.theme_color).toBe('#0B0C0E');
    expect(manifest.start_url).toBe('/app/');
    expect(manifest.scope).toBe('/');
    expect(Array.isArray(manifest.icons) && manifest.icons.length > 0).toBe(true);
  });

  it('ships a valid service worker that skips cross-origin requests', () => {
    const sw = new TextDecoder().decode(readFileSync('public/sw.js'));
    // Parse check via Function constructor without executing.
    expect(() => new Function(sw)).not.toThrow();
    expect(sw).toContain('url.origin !== self.location.origin');
    expect(sw).toContain('/assets/');
  });
});
