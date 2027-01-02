/**
 * The launch site's real ground for the 3D flight: aerial photos and terrain
 * heights from the same licence-checked sources as the Landing map, fetched
 * only when asked. Fine tiles under the flight, coarser ones out to the horizon.
 */
import * as THREE from 'three';
import { assertCommercialSafeTileUrl, decodeTerrariumRgb, DEM_SOURCES, IMAGERY_SOURCES, selectDefaultImagerySource, type ImagerySourceId } from '../../recovery/map/terrainSources';
import { enuToLatLon, latLonToEnu } from '../../recovery/map/recoveryGeoJson';

export interface Site { latDeg: number; lonDeg: number }
export interface Tile { z: number; x: number; y: number }
/** Ground the flight covers, metres east and north of the pad. */
export interface Reach { minE: number; maxE: number; minN: number; maxN: number }

const lonOf = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
export const tileXY = (site: Site, z: number): [number, number] => {
  const s = Math.sin((site.latDeg * Math.PI) / 180);
  return [((site.lonDeg + 180) / 360) * 2 ** z, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z];
};
const COARSE = 9;
const MOST = 140;
const HEIGHT_ZOOM = DEM_SOURCES['aws-terrarium'].maxZoom;

/** Tiles that cover the site without overlap, finest under the flight. Never more than `MOST`. */
export function pickTiles(site: Site, reach: Reach, maxZoom: number): Tile[] {
  const spanM = Math.max(reach.maxE - reach.minE, reach.maxN - reach.minN);
  for (let finest = maxZoom; ; finest--) {
    const out: Tile[] = [];
    const visit = (t: Tile) => {
      const nw = latLonToEnu(site, latOf(t.y, t.z), lonOf(t.x, t.z)), se = latLonToEnu(site, latOf(t.y + 1, t.z), lonOf(t.x + 1, t.z));
      const de = Math.max(nw.eastM - reach.maxE, reach.minE - se.eastM, 0), dn = Math.max(se.northM - reach.maxN, reach.minN - nw.northM, 0);
      if (t.z < finest && Math.hypot(de, dn) < (se.eastM - nw.eastM) * (t.z < 12 ? 0.8 : 0.4) && out.length <= MOST) {
        for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) visit({ z: t.z + 1, x: t.x * 2 + i, y: t.y * 2 + j });
      } else out.push(t);
    };
    const [cx, cy] = tileXY(site, COARSE).map(Math.floor);
    const n = 2 ** COARSE;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (cy + dy >= 0 && cy + dy < n) visit({ z: COARSE, x: (cx + dx + n) % n, y: cy + dy });
    if (out.length <= MOST || finest <= COARSE + 1 || spanM === Infinity) return out;
  }
}

/** One 256 x 256 tile of heights, metres above sea level. */
export class Heights {
  constructor(readonly tile: Tile, readonly m: Float32Array) {}
  /** `x`, `y` in this zoom's tile units. */
  at(x: number, y: number): number {
    const px = Math.max(0, Math.min(255, (x - this.tile.x) * 256 - 0.5)), py = Math.max(0, Math.min(255, (y - this.tile.y) * 256 - 0.5));
    const i = Math.min(254, Math.floor(px)), j = Math.min(254, Math.floor(py)), u = px - i, v = py - j, r = j * 256 + i;
    return (this.m[r] * (1 - u) + this.m[r + 1] * u) * (1 - v) + (this.m[r + 256] * (1 - u) + this.m[r + 257] * u) * v;
  }
}

export interface Ground {
  group: THREE.Group;
  /** Metres above the pad's own ground, or 0 where nothing was loaded. */
  heightAt: (east: number, north: number) => number;
  padAslM: number;
  attribution: string;
  missing: number;
  dispose: () => void;
}

const key = (t: Tile) => `${t.z}/${t.x}/${t.y}`;
const urlOf = (template: string, t: Tile) => { const u = template.replace('{z}', `${t.z}`).replace('{x}', `${t.x}`).replace('{y}', `${t.y}`); assertCommercialSafeTileUrl(u); return u; };

async function bitmap(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const r = await fetch(url, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (!r.ok) throw new Error(`Tile ${r.status}`);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

async function heights(t: Tile, signal: AbortSignal): Promise<Heights> {
  const img = await bitmap(urlOf(DEM_SOURCES['aws-terrarium'].tileUrlTemplate, t), signal);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  img.close();
  const { data } = ctx.getImageData(0, 0, 256, 256);
  const m = new Float32Array(256 * 256);
  for (let i = 0; i < m.length; i++) m[i] = decodeTerrariumRgb(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  return new Heights(t, m);
}

/** Run at most `width` at once; a failed job gives null. */
async function pool<T, R>(jobs: readonly T[], width: number, run: (job: T) => Promise<R>): Promise<(R | null)[]> {
  const out: (R | null)[] = new Array(jobs.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => { while (next < jobs.length) { const i = next++; try { out[i] = await run(jobs[i]); } catch { out[i] = null; } } }));
  return out;
}

const SEG = 48;

/** Height of the drawn surface at `u`, `v` across a tile whose corners sit on `height`: each cell is two flat triangles. */
export function onSurface(height: (u: number, v: number) => number, u: number, v: number): number {
  const i = Math.min(SEG - 1, Math.floor(u * SEG)), j = Math.min(SEG - 1, Math.floor(v * SEG)), a = u * SEG - i, b = v * SEG - j;
  const h = (di: number, dj: number) => height((i + di) / SEG, (j + dj) / SEG);
  const right = h(1, 0), below = h(0, 1);
  if (a + b <= 1) { const h0 = h(0, 0); return h0 + a * (right - h0) + b * (below - h0); }
  const h1 = h(1, 1);
  return h1 + (1 - a) * (below - h1) + (1 - b) * (right - h1);
}

/** How much brighter or darker than level ground a slope is, rising `east` and `north` metres per metre, under a low sun in the north-west as on printed relief maps. */
export function sunlit(east: number, north: number): number {
  const x = -east * 1.6, y = -north * 1.6, up = 0.62;
  return Math.max(0.45, Math.min(1.35, (x * -0.555 + y * 0.555 + up) / Math.hypot(x, y, 1) / up));
}

/** Photos stop at about two metres a dot. Up close, a little grain keeps the ground from turning to fog; it fades out by 250 m. */
function grain(m: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float shade;\nvarying float vShade;\nvarying vec3 vGround;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.)).xyz;\nvShade = shade;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vGround;
      varying float vShade;
      float gHash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
      float gNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(gHash(i),gHash(i+vec2(1,0)),f.x),mix(gHash(i+vec2(0,1)),gHash(i+vec2(1,1)),f.x),f.y); }
      float gLayer(float s){ float px = fwidth(vGround.x/s)+fwidth(vGround.z/s); return (gNoise(vGround.xz/s)-.5)*(1.-smoothstep(.25,.9,px)); }`)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vShade;\ndiffuseColor.rgb *= 1. + (gLayer(1.9)*.22 + gLayer(.45)*.24 + gLayer(.09)*.2) * (1.-smoothstep(40.,250.,length(vGround-cameraPosition)));');
  };
  m.customProgramCacheKey = () => 'ground-grain';
  return m;
}

function tileMesh(site: Site, t: Tile, dem: Heights | null, padAslM: number, photo: ImageBitmap | null): THREE.Mesh {
  const row = SEG + 3; // one extra ring, dropped to hide cracks between tile sizes
  const pos = new Float32Array(row * row * 3), uv = new Float32Array(row * row * 2), shade = new Float32Array(row * row);
  const wide = 40075016 * Math.cos((site.latDeg * Math.PI) / 180) / 2 ** t.z;
  const skirt = wide * 0.012 + 3;
  for (let j = 0; j < row; j++) for (let i = 0; i < row; i++) {
    const u = Math.max(0, Math.min(1, (i - 1) / SEG)), v = Math.max(0, Math.min(1, (j - 1) / SEG));
    const edge = i === 0 || j === 0 || i === row - 1 || j === row - 1;
    const { eastM, northM } = latLonToEnu(site, latOf(t.y + v, t.z), lonOf(t.x + u, t.z));
    const k = dem ? 2 ** (t.z - dem.tile.z) : 1;
    const high = (du: number, dv: number) => (dem ? dem.at((t.x + u + du) / k, (t.y + v + dv) / k) : padAslM);
    const h = high(0, 0) - padAslM;
    const d = 1 / SEG, span = 2 * d * wide;
    shade[j * row + i] = sunlit((high(d, 0) - high(-d, 0)) / span, (high(0, -d) - high(0, d)) / span);
    pos.set([eastM, h - (edge ? skirt : 0), -northM], (j * row + i) * 3);
    uv.set([u, v], (j * row + i) * 2);
  }
  const index: number[] = [];
  for (let j = 0; j < row - 1; j++) for (let i = 0; i < row - 1; i++) { const a = j * row + i; index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('shade', new THREE.BufferAttribute(shade, 1));
  geo.setIndex(index);
  let map: THREE.Texture | null = null;
  if (photo) {
    map = new THREE.Texture(photo);
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    map.needsUpdate = true;
  }
  return new THREE.Mesh(geo, grain(new THREE.MeshBasicMaterial({ map, color: map ? '#ffffff' : '#7d8468', toneMapped: false })));
}

export async function loadGround(site: Site, reach: Reach, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<Ground> {
  const closePhotos = (photos: (ImageBitmap | null)[]) => photos.forEach((p) => p?.close());
  const load = async (sourceId: ImagerySourceId) => {
    const source = IMAGERY_SOURCES[sourceId];
    const tiles = pickTiles(site, reach, source.maxZoom);
    let done = 0;
    const photos = await pool(tiles, 10, async (t) => {
      try {
        const img = await bitmap(urlOf(source.tileUrlTemplate, t), signal);
        if (signal.aborted) { img.close(); return null; }
        return img;
      } finally {
        if (!signal.aborted) onProgress(++done, tiles.length);
      }
    });
    return { source, tiles, photos, missing: photos.filter((p) => !p).length };
  };
  let got = await load(selectDefaultImagerySource(site.latDeg, site.lonDeg));
  try {
    signal.throwIfAborted();
    // The US photos stop at the border; the worldwide set covers the rest, less sharply.
    if (got.missing > got.tiles.length / 4 && got.source.id === 'usgs-naip') { closePhotos(got.photos); got = await load('eox-s2cloudless-2016'); }
    signal.throwIfAborted();
    if (got.missing > got.tiles.length / 2) throw new Error('The map photos did not load.');

    const demTile = (t: Tile): Tile => { const k = Math.max(0, t.z - HEIGHT_ZOOM); return { z: t.z - k, x: t.x >> k, y: t.y >> k }; };
    const wanted = [...new Map(got.tiles.map((t) => [key(demTile(t)), demTile(t)])).values()];
    const dems = new Map((await pool(wanted, 10, (t) => heights(t, signal))).flatMap((h) => (h ? [[key(h.tile), h] as const] : [])));
    signal.throwIfAborted();
    // Read heights off the drawn triangles, not the finer data under them, so nothing sinks into or floats over the picture.
    const drawn = got.tiles.map((tile) => ({ tile, dem: dems.get(key(demTile(tile))) ?? null })).sort((a, b) => b.tile.z - a.tile.z);
    const asl = (east: number, north: number): number | null => {
      const at = enuToLatLon(site, east, north);
      for (const { tile, dem } of drawn) {
        const [x, y] = tileXY(at, tile.z);
        if (Math.floor(x) !== tile.x || Math.floor(y) !== tile.y) continue;
        return dem && onSurface((u, v) => { const k = 2 ** (tile.z - dem.tile.z); return dem.at((tile.x + u) / k, (tile.y + v) / k); }, x - tile.x, y - tile.y);
      }
      return null;
    };
    const padAslM = asl(0, 0);
    if (padAslM === null) throw new Error('The terrain heights did not load.');
    const group = new THREE.Group();
    got.tiles.forEach((t, i) => group.add(tileMesh(site, t, dems.get(key(demTile(t))) ?? null, padAslM, got.photos[i])));
    return {
      group, padAslM, missing: got.missing,
      heightAt: (e, n) => { const h = asl(e, n); return h === null ? 0 : h - padAslM; },
      attribution: `${got.source.attribution} · ${DEM_SOURCES['aws-terrarium'].attribution}`,
      dispose: () => group.children.forEach((c) => { const m = c as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; m.geometry.dispose(); (m.material.map?.image as ImageBitmap | undefined)?.close?.(); m.material.map?.dispose(); m.material.dispose(); }),
    };
  } catch (err) {
    closePhotos(got.photos);
    throw err;
  }
}

/** Compass direction, radians from north, in which the land stands highest against the sky. Null where it is all but level. */
export function towardHills(heightAt: (east: number, north: number) => number): number | null {
  let best = { bearing: 0, rise: 0.008 }, found = false;
  for (let i = 0; i < 36; i++) {
    const bearing = (i / 36) * 2 * Math.PI;
    for (const far of [1500, 2500, 4000, 6000, 9000, 13000, 18000, 25000]) {
      const rise = heightAt(Math.sin(bearing) * far, Math.cos(bearing) * far) / far;
      if (rise > best.rise) { best = { bearing, rise }; found = true; }
    }
  }
  return found ? best.bearing : null;
}
