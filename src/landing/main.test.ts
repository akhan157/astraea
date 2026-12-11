import { describe, expect, it } from 'vitest';
import { DRAG_DATASETS, detectOs, interpolateDrag } from './main';

describe('landing download detection', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 'windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)', 'MacIntel', 'mac'],
    ['Mozilla/5.0 (X11; Linux x86_64)', 'Linux x86_64', 'linux'],
    ['', 'macOS', 'mac'],
  ] as const)('%s -> %s', (ua, platform, os) => {
    expect(detectOs(ua, platform)).toBe(os);
  });

  it('offers no desktop download label on phones and tablets', () => {
    expect(detectOs('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 'Linux armv8l')).toBeNull();
    expect(detectOs('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone')).toBeNull();
    expect(detectOs('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 'MacIntel')).toBeNull();
  });
});

describe('landing aerodynamics drag lab interpolation', () => {
  it('preserves exact subsonic parity at M = 0.80 across all Matrix A datasets', () => {
    for (const pts of Object.values(DRAG_DATASETS)) {
      const sub = interpolateDrag(pts, 0.8);
      expect(sub.rans).toBe(sub.classic);
    }
  });

  it('interpolates smoothly between Mach stations and clamps at endpoints', () => {
    const pts = DRAG_DATASETS.bt8;
    expect(interpolateDrag(pts, 0.5).mach).toBe(0.8);
    expect(interpolateDrag(pts, 3.0).mach).toBe(2.0);
    const mid = interpolateDrag(pts, 1.1);
    expect(mid.rans).toBeGreaterThan(0.22);
    expect(mid.rans).toBeLessThan(0.25);
    expect(Math.abs(mid.rans - mid.su2)).toBeLessThan(Math.abs(mid.classic - mid.su2));
  });
});
