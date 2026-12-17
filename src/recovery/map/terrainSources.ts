/**
 * Wave 3a — License-clean 3D terrain DEM sources, commercial-safe open imagery,
 * Protomaps/PMTiles offline site-pack budget management, and deterministic
 * bilinear DEM sampling bridging directly into Wave 1's `TerrainGrid`.
 *
 * Licensing & ToS invariants:
 * - Zero `tile.openstreetmap.org` prefetching or offline caching (OSM volunteer
 *   tile usage policy prohibits bulk tile downloading).
 * - Commercial-safe open sources only: USGS 3DEP / NAIP (Public Domain),
 *   AWS Open Data Terrarium RGB DEM (USGS 3DEP / SRTM / Copernicus GLO-30),
 *   EOX Sentinel-2 Cloudless (CC-BY 4.0, attribution retained), and
 *   self-hosted/offline Protomaps PMTiles archives (`BSD-3-Clause` protocol).
 */

import type { TerrainGrid } from '../../sim/sixDofSimulator';

export type ImagerySourceId = 'usgs-naip' | 'eox-s2cloudless' | 'offline-pmtiles';
export type DemSourceId = 'aws-terrarium' | 'usgs-3dep-epqs' | 'offline-dem-patch';

export interface MapTileSourceSpec {
  id: ImagerySourceId | DemSourceId;
  label: string;
  tileUrlTemplate: string;
  attribution: string;
  license: string;
  maxZoom: number;
  region: 'CONUS' | 'Global' | 'Local';
  encoding?: 'terrarium';
  commercialSafe: true;
}

/** Forbidden tile hosts whose usage policies prohibit bulk prefetching or offline caching. */
const FORBIDDEN_TILE_HOSTS = [
  'tile.openstreetmap.org',
  'a.tile.openstreetmap.org',
  'b.tile.openstreetmap.org',
  'c.tile.openstreetmap.org',
];

/** Default & maximum offline PMTiles + DEM cache budget per launch site (MB). */
export const DEFAULT_PMTILES_SITE_BUDGET_MB = 64;
export const MAX_PMTILES_SITE_BUDGET_MB = 256;

export const IMAGERY_SOURCES: Record<ImagerySourceId, MapTileSourceSpec> = {
  'usgs-naip': {
    id: 'usgs-naip',
    label: 'USGS National Map Imagery (NAIP)',
    tileUrlTemplate:
      'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery: USGS The National Map (NAIP / Public Domain)',
    license: 'Public Domain (U.S. Government)',
    maxZoom: 16,
    region: 'CONUS',
    commercialSafe: true,
  },
  'eox-s2cloudless': {
    id: 'eox-s2cloudless',
    label: 'Sentinel-2 Cloudless (EOX)',
    tileUrlTemplate:
      'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg',
    attribution: 'Sentinel-2 cloudless by EOX IT Services GmbH (Copernicus Sentinel data, CC-BY 4.0)',
    license: 'CC-BY 4.0 (attribution required)',
    maxZoom: 14,
    region: 'Global',
    commercialSafe: true,
  },
  'offline-pmtiles': {
    id: 'offline-pmtiles',
    label: 'Offline PMTiles Site Pack',
    tileUrlTemplate: 'pmtiles://astraea-site-pack/{z}/{x}/{y}',
    attribution: 'Offline launch-site pack (Protomaps / Open Data, cached locally)',
    license: 'BSD-3-Clause PMTiles reader + user/site archive attribution',
    maxZoom: 15,
    region: 'Local',
    commercialSafe: true,
  },
};

export const DEM_SOURCES: Record<DemSourceId, MapTileSourceSpec> = {
  'aws-terrarium': {
    id: 'aws-terrarium',
    label: 'AWS Open Data Terrarium DEM (30 m)',
    tileUrlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    attribution: 'Terrain: Mapzen / AWS Open Data Terrarium (USGS 3DEP, SRTM, Copernicus GLO-30)',
    license: 'Open Data (attribution required)',
    maxZoom: 15,
    region: 'Global',
    encoding: 'terrarium',
    commercialSafe: true,
  },
  'usgs-3dep-epqs': {
    id: 'usgs-3dep-epqs',
    label: 'USGS 3DEP Elevation Point Query',
    tileUrlTemplate: 'https://epqs.nationalmap.gov/v1/json?x={lon}&y={lat}&wkid=4326&units=Meters',
    attribution: 'Elevation: USGS 3D Elevation Program (3DEP / Public Domain)',
    license: 'Public Domain (U.S. Government)',
    maxZoom: 16,
    region: 'CONUS',
    commercialSafe: true,
  },
  'offline-dem-patch': {
    id: 'offline-dem-patch',
    label: 'Cached Local 30 m DEM Patch',
    tileUrlTemplate: 'local://astraea-dem-patch',
    attribution: 'Cached local launch-site DEM patch (offline)',
    license: 'Derived from cached open DEM source',
    maxZoom: 15,
    region: 'Local',
    commercialSafe: true,
  },
};

/**
 * Fail-closed guard refusing tile URLs on volunteer servers that forbid bulk
 * caching / prefetching (notably `tile.openstreetmap.org`).
 */
export function assertCommercialSafeTileUrl(url: string): void {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error('Tile URL must not be empty.');
  }
  if (trimmed.startsWith('pmtiles://') || trimmed.startsWith('local://')) {
    return;
  }
  let parsed: URL;
  try {
    // Strip slippy-tile placeholders before URL parsing.
    parsed = new URL(trimmed.replace(/\{[^}]+\}/g, '0'));
  } catch {
    throw new Error(`Invalid tile URL: ${url}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (FORBIDDEN_TILE_HOSTS.some((bad) => host === bad || host.endsWith('.' + bad))) {
    throw new Error(
      `Tile host "${host}" is prohibited for prefetching/offline caching under its usage policy. Use USGS NAIP, Sentinel-2 Cloudless, or a self-built PMTiles archive.`,
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Tile URL must use HTTPS (got ${parsed.protocol}).`);
  }
}

/** Select the default commercial-safe imagery source for a pad coordinate. */
export function selectDefaultImagerySource(latDeg: number, lonDeg: number): ImagerySourceId {
  const inConus = latDeg >= 24.0 && latDeg <= 50.0 && lonDeg >= -125.0 && lonDeg <= -66.5;
  return inConus ? 'usgs-naip' : 'eox-s2cloudless';
}

/**
 * Decode Mapzen / AWS Terrarium 24-bit RGB elevation encoding to meters ASL:
 * `elevation_m = (R * 256 + G + B / 256) - 32768`.
 */
export function decodeTerrariumRgb(r: number, g: number, b: number): number {
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    throw new RangeError('Terrarium RGB channels must be finite numbers.');
  }
  if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) {
    throw new RangeError(`Terrarium RGB channel out of [0, 255]: (${r}, ${g}, ${b})`);
  }
  return r * 256 + g + b / 256 - 32768;
}

/** Encode elevation in meters ASL into AWS Terrarium RGB triplet (for fixtures/tests). */
export function encodeTerrariumRgb(elevationM: number): [number, number, number] {
  const shifted = Math.max(0, Math.min(65535.996, elevationM + 32768));
  const r = Math.floor(shifted / 256);
  const rem = shifted - r * 256;
  const g = Math.floor(rem);
  const b = Math.min(255, Math.round((rem - g) * 256));
  return [r, g, b];
}

/** Regular geodetic DEM patch stored for offline desert-launch operations. */
export interface TerrainDemPatch {
  /** Source identifier & attribution retained for provenance. */
  sourceId: DemSourceId;
  attribution: string;
  /** Minimum (south) latitude in degrees. */
  southLatDeg: number;
  /** Minimum (west) longitude in degrees. */
  westLonDeg: number;
  /** Latitude grid step (deg, positive northward). */
  dLatDeg: number;
  /** Longitude grid step (deg, positive eastward). */
  dLonDeg: number;
  /** Number of columns (west -> east). */
  nLon: number;
  /** Number of rows (south -> north). */
  nLat: number;
  /** Row-major elevations in meters ASL: index = iLat * nLon + iLon. */
  elevationsAslM: number[];
}

export function validateDemPatch(patch: TerrainDemPatch): void {
  if (!Number.isInteger(patch.nLon) || !Number.isInteger(patch.nLat) || patch.nLon < 2 || patch.nLat < 2) {
    throw new RangeError('DEM patch requires integer grid dimensions nLon >= 2 and nLat >= 2.');
  }
  if (!Number.isFinite(patch.dLatDeg) || patch.dLatDeg <= 0 || !Number.isFinite(patch.dLonDeg) || patch.dLonDeg <= 0) {
    throw new RangeError('DEM patch grid spacing dLatDeg and dLonDeg must be finite and positive.');
  }
  if (patch.elevationsAslM.length !== patch.nLon * patch.nLat) {
    throw new RangeError(
      `DEM patch length mismatch: expected ${patch.nLon * patch.nLat}, got ${patch.elevationsAslM.length}.`,
    );
  }
  for (let i = 0; i < patch.elevationsAslM.length; i++) {
    if (!Number.isFinite(patch.elevationsAslM[i])) {
      throw new RangeError(`DEM patch contains non-finite elevation at index ${i}.`);
    }
  }
}

/**
 * Deterministic bilinear elevation sampler (meters ASL) from a `TerrainDemPatch`.
 * Clamps out-of-bounds queries cleanly to the edge cell, matching Rust `TerrainGrid`.
 */
export function sampleDemPatchAslM(patch: TerrainDemPatch, latDeg: number, lonDeg: number): number {
  validateDemPatch(patch);
  const fx = Math.max(0, Math.min(patch.nLon - 1, (lonDeg - patch.westLonDeg) / patch.dLonDeg));
  const fy = Math.max(0, Math.min(patch.nLat - 1, (latDeg - patch.southLatDeg) / patch.dLatDeg));
  const ix0 = Math.min(Math.floor(fx), patch.nLon - 2);
  const iy0 = Math.min(Math.floor(fy), patch.nLat - 2);
  const u = fx - ix0;
  const v = fy - iy0;

  const h00 = patch.elevationsAslM[iy0 * patch.nLon + ix0];
  const h10 = patch.elevationsAslM[iy0 * patch.nLon + ix0 + 1];
  const h01 = patch.elevationsAslM[(iy0 + 1) * patch.nLon + ix0];
  const h11 = patch.elevationsAslM[(iy0 + 1) * patch.nLon + ix0 + 1];

  const h0 = h00 + u * (h10 - h00);
  const h1 = h01 + u * (h11 - h01);
  return h0 + v * (h1 - h0);
}

/**
 * Convert a geodetic `TerrainDemPatch` centered around `(padLatDeg, padLonDeg)` into
 * Wave 1's local ENU `TerrainGrid` (`heightsM` relative to pad elevation).
 */
export function demPatchToEngineTerrainGrid(
  patch: TerrainDemPatch,
  padLatDeg: number,
  padLonDeg: number,
  options?: { halfExtentM?: number; gridStepM?: number },
): { padElevationAslM: number; terrainGrid: TerrainGrid } {
  validateDemPatch(patch);
  const padElevationAslM = sampleDemPatchAslM(patch, padLatDeg, padLonDeg);
  const halfExtentM = Math.max(250, options?.halfExtentM ?? 5000);
  const gridStepM = Math.max(15, options?.gridStepM ?? 100);
  const nx = Math.max(2, Math.floor((2 * halfExtentM) / gridStepM) + 1);
  const ny = nx;
  const dxM = (2 * halfExtentM) / (nx - 1);
  const dyM = (2 * halfExtentM) / (ny - 1);
  const originXM = -halfExtentM;
  const originYM = -halfExtentM;

  const latRad = (padLatDeg * Math.PI) / 180;
  const a = 6378137.0;
  const e2 = 0.00669437999014;
  const sinLat = Math.sin(latRad);
  const denom = Math.sqrt(1 - e2 * sinLat * sinLat);
  const rN = a / denom;
  const rM = (a * (1 - e2)) / (denom * denom * denom);
  const mPerDegLat = (rM * Math.PI) / 180;
  const mPerDegLon = Math.max(1e-3, (rN * Math.cos(latRad) * Math.PI) / 180);

  const heightsM: number[] = new Array(nx * ny);
  for (let iy = 0; iy < ny; iy++) {
    const northM = originYM + iy * dyM;
    const lat = padLatDeg + northM / mPerDegLat;
    for (let ix = 0; ix < nx; ix++) {
      const eastM = originXM + ix * dxM;
      const lon = padLonDeg + eastM / mPerDegLon;
      heightsM[iy * nx + ix] = sampleDemPatchAslM(patch, lat, lon) - padElevationAslM;
    }
  }

  return {
    padElevationAslM,
    terrainGrid: {
      originXM,
      originYM,
      dxM,
      dyM,
      nx,
      ny,
      heightsM,
    },
  };
}

/** Offline desert-launch site bundle stored locally for airplane-mode recovery operations. */
export interface OfflineLaunchSitePack {
  schemaVersion: 1;
  siteId: string;
  siteName: string;
  padLatDeg: number;
  padLonDeg: number;
  padElevationAslM: number;
  radiusKm: number;
  cachedAtUTC: string;
  imagerySource: ImagerySourceId;
  demPatch: TerrainDemPatch;
  /** Optional PMTiles archive metadata (no OSM tile scraping!). */
  pmtiles?: {
    archiveName: string;
    sizeBytes: number;
    minZoom: number;
    maxZoom: number;
    attribution: string;
  };
  /** Optional cached FAA SUA GeoJSON features for offline airspace display. */
  faaSuaFeatureCount?: number;
  /** Total estimated storage footprint in bytes. */
  totalBytes: number;
}

export interface OfflineQuotaCheck {
  ok: boolean;
  budgetBytes: number;
  requestedBytes: number;
  remainingBytes: number;
  reason?: string;
}

/** Validate offline site pack size against explicit MB budget before caching. */
export function checkOfflineSiteBudget(
  requestedBytes: number,
  budgetMb: number = DEFAULT_PMTILES_SITE_BUDGET_MB,
  availableStorageBytes?: number,
): OfflineQuotaCheck {
  const clampedBudgetMb = Math.max(1, Math.min(MAX_PMTILES_SITE_BUDGET_MB, budgetMb));
  const budgetBytes = Math.round(clampedBudgetMb * 1024 * 1024);
  if (!Number.isFinite(requestedBytes) || requestedBytes < 0) {
    return {
      ok: false,
      budgetBytes,
      requestedBytes: 0,
      remainingBytes: budgetBytes,
      reason: 'Requested offline cache size must be a finite non-negative byte count.',
    };
  }
  if (requestedBytes > budgetBytes) {
    return {
      ok: false,
      budgetBytes,
      requestedBytes,
      remainingBytes: budgetBytes - requestedBytes,
      reason: `Site cache (${(requestedBytes / (1024 * 1024)).toFixed(1)} MB) exceeds configured ${clampedBudgetMb} MB per-site offline budget.`,
    };
  }
  if (
    availableStorageBytes !== undefined &&
    Number.isFinite(availableStorageBytes) &&
    requestedBytes > availableStorageBytes
  ) {
    return {
      ok: false,
      budgetBytes,
      requestedBytes,
      remainingBytes: availableStorageBytes - requestedBytes,
      reason: `Insufficient browser/desktop offline storage quota: need ${(requestedBytes / (1024 * 1024)).toFixed(1)} MB, only ${(availableStorageBytes / (1024 * 1024)).toFixed(1)} MB available.`,
    };
  }
  return {
    ok: true,
    budgetBytes,
    requestedBytes,
    remainingBytes: budgetBytes - requestedBytes,
  };
}

/**
 * Deterministic offline site-pack store backed by `localStorage` (or injected storage
 * adapter in Node/Vitest) with explicit per-site MB budget enforcement and fail-closed
 * quota error handling for airplane-mode recovery operations.
 */
export interface SitePackStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const SITE_PACK_STORAGE_PREFIX = 'astraea.offlineSitePack.v1:';
const SITE_PACK_INDEX_KEY = 'astraea.offlineSitePack.index.v1';

export class OfflineSiteCacheManager {
  private readonly storage: SitePackStorageAdapter;
  private readonly budgetMb: number;

  constructor(storage?: SitePackStorageAdapter, budgetMb: number = DEFAULT_PMTILES_SITE_BUDGET_MB) {
    if (storage) {
      this.storage = storage;
    } else if (typeof globalThis.localStorage !== 'undefined') {
      this.storage = globalThis.localStorage;
    } else {
      const mem = new Map<string, string>();
      this.storage = {
        getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => void mem.set(k, v),
        removeItem: (k) => void mem.delete(k),
      };
    }
    this.budgetMb = Math.max(1, Math.min(MAX_PMTILES_SITE_BUDGET_MB, budgetMb));
  }

  saveSitePack(pack: OfflineLaunchSitePack, availableStorageBytes?: number): OfflineQuotaCheck {
    validateDemPatch(pack.demPatch);
    assertCommercialSafeTileUrl(IMAGERY_SOURCES[pack.imagerySource].tileUrlTemplate);
    const serialized = JSON.stringify(pack);
    const actualBytes = Math.max(pack.totalBytes, new TextEncoder().encode(serialized).byteLength);
    const quota = checkOfflineSiteBudget(actualBytes, this.budgetMb, availableStorageBytes);
    if (!quota.ok) {
      return quota;
    }
    try {
      const updatedPack: OfflineLaunchSitePack = { ...pack, totalBytes: actualBytes };
      this.storage.setItem(SITE_PACK_STORAGE_PREFIX + pack.siteId, JSON.stringify(updatedPack));
      const ids = new Set(this.listSiteIds());
      ids.add(pack.siteId);
      this.storage.setItem(SITE_PACK_INDEX_KEY, JSON.stringify([...ids]));
      return quota;
    } catch (err) {
      return {
        ok: false,
        budgetBytes: quota.budgetBytes,
        requestedBytes: actualBytes,
        remainingBytes: 0,
        reason: `Offline storage write failed (quota exceeded or blocked): ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  loadSitePack(siteId: string): OfflineLaunchSitePack | null {
    const raw = this.storage.getItem(SITE_PACK_STORAGE_PREFIX + siteId);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as OfflineLaunchSitePack;
      if (parsed.schemaVersion !== 1 || !parsed.demPatch) return null;
      validateDemPatch(parsed.demPatch);
      return parsed;
    } catch {
      return null;
    }
  }

  deleteSitePack(siteId: string): void {
    this.storage.removeItem(SITE_PACK_STORAGE_PREFIX + siteId);
    const ids = this.listSiteIds().filter((id) => id !== siteId);
    this.storage.setItem(SITE_PACK_INDEX_KEY, JSON.stringify(ids));
  }

  listSiteIds(): string[] {
    const raw = this.storage.getItem(SITE_PACK_INDEX_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }
}

/** Build a deterministic flat or sloped local DEM patch around a launch pad (offline fallback). */
export function buildLocalSyntheticDemPatch(
  padLatDeg: number,
  padLonDeg: number,
  padElevationAslM: number,
  options?: { halfSpanDeg?: number; gridSize?: number; slopeNorthMPerKm?: number; slopeEastMPerKm?: number },
): TerrainDemPatch {
  const halfSpanDeg = Math.max(0.01, options?.halfSpanDeg ?? 0.08);
  const n = Math.max(3, Math.min(65, Math.round(options?.gridSize ?? 17)));
  const southLatDeg = padLatDeg - halfSpanDeg;
  const westLonDeg = padLonDeg - halfSpanDeg;
  const dLatDeg = (2 * halfSpanDeg) / (n - 1);
  const dLonDeg = (2 * halfSpanDeg) / (n - 1);
  const slopeNorth = options?.slopeNorthMPerKm ?? 0;
  const slopeEast = options?.slopeEastMPerKm ?? 0;

  const cosLat = Math.max(0.05, Math.cos((padLatDeg * Math.PI) / 180));
  const elevationsAslM: number[] = new Array(n * n);
  for (let iy = 0; iy < n; iy++) {
    const lat = southLatDeg + iy * dLatDeg;
    const dNorthKm = (lat - padLatDeg) * 111.132;
    for (let ix = 0; ix < n; ix++) {
      const lon = westLonDeg + ix * dLonDeg;
      const dEastKm = (lon - padLonDeg) * 111.32 * cosLat;
      elevationsAslM[iy * n + ix] = padElevationAslM + dNorthKm * slopeNorth + dEastKm * slopeEast;
    }
  }
  return {
    sourceId: 'offline-dem-patch',
    attribution: DEM_SOURCES['offline-dem-patch'].attribution,
    southLatDeg,
    westLonDeg,
    dLatDeg,
    dLonDeg,
    nLon: n,
    nLat: n,
    elevationsAslM,
  };
}

/** Build a MapLibre GL JS raster/3D-terrain style specification using commercial-safe sources. */
export function buildMapLibreStyle(options: {
  imagerySource: ImagerySourceId;
  enableTerrain3d: boolean;
  pmtilesUrl?: string;
}): Record<string, unknown> {
  const imgSpec = IMAGERY_SOURCES[options.imagerySource];
  const imageryTileUrl =
    options.imagerySource === 'offline-pmtiles' && options.pmtilesUrl
      ? options.pmtilesUrl
      : imgSpec.tileUrlTemplate;
  assertCommercialSafeTileUrl(imageryTileUrl);

  const sources: Record<string, unknown> = {
    'astraea-imagery': {
      type: 'raster',
      tiles: [imageryTileUrl],
      tileSize: 256,
      maxzoom: imgSpec.maxZoom,
      attribution: imgSpec.attribution,
    },
  };

  if (options.enableTerrain3d && options.imagerySource !== 'offline-pmtiles') {
    const demSpec = DEM_SOURCES['aws-terrarium'];
    assertCommercialSafeTileUrl(demSpec.tileUrlTemplate);
    sources['astraea-terrain-dem'] = {
      type: 'raster-dem',
      tiles: [demSpec.tileUrlTemplate],
      tileSize: 256,
      maxzoom: demSpec.maxZoom,
      encoding: 'terrarium',
      attribution: demSpec.attribution,
    };
  }

  return {
    version: 8,
    sources,
    ...(options.enableTerrain3d && options.imagerySource !== 'offline-pmtiles'
      ? { terrain: { source: 'astraea-terrain-dem', exaggeration: 1.0 } }
      : {}),
    layers: [
      {
        id: 'astraea-imagery-layer',
        type: 'raster',
        source: 'astraea-imagery',
        minzoom: 0,
        maxzoom: 22,
      },
    ],
  };
}
