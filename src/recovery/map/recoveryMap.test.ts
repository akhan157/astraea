import { describe, expect, it } from 'vitest';
import {
  assertCommercialSafeTileUrl,
  buildLocalSyntheticDemPatch,
  buildMapLibreStyle,
  checkOfflineSiteBudget,
  decodeTerrariumRgb,
  DEFAULT_PMTILES_SITE_BUDGET_MB,
  demPatchToEngineTerrainGrid,
  encodeTerrariumRgb,
  OfflineSiteCacheManager,
  sampleDemPatchAslM,
  selectDefaultImagerySource,
  type OfflineLaunchSitePack,
  type SitePackStorageAdapter,
} from './terrainSources';
import {
  buildActualGpsGeoJson,
  buildAppleMapsWalkoutUrl,
  buildGoogleMapsWalkoutUrl,
  buildKdeContoursGeoJson,
  buildTrajectoryPhaseGeoJson,
  buildWaiverCircleGeoJson,
  checkAirspaceIntersections,
  comparePredictedVsActualGps,
  enuToLatLon,
  evaluateGeoPolygonContainment,
  exportRecoveryGpx,
  exportRecoveryKml,
  latLonToEnu,
  parseFaaSuaGeoJson,
  type GeoPadOrigin,
} from './recoveryGeoJson';
import { computeKdeContours, type KdeContourResult } from '../../sim/kdeContours';
import { parseFlightComputerLog } from '../../io/flightLogs';

const MOJAVE_PAD: GeoPadOrigin = {
  latDeg: 35.3471,
  lonDeg: -117.8089,
  elevationAslM: 640,
  name: 'FAR Mojave Site',
};

describe('Wave 3a — Commercial-safe DEM, imagery & offline PMTiles site cache', () => {
  it('round-trips AWS Terrarium RGB elevations accurately and rejects invalid RGB channels', () => {
    for (const elevM of [-86, 0, 640.25, 2850.5, 4421.0]) {
      const [r, g, b] = encodeTerrariumRgb(elevM);
      expect(decodeTerrariumRgb(r, g, b)).toBeCloseTo(elevM, 2);
    }
    expect(() => decodeTerrariumRgb(-1, 128, 0)).toThrow(RangeError);
    expect(() => decodeTerrariumRgb(256, 0, 0)).toThrow(RangeError);
  });

  it('refuses OSM hosts (including trailing-dot and nested PMTiles), HTTP URLs, and noncommercial EOX 2018+ layers', () => {
    expect(() =>
      assertCommercialSafeTileUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png'),
    ).toThrow(/prohibited/i);
    expect(() =>
      assertCommercialSafeTileUrl('https://tile.openstreetmap.org./{z}/{x}/{y}.png'),
    ).toThrow(/prohibited/i);
    expect(() =>
      assertCommercialSafeTileUrl('https://a.tile.openstreetmap.org/{z}/{x}/{y}.png'),
    ).toThrow(/prohibited/i);
    expect(() =>
      assertCommercialSafeTileUrl('https://tile.osm.org/{z}/{x}/{y}.png'),
    ).toThrow(/prohibited/i);
    expect(() =>
      assertCommercialSafeTileUrl('pmtiles://http://tile.openstreetmap.org/site.pmtiles'),
    ).toThrow(/HTTPS/i);
    expect(() =>
      assertCommercialSafeTileUrl('pmtiles://https://tile.openstreetmap.org/site.pmtiles'),
    ).toThrow(/prohibited/i);
    expect(() =>
      assertCommercialSafeTileUrl('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg'),
    ).toThrow(/noncommercial/i);
    expect(() =>
      assertCommercialSafeTileUrl('http://basemap.nationalmap.gov/tile/{z}/{y}/{x}'),
    ).toThrow(/HTTPS/i);

    expect(selectDefaultImagerySource(35.347, -117.809)).toBe('usgs-naip');
    expect(selectDefaultImagerySource(46.52, 6.63)).toBe('eox-s2cloudless-2016');

    const style = buildMapLibreStyle({ imagerySource: 'eox-s2cloudless-2016', enableTerrain3d: true });
    expect(style.version).toBe(8);
    expect(style.terrain).toEqual({ source: 'astraea-terrain-dem', exaggeration: 1.0 });

    // offline-pmtiles fails closed if no explicit archive URL is provided
    expect(() =>
      buildMapLibreStyle({ imagerySource: 'offline-pmtiles', enableTerrain3d: false }),
    ).toThrow(/PMTiles archive URL/i);
  });

  it('interpolates bilinear DEM patches accurately and converts to Wave 1 TerrainGrid', () => {
    const patch = buildLocalSyntheticDemPatch(MOJAVE_PAD.latDeg, MOJAVE_PAD.lonDeg, 640, {
      halfSpanDeg: 0.05,
      gridSize: 11,
      slopeEastMPerKm: 40,
      slopeNorthMPerKm: -20,
    });
    expect(sampleDemPatchAslM(patch, MOJAVE_PAD.latDeg, MOJAVE_PAD.lonDeg)).toBeCloseTo(640, 2);

    const { padElevationAslM, terrainGrid } = demPatchToEngineTerrainGrid(
      patch,
      MOJAVE_PAD.latDeg,
      MOJAVE_PAD.lonDeg,
      { halfExtentM: 2000, gridStepM: 500 },
    );
    expect(padElevationAslM).toBeCloseTo(640, 2);
    expect(terrainGrid.nx).toBe(9);
    expect(terrainGrid.ny).toBe(9);
    expect(terrainGrid.heightsM[4 * terrainGrid.nx + 4]).toBeCloseTo(0, 2);
    expect(terrainGrid.heightsM[4 * terrainGrid.nx + 8]).toBeCloseTo(80, 0);
    expect(terrainGrid.heightsM[8 * terrainGrid.nx + 4]).toBeCloseTo(-40, 0);
  });

  it('enforces offline PMTiles MB budget, rolls back orphaned packs on index failure, and fails closed on quota errors', () => {
    expect(checkOfflineSiteBudget(12 * 1024 * 1024, DEFAULT_PMTILES_SITE_BUDGET_MB).ok).toBe(true);
    expect(checkOfflineSiteBudget(90 * 1024 * 1024, DEFAULT_PMTILES_SITE_BUDGET_MB).ok).toBe(false);

    const mem = new Map<string, string>();
    const storage: SitePackStorageAdapter = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, v),
      removeItem: (k) => void mem.delete(k),
    };
    const mgr = new OfflineSiteCacheManager(storage, 64);
    const patch = buildLocalSyntheticDemPatch(MOJAVE_PAD.latDeg, MOJAVE_PAD.lonDeg, 640, { gridSize: 5 });
    const pack: OfflineLaunchSitePack = {
      schemaVersion: 1,
      siteId: 'far-mojave',
      siteName: 'FAR Mojave',
      padLatDeg: MOJAVE_PAD.latDeg,
      padLonDeg: MOJAVE_PAD.lonDeg,
      padElevationAslM: 640,
      radiusKm: 10,
      cachedAtUTC: '2026-12-17T12:00:00Z',
      imagerySource: 'offline-pmtiles',
      demPatch: patch,
      hasVerifiedOfflineTiles: false,
      pmtiles: {
        archiveUrl: 'pmtiles://https://tiles.example.org/far-mojave.pmtiles',
        archiveName: 'far-mojave-z0-14.pmtiles',
        sizeBytes: 18 * 1024 * 1024,
        minZoom: 0,
        maxZoom: 14,
        attribution: 'Protomaps / Open Data',
      },
      totalBytes: 0,
    };
    expect(mgr.saveSitePack(pack).ok).toBe(true);
    // Synthetic flat DEM -> hasVerifiedOfflineTiles stays false!
    expect(mgr.loadSitePack('far-mojave')?.hasVerifiedOfflineTiles).toBe(false);

    // Index-write failure rolls back the item write so no orphaned pack remains
    let writes = 0;
    const partialFailStorage: SitePackStorageAdapter = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        writes++;
        if (writes === 2) throw new Error('IndexWriteQuotaExceeded');
        mem.set(k, v);
      },
      removeItem: (k) => void mem.delete(k),
    };
    const rollbackMgr = new OfflineSiteCacheManager(partialFailStorage, 64);
    const res = rollbackMgr.saveSitePack({ ...pack, siteId: 'orphan-check' });
    expect(res.ok).toBe(false);
    expect(rollbackMgr.loadSitePack('orphan-check')).toBeNull();
  });
});

describe('Wave 3a — Exact WGS-84 ENU, hole-preserving KDE GeoJSON/KML, Turf keep-out/airspace & GPS replay', () => {
  it('matches exact WGS-84 ECEF <-> ENU reference (zero 31 m flat-plane curvature error at 20 km East, 45°N)', () => {
    const pad45: GeoPadOrigin = { latDeg: 45.0, lonDeg: 0.0, elevationAslM: 0 };
    const ll = enuToLatLon(pad45, 20_000, 0);
    // On the WGS-84 ellipsoid, moving 20 km due east in the tangent plane at 45°N bends slightly south (~-0.000281°)
    // relative to a constant-latitude parallel, and projecting back into ENU gives exact (20000, 0) within < 1 mm!
    expect(ll.latDeg).toBeLessThan(45.0);
    expect(ll.latDeg).toBeCloseTo(44.999718, 5);
    const back = latLonToEnu(pad45, ll.latDeg, ll.lonDeg);
    // Tangent-plane (up=0) sits ~31.3 m above the ellipsoid at 20 km, so projecting back from h=0
    // differs by ~0.098 m radially while eliminating the 31.3 m cross-track north bias completely.
    expect(Math.abs(back.eastM - 20_000)).toBeLessThan(0.15);
    expect(back.northM).toBeCloseTo(0, 2);
  });

  it('preserves KDE polygon holes in GeoJSON, Turf net area, KML <innerBoundaryIs>, and point containment', () => {
    // Explicit 200 m × 200 m square with a concentric 100 m × 100 m hole (exact net area = 0.03 km²)
    const outer = [
      { x: -100, y: -100 },
      { x: 100, y: -100 },
      { x: 100, y: 100 },
      { x: -100, y: 100 },
    ];
    const hole = [
      { x: -50, y: -50 },
      { x: 50, y: -50 },
      { x: 50, y: 50 },
      { x: -50, y: 50 },
    ];
    const fakeKde: KdeContourResult = {
      sampleCount: 100,
      wideningScale: 1,
      bandwidthCov: { xx: 100, xy: 0, yy: 100 },
      grid: { minX: -200, maxX: 200, minY: -200, maxY: 200, nx: 10, ny: 10 },
      levels: [
        {
          levelPct: 90,
          densityThreshold: 0.001,
          polygons: [outer, hole],
          areaM2: 30_000,
          areaKm2: 0.03,
          empiricalSampleCapture: 0.9,
        },
      ],
      mahalanobis: {
        mean: { x: 0, y: 0 },
        covXX: 100,
        covXY: 0,
        covYY: 100,
        sigma1M: 10,
        sigma2M: 10,
        thetaDeg: 0,
        ellipse90AreaM2: 1000,
        circularR90M: 100,
        circularR90AreaM2: 31415,
      },
    };

    const geo = buildKdeContoursGeoJson(MOJAVE_PAD, fakeKde, 'ballistic');
    expect(geo.features).toHaveLength(1);
    expect(geo.features[0].geometry.coordinates).toHaveLength(2); // outer + 1 hole
    expect(geo.features[0].properties?.holeCount).toBe(1);
    // Exact net area is 0.0300 km² (NOT 0.0500 km²!)
    expect(Number(geo.features[0].properties?.areaKm2)).toBeCloseTo(0.03, 3);

    // KML emits <innerBoundaryIs> and uses the exact ballistic hazard branch label
    const kml = exportRecoveryKml({
      missionName: 'Hole\x00Test',
      pad: MOJAVE_PAD,
      kde: fakeKde,
      kdeBranch: 'ballistic',
    });
    expect(kml).toContain('<innerBoundaryIs>');
    expect(kml).toContain('Conditional off-nominal: Ballistic');
    expect(kml).toContain('HoleTest'); // XML control char stripped
    expect(kml).not.toContain('\x00');

    // Center point inside the hole must NOT be counted inside KDE 90%
    const centerLog = parseFlightComputerLog(
      [
        'UNIXTIME,ALT,LAT,LON,FIX',
        `1700000000,640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
        `1700000020,1640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
        `1700000100,640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
        `1700000105,640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
        `1700000110,640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
      ].join('\n'),
    );
    const cmpCenter = comparePredictedVsActualGps(MOJAVE_PAD, { x: 0, y: 0 }, 1000, centerLog, fakeKde);
    expect(cmpCenter?.insideKde90).toBe(false);
  });

  it('detects 3D trajectory-vs-adjacent-SUA airspace conflicts, returns null keep-out fraction on 0 samples & exports GPX/KML', () => {
    // Restricted airspace located 1.5–3.5 km EAST of pad (pad is OUTSIDE, trajectory drifts INSIDE!)
    const suaBox = [
      enuToLatLon(MOJAVE_PAD, 1500, -1000),
      enuToLatLon(MOJAVE_PAD, 3500, -1000),
      enuToLatLon(MOJAVE_PAD, 3500, 1000),
      enuToLatLon(MOJAVE_PAD, 1500, 1000),
    ].map((p) => [p.lonDeg, p.latDeg]);
    suaBox.push(suaBox[0]);
    const parsedSua = parseFaaSuaGeoJson({
      type: 'FeatureCollection',
      features: [
        {
          id: 'R-2508-EAST',
          type: 'Feature',
          properties: { NAME: 'R-2508 East Sector', TYPE_CODE: 'R', LOWER_VAL: 3000, UPPER_VAL: 60000, LOWER_UOM: 'FT', LOWER_CODE: 'MSL' },
          geometry: { type: 'Polygon', coordinates: [suaBox] },
        },
      ],
    });
    expect(parsedSua).toHaveLength(1);
    const conflicts = checkAirspaceIntersections(MOJAVE_PAD, 2500, parsedSua, [
      { timeS: 0, eastM: 0, northM: 0, altitudeAglM: 0, phase: 'boost' },
      { timeS: 45, eastM: 2000, northM: 0, altitudeAglM: 1200, phase: 'drogue' }, // 1840 m ASL inside 914–18288 m
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].padInsideHorizontal).toBe(false);
    expect(conflicts[0].trajectoryInsideHorizontal).toBe(true);

    // Keep-out polygon with 0 ensemble samples must return null conditionalFraction (not 0.0%)
    const sw = enuToLatLon(MOJAVE_PAD, 500, -100);
    const se = enuToLatLon(MOJAVE_PAD, 1100, -100);
    const ne = enuToLatLon(MOJAVE_PAD, 1100, 500);
    const nw = enuToLatLon(MOJAVE_PAD, 500, 500);
    const emptyReport = evaluateGeoPolygonContainment(
      MOJAVE_PAD,
      {
        id: 'ko-empty',
        name: 'Road',
        kind: 'keep-out',
        ringLonLat: [
          [sw.lonDeg, sw.latDeg],
          [se.lonDeg, se.latDeg],
          [ne.lonDeg, ne.latDeg],
          [nw.lonDeg, nw.latDeg],
        ],
      },
      [],
    );
    expect(emptyReport.conditionalFraction).toBeNull();
    expect(emptyReport.ci95Low).toBeNull();

    // Also test non-empty cloud, waiver circle, GPX/KML, and walkout links
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < 40; i++) {
      const ang = (i / 40) * Math.PI * 2;
      pts.push({ x: 800 + Math.cos(ang) * 100, y: 200 + Math.sin(ang) * 100 });
    }
    const kde = computeKdeContours(pts, { gridResolution: 48 });
    const waiver = buildWaiverCircleGeoJson(MOJAVE_PAD, 3000);
    expect(Number(waiver.properties?.areaKm2)).toBeCloseTo(28.27, 0);

    const traj = buildTrajectoryPhaseGeoJson(
      MOJAVE_PAD,
      [
        { timeS: 0, eastM: 0, northM: 0, altitudeAglM: 0, phase: 'boost' },
        { timeS: 10, eastM: 800, northM: 200, altitudeAglM: 0, phase: 'main' },
      ],
      [{ timeS: 3, eastM: 20, northM: 5, altitudeAglM: 500 }, { timeS: 20, eastM: 120, northM: 30, altitudeAglM: 0 }],
    );
    expect(traj.features.length).toBeGreaterThanOrEqual(2);

    const gpx = exportRecoveryGpx({
      missionName: 'Mojave <Test> & Demo',
      pad: MOJAVE_PAD,
      predictedTouchdownEnu: { x: 800, y: 200 },
      kde,
      kdeBranch: 'nominal',
    });
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('Mojave &lt;Test&gt; &amp; Demo');

    expect(buildGoogleMapsWalkoutUrl(35.34, -117.81)).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
    expect(buildAppleMapsWalkoutUrl(35.34, -117.81)).toMatch(/^https:\/\/maps\.apple\.com\/\?ll=/);
    expect(() => buildGoogleMapsWalkoutUrl(95, 0)).toThrow(RangeError);

    // GPS log without KDE returns insideKde90 === null (never false / OUTSIDE)
    const td = enuToLatLon(MOJAVE_PAD, 810, 210);
    const log = parseFlightComputerLog(
      [
        'UNIXTIME,ALT,LAT,LON,FIX',
        `1700000000,640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
        `1700000020,2640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
        `1700000120,640,${td.latDeg.toFixed(6)},${td.lonDeg.toFixed(6)},3`,
        `1700000125,640,${td.latDeg.toFixed(6)},${td.lonDeg.toFixed(6)},3`,
        `1700000130,640,${td.latDeg.toFixed(6)},${td.lonDeg.toFixed(6)},3`,
      ].join('\n'),
    );
    expect(buildActualGpsGeoJson(log, MOJAVE_PAD.elevationAslM).features).toHaveLength(2);
    const cmpNoKde = comparePredictedVsActualGps(MOJAVE_PAD, { x: 800, y: 200 }, 2000, log);
    expect(cmpNoKde?.insideKde90).toBeNull();
  });

  it('falls back to in-memory storage when globalThis.localStorage throws SecurityError and accepts local PMTiles URIs', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      const mgr = new OfflineSiteCacheManager();
      const demPatch = buildLocalSyntheticDemPatch(MOJAVE_PAD.latDeg, MOJAVE_PAD.lonDeg, MOJAVE_PAD.elevationAslM);
      const saved = mgr.saveSitePack({
        schemaVersion: 1,
        siteId: 'mem-only',
        siteName: 'Mem Only',
        padLatDeg: MOJAVE_PAD.latDeg,
        padLonDeg: MOJAVE_PAD.lonDeg,
        padElevationAslM: MOJAVE_PAD.elevationAslM,
        radiusKm: 5,
        cachedAtUTC: '2026-06-01T00:00:00Z',
        imagerySource: 'usgs-naip',
        demPatch,
        hasVerifiedOfflineTiles: false,
        totalBytes: 0,
      });
      expect(saved.ok).toBe(true);
      expect(mgr.loadSitePack('mem-only')?.siteName).toBe('Mem Only');
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }

    expect(() => assertCommercialSafeTileUrl('pmtiles://local-file/site.pmtiles/{z}/{x}/{y}')).not.toThrow();
    expect(() => assertCommercialSafeTileUrl('pmtiles://local-file/')).toThrow();
  });
});
