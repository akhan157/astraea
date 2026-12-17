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
import { computeKdeContours } from '../../sim/kdeContours';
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

  it('refuses tile.openstreetmap.org prefetching and insecure HTTP URLs', () => {
    expect(() =>
      assertCommercialSafeTileUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png'),
    ).toThrow(/prohibited/i);
    expect(() =>
      assertCommercialSafeTileUrl('https://a.tile.openstreetmap.org/{z}/{x}/{y}.png'),
    ).toThrow(/prohibited/i);
    expect(() =>
      assertCommercialSafeTileUrl('http://basemap.nationalmap.gov/tile/{z}/{y}/{x}'),
    ).toThrow(/HTTPS/i);

    expect(selectDefaultImagerySource(35.347, -117.809)).toBe('usgs-naip');
    expect(selectDefaultImagerySource(46.52, 6.63)).toBe('eox-s2cloudless');

    const style = buildMapLibreStyle({ imagerySource: 'usgs-naip', enableTerrain3d: true });
    expect(style.version).toBe(8);
    expect(style.terrain).toEqual({ source: 'astraea-terrain-dem', exaggeration: 1.0 });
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
    // Center cell (4, 4) corresponds to pad -> relative elevation 0 m.
    expect(terrainGrid.heightsM[4 * terrainGrid.nx + 4]).toBeCloseTo(0, 2);
    // East edge (+2 km) should be ~ +80 m relative to pad.
    expect(terrainGrid.heightsM[4 * terrainGrid.nx + 8]).toBeCloseTo(80, 0);
    // North edge (+2 km) should be ~ -40 m relative to pad.
    expect(terrainGrid.heightsM[8 * terrainGrid.nx + 4]).toBeCloseTo(-40, 0);
  });

  it('enforces offline PMTiles MB budget and fails closed on storage quota errors', () => {
    const okBudget = checkOfflineSiteBudget(12 * 1024 * 1024, DEFAULT_PMTILES_SITE_BUDGET_MB);
    expect(okBudget.ok).toBe(true);
    const overBudget = checkOfflineSiteBudget(90 * 1024 * 1024, DEFAULT_PMTILES_SITE_BUDGET_MB);
    expect(overBudget.ok).toBe(false);
    expect(overBudget.reason).toMatch(/exceeds/i);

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
      pmtiles: {
        archiveName: 'far-mojave-z0-14.pmtiles',
        sizeBytes: 18 * 1024 * 1024,
        minZoom: 0,
        maxZoom: 14,
        attribution: 'Protomaps / Open Data',
      },
      totalBytes: 18 * 1024 * 1024,
    };
    expect(mgr.saveSitePack(pack).ok).toBe(true);
    expect(mgr.listSiteIds()).toEqual(['far-mojave']);
    expect(mgr.loadSitePack('far-mojave')?.siteName).toBe('FAR Mojave');

    // Simulate quota exceeded exception in airplane-mode storage
    const fullStorage: SitePackStorageAdapter = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const fullMgr = new OfflineSiteCacheManager(fullStorage, 64);
    const quotaFail = fullMgr.saveSitePack(pack);
    expect(quotaFail.ok).toBe(false);
    expect(quotaFail.reason).toMatch(/QuotaExceededError/);
  });
});

describe('Wave 3a — WGS-84 Recovery GeoJSON, Turf keep-out/airspace, GPS replay & GPX/KML export', () => {
  it('round-trips ENU <-> WGS-84 coordinates within 1 cm at 20 km', () => {
    const ll = enuToLatLon(MOJAVE_PAD, 12500, -15500);
    const back = latLonToEnu(MOJAVE_PAD, ll.latDeg, ll.lonDeg);
    expect(back.eastM).toBeCloseTo(12500, 2);
    expect(back.northM).toBeCloseTo(-15500, 2);
  });

  it('builds 3D phase-segmented Sustainer + Booster tracks, KDE contours, waiver circle & Turf keep-out fractions', () => {
    const traj = buildTrajectoryPhaseGeoJson(
      MOJAVE_PAD,
      [
        { timeS: 0, eastM: 0, northM: 0, altitudeAglM: 0, phase: 'boost' },
        { timeS: 3, eastM: 30, northM: 10, altitudeAglM: 600, phase: 'boost' },
        { timeS: 14, eastM: 180, northM: 60, altitudeAglM: 2200, phase: 'coast' },
        { timeS: 60, eastM: 520, northM: 180, altitudeAglM: 300, phase: 'drogue' },
        { timeS: 120, eastM: 820, northM: 250, altitudeAglM: 0, phase: 'main' },
      ],
      [
        { timeS: 3.5, eastM: 35, northM: 12, altitudeAglM: 650, phase: 'booster_descent' },
        { timeS: 30, eastM: 210, northM: 75, altitudeAglM: 0, phase: 'booster_descent' },
      ],
    );
    expect(traj.features.some((f) => f.properties?.vehicle === 'sustainer' && f.properties?.phase === 'boost')).toBe(true);
    expect(traj.features.some((f) => f.properties?.vehicle === 'booster')).toBe(true);

    // Deterministic synthetic 2D landing cloud centered at (800, 200)
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < 40; i++) {
      const ang = (i / 40) * Math.PI * 2;
      const rad = 50 + (i % 5) * 40;
      pts.push({ x: 800 + Math.cos(ang) * rad, y: 200 + Math.sin(ang) * rad * 0.6 });
    }
    const kde = computeKdeContours(pts, { gridResolution: 48 });
    const kdeGeo = buildKdeContoursGeoJson(MOJAVE_PAD, kde, 'drogue-only');
    expect(kdeGeo.features.length).toBeGreaterThanOrEqual(4);
    expect(kdeGeo.features[0].properties?.provenanceTier).toBe('engineering-model');
    expect(kdeGeo.features[0].properties?.isConditionalOffNominal).toBe(true);
    expect(Number(kdeGeo.features[0].properties?.areaKm2)).toBeGreaterThan(0);

    const waiver = buildWaiverCircleGeoJson(MOJAVE_PAD, 3000);
    // Exact circle area pi * 3^2 = 28.27 km^2 (72-gon approximation within ~1%)
    expect(Number(waiver.properties?.areaKm2)).toBeCloseTo(28.27, 0);

    // Keep-out polygon covering (600..1000 E, 0..400 N) should capture all 40 points.
    const sw = enuToLatLon(MOJAVE_PAD, 500, -100);
    const se = enuToLatLon(MOJAVE_PAD, 1100, -100);
    const ne = enuToLatLon(MOJAVE_PAD, 1100, 500);
    const nw = enuToLatLon(MOJAVE_PAD, 500, 500);
    const report = evaluateGeoPolygonContainment(
      MOJAVE_PAD,
      {
        id: 'ko-1',
        name: 'Highway Corridor',
        kind: 'keep-out',
        ringLonLat: [
          [sw.lonDeg, sw.latDeg],
          [se.lonDeg, se.latDeg],
          [ne.lonDeg, ne.latDeg],
          [nw.lonDeg, nw.latDeg],
        ],
      },
      pts,
    );
    expect(report.insideCount).toBe(40);
    expect(report.conditionalFraction).toBe(1);
    expect(report.areaKm2).toBeCloseTo(0.36, 1);
  });

  it('detects advisory FAA SUA airspace intersections, compares post-flight GPS tracks & exports valid GPX/KML', () => {
    const suaBox = [
      enuToLatLon(MOJAVE_PAD, -2000, -2000),
      enuToLatLon(MOJAVE_PAD, 2000, -2000),
      enuToLatLon(MOJAVE_PAD, 2000, 2000),
      enuToLatLon(MOJAVE_PAD, -2000, 2000),
    ].map((p) => [p.lonDeg, p.latDeg]);
    suaBox.push(suaBox[0]);
    const parsedSua = parseFaaSuaGeoJson({
      type: 'FeatureCollection',
      features: [
        {
          id: 'R-2508',
          type: 'Feature',
          properties: { NAME: 'R-2508 Complex', TYPE_CODE: 'R', LOWER_VAL: 3000, UPPER_VAL: 60000 },
          geometry: { type: 'Polygon', coordinates: [suaBox] },
        },
      ],
    });
    expect(parsedSua).toHaveLength(1);
    const conflicts = checkAirspaceIntersections(MOJAVE_PAD, 2500, parsedSua);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].name).toBe('R-2508 Complex');

    // Parse a synthetic Featherweight GPS CSV landing near (810, 210)
    const td = enuToLatLon(MOJAVE_PAD, 810, 210);
    const csv = [
      'UNIXTIME,ALT,LAT,LON,FIX',
      `1700000000,640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
      `1700000020,2640,${MOJAVE_PAD.latDeg.toFixed(6)},${MOJAVE_PAD.lonDeg.toFixed(6)},3`,
      `1700000120,641,${td.latDeg.toFixed(6)},${td.lonDeg.toFixed(6)},3`,
      `1700000125,640,${td.latDeg.toFixed(6)},${td.lonDeg.toFixed(6)},3`,
      `1700000130,640,${td.latDeg.toFixed(6)},${td.lonDeg.toFixed(6)},3`,
    ].join('\n');
    const log = parseFlightComputerLog(csv);
    const actualGeo = buildActualGpsGeoJson(log);
    expect(actualGeo.features.length).toBe(2);

    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < 40; i++) {
      const ang = (i / 40) * Math.PI * 2;
      pts.push({ x: 800 + Math.cos(ang) * 120, y: 200 + Math.sin(ang) * 120 });
    }
    const kde = computeKdeContours(pts, { gridResolution: 48 });
    const cmp = comparePredictedVsActualGps(MOJAVE_PAD, { x: 800, y: 200 }, 2050, log, kde);
    expect(cmp).not.toBeNull();
    expect(cmp!.horizontalMissM).toBeCloseTo(Math.hypot(10, 10), 0);
    expect(cmp!.insideKde90).toBe(true);

    // Exports & crew walkout URLs
    const gpx = exportRecoveryGpx({
      missionName: 'Mojave <Test> & Demo',
      pad: MOJAVE_PAD,
      predictedTouchdownEnu: { x: 800, y: 200 },
      kde,
      actualLog: log,
    });
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('Mojave &lt;Test&gt; &amp; Demo');
    expect(gpx).toContain('Actual GPS Touchdown');

    const kml = exportRecoveryKml({
      missionName: 'Mojave <Test>',
      pad: MOJAVE_PAD,
      predictedTouchdownEnu: { x: 800, y: 200 },
      waiverRadiusM: 3000,
      kde,
      actualLog: log,
    });
    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">');
    expect(kml).toContain('FAA Waiver Radius (3000 m)');
    expect(kml).toContain('Actual GPS Track');

    expect(buildGoogleMapsWalkoutUrl(td.latDeg, td.lonDeg)).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
    expect(buildAppleMapsWalkoutUrl(td.latDeg, td.lonDeg)).toMatch(/^https:\/\/maps\.apple\.com\/\?ll=/);
    expect(() => buildGoogleMapsWalkoutUrl(95, 0)).toThrow(RangeError);
  });
});
