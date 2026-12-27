import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { RocketComponent, RocketVehicle } from '../../core/types';
import type { Layout } from '../../console/viewport/layout';
import { arrange, breakupOf, restPose, stationOn } from './hang';
import { autoSpeed, curveAt } from './motion';
import { Heights, loadGround, onSurface, pickTiles, sunlit, tileXY, towardHills } from './realGround';

const part = (start: number, end: number) => ({ start, end, cg: (start + end) / 2, mass: 1 });
const rocket = (parts: [string, string, number, number, object?][]) => ({
  vehicle: { id: 'v', name: 'v', components: parts.map(([id, type, , , more]) => ({ id, type, name: id, ...more })) as unknown as RocketComponent[] } as RocketVehicle,
  layout: { length: Math.max(...parts.map((p) => p[3])), refR: 0.05, radiusAt: () => 0.05, parts: Object.fromEntries(parts.map(([id, , a, z]) => [id, part(a, z)])) } as Layout,
});
const dual = rocket([['nose', 'nosecone', 0, 0.5], ['pay', 'bodytube', 0.5, 1.2], ['band', 'bodytube', 1.2, 1.25], ['boost', 'bodytube', 1.25, 2.5], ['fins', 'trapezoidfinset', 2.3, 2.5], ['d', 'parachute', 1.3, 1.4, { deployRole: 'drogue', diameter: 0.5 }], ['m', 'parachute', 1.0, 1.15, { deployRole: 'main', diameter: 2 }]]);
const level = new THREE.Quaternion();
const at = (b: ReturnType<typeof breakupOf>, t: number) => arrange(b, { t, drogueAt: 10, mainAt: 30, turn: level, turnAtOpen: level });

describe('how the rocket comes apart', () => {
  it('cuts at the joint by each parachute and never leaves a lone coupler', () => {
    const b = breakupOf(dual.vehicle, dual.layout);
    expect(b.drogue).toBe(1.25);
    expect(b.main).toBe(0.5);
    expect(b.pieces.map((p) => [...p.ids])).toEqual([['nose'], ['pay', 'band', 'm'], ['boost', 'fins', 'd']]);
  });
  it('stays whole with no joint, no parachute, or parachutes the engine would refuse', () => {
    for (const r of [rocket([['t', 'bodytube', 0, 1], ['d', 'parachute', 0.4, 0.5, { diameter: 1 }]]), rocket([['n', 'nosecone', 0, 0.3], ['t', 'bodytube', 0.3, 1]]),
      rocket([['n', 'nosecone', 0, 0.3], ['t', 'bodytube', 0.3, 1], ['a', 'parachute', 0.4, 0.5, { deployRole: 'main' }], ['b', 'parachute', 0.4, 0.5, { deployRole: 'main' }]])]) {
      expect(breakupOf(r.vehicle, r.layout).pieces).toHaveLength(1);
      expect(at(breakupOf(r.vehicle, r.layout), 40).pieces).toHaveLength(1);
    }
  });
  it('does not jump when a parachute opens, and meets the recorded height once hanging', () => {
    const b = breakupOf(dual.vehicle, dual.layout);
    for (const open of [10, 30]) {
      const a = at(b, open - 1e-4), z = at(b, open + 1e-4);
      a.pieces.forEach((p, i) => expect(p.at.distanceTo(z.pieces[i].at)).toBeLessThan(0.01));
    }
    for (const t of [15, 25, 40, 70]) {
      const s = at(b, t);
      const ends = b.pieces.flatMap((p, i) => [stationOn(p, s.pieces[i], p.from).y, stationOn(p, s.pieces[i], p.to).y]);
      expect(Math.min(...ends)).toBeCloseTo(0, 6);
      expect(s.knot!.y).toBeGreaterThan(Math.max(...ends));
    }
  });
  it('keeps parts together until their own parachute parts them', () => {
    const b = breakupOf(dual.vehicle, dual.layout);
    const gap = (t: number) => { const s = at(b, t); return stationOn(b.pieces[0], s.pieces[0], 0.5).distanceTo(stationOn(b.pieces[1], s.pieces[1], 0.5)); };
    for (const t of [5, 10.4, 11, 20, 29.9]) expect(gap(t)).toBeLessThan(1e-6);
    expect(gap(40)).toBeGreaterThan(0.2);
  });
  it('lies on the ground it is given', () => {
    const b = breakupOf(dual.vehicle, dual.layout);
    for (const p of restPose(b, new THREE.Vector3(1, 0, 0), 0.05, (x) => x * 0.1)) expect(p.at.y).toBeCloseTo(p.at.x * 0.1 + 0.05, 9);
  });
});

describe('motion', () => {
  it('passes through every recorded sample and stays smooth between them', () => {
    const times = [0, 1, 3, 4], path = times.map((t) => [t * t, 0, 0] as [number, number, number]);
    times.forEach((t, i) => expect(curveAt(times, path, t)[0]).toBeCloseTo(path[i][0], 9));
    const speed = (t: number) => (curveAt(times, path, t + 1e-4)[0] - curveAt(times, path, t - 1e-4)[0]) / 2e-4;
    expect(Math.abs(speed(1 - 1e-3) - speed(1 + 1e-3))).toBeLessThan(0.05);
  });
  it('plays events in real time and hurries between them', () => {
    const events = [{ kind: 'apogee_drogue', t: 12 }, { kind: 'main', t: 60 }, { kind: 'touchdown', t: 120 }];
    for (const t of [0, 12, 14, 60, 119.5]) expect(autoSpeed(events, t, 120)).toBe(1);
    expect(autoSpeed(events, 40, 120)).toBeGreaterThan(5);
  });
});

describe('real ground tiles', () => {
  const site = { latDeg: 34.73, lonDeg: -86.59 };
  const reach = { minE: -250, maxE: 250, minN: -250, maxN: 250 };
  it('covers the pad once at the finest zoom, without overlaps', () => {
    const tiles = pickTiles(site, reach, 16);
    const over = tiles.filter((t) => { const [x, y] = tileXY(site, t.z); return Math.floor(x) === t.x && Math.floor(y) === t.y; });
    expect(over.map((t) => t.z)).toEqual([16]);
    expect(tiles.reduce((sum, t) => sum + 4 ** (9 - t.z), 0)).toBeCloseTo(9, 9);
  });
  it('stays under the tile limit for a long flight', () => {
    expect(pickTiles(site, { minE: -30000, maxE: 40000, minN: -20000, maxN: 30000 }, 16).length).toBeLessThanOrEqual(140);
  });
  it('lights slopes facing the north-west, and leaves level ground as photographed', () => {
    expect(sunlit(0, 0)).toBeCloseTo(1, 9);
    expect(sunlit(0.3, -0.3)).toBeGreaterThan(1.1);
    expect(sunlit(-0.3, 0.3)).toBeLessThan(0.8);
  });
  it('finds the hills, or says there are none', () => {
    expect(towardHills(() => 0)).toBeNull();
    expect(towardHills((e, n) => Math.max(0, 600 - Math.hypot(e - 6000, n) / 4))).toBeCloseTo(Math.PI / 2, 1);
  });
  it('reads heights from the drawn triangles', () => {
    expect(onSurface((u, v) => 3 * u - 2 * v + 7, 0.37, 0.81)).toBeCloseTo(3 * 0.37 - 2 * 0.81 + 7, 9);
    const m = new Float32Array(65536).map((_, i) => i % 256);
    expect(new Heights({ z: 1, x: 0, y: 0 }, m).at(0.5, 0.5)).toBeCloseTo(127.5, 4);
  });
  it('closes every decoded ImageBitmap when terrain loading fails or aborts', async () => {
    const bitmaps: { close: ReturnType<typeof vi.fn> }[] = [];
    const origFetch = globalThis.fetch;
    const origCreate = globalThis.createImageBitmap;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('terrarium')) return new Response(null, { status: 500 });
      return new Response(new Blob([new Uint8Array([1, 2, 3])]), { status: 200 });
    }) as typeof fetch;
    globalThis.createImageBitmap = vi.fn(async () => {
      const bm = { close: vi.fn() };
      bitmaps.push(bm);
      return bm as unknown as ImageBitmap;
    }) as typeof createImageBitmap;
    try {
      await expect(loadGround(site, reach, new AbortController().signal, () => {})).rejects.toThrow(/terrain heights/i);
      expect(bitmaps.length).toBeGreaterThan(0);
      for (const bm of bitmaps) expect(bm.close).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
      globalThis.createImageBitmap = origCreate;
    }
  });
});
