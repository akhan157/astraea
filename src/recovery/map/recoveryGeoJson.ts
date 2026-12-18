/**
 * Wave 3a — Exact WGS-84 ECEF <-> ENU Recovery GeoJSON, Nested Hole-Aware KDE
 * Polygons, Turf.js Keep-Out / Waiver / Trajectory-vs-SUA Airspace Evaluation,
 * Post-Flight GPS Residual Overlay, and Field-Recovery GPX 1.1 / KML 2.2 Export.
 *
 * Scientific honesty invariants:
 * - Every contour & keep-out fraction carries explicit provenance (`engineering-model`)
 *   and a mandatory disclaimer that conditional simulation fractions never constitute
 *   operational flight approval, FAA waiver approval, or Part 450 E_c clearance.
 * - Multi-ring KDE levels preserve exact shell/hole nesting (GeoJSON interior rings,
 *   KML `<innerBoundaryIs>`, and even-odd containment/area).
 */

import turfArea from '@turf/area';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import turfCircle from '@turf/circle';
import type { Feature, FeatureCollection, LineString, MultiPolygon, Point, Polygon } from 'geojson';
import type { KdeContourResult, Point2D } from '../../sim/kdeContours';
import { clopperPearsonCI } from '../../sim/kdeContours';
import type { ParsedFlightLog } from '../../io/flightLogs';
import type { HazardBranchKind } from '../../sim/monteCarlo';

const WGS84_A_M = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_B_M = WGS84_A_M * (1 - WGS84_F);
const WGS84_E2 = WGS84_F * (2 - WGS84_F);
const WGS84_EP2 = (WGS84_A_M * WGS84_A_M - WGS84_B_M * WGS84_B_M) / (WGS84_B_M * WGS84_B_M);
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface GeoPadOrigin {
  latDeg: number;
  lonDeg: number;
  elevationAslM: number;
  name?: string;
}

export interface TrajectoryPointEnu {
  timeS: number;
  eastM: number;
  northM: number;
  altitudeAglM: number;
  phase?: 'boost' | 'coast' | 'drogue' | 'main' | 'booster_descent';
}

export interface GeoKeepOutPolygon {
  id: string;
  name: string;
  kind: 'keep-out' | 'waiver';
  /** Closed or open ring of `[lonDeg, latDeg]` vertices. */
  ringLonLat: [number, number][];
}

export interface FaaSuaAirspaceFeature {
  id: string;
  name: string;
  typeCode: 'R' | 'MOA' | 'W' | 'P' | 'A' | 'OTHER';
  lowerAltAslM: number;
  upperAltAslM: number;
  /** Supports both Polygon (outer + holes) and MultiPolygon geometries. */
  geometry: Polygon | MultiPolygon;
}

export interface AirspaceConflict {
  airspaceId: string;
  name: string;
  typeCode: string;
  padInsideHorizontal: boolean;
  trajectoryInsideHorizontal: boolean;
  verticalOverlap: boolean;
  advisory: string;
}

export interface GeoContainmentReport {
  polygonId: string;
  polygonName: string;
  kind: 'keep-out' | 'waiver';
  areaKm2: number;
  insideCount: number;
  totalCount: number;
  conditionalFraction: number | null;
  ci95Low: number | null;
  ci95High: number | null;
  disclaimer: string;
}

export interface GpsComparisonResult {
  actualTouchdownLatDeg: number;
  actualTouchdownLonDeg: number;
  actualTouchdownEastM: number;
  actualTouchdownNorthM: number;
  predictedTouchdownEastM: number;
  predictedTouchdownNorthM: number;
  horizontalMissM: number;
  bearingErrorDeg: number;
  actualMaxAltAglM: number | null;
  apogeeResidualM: number | null;
  /** Null when no matching KDE contour is available for comparison. */
  insideKde50: boolean | null;
  insideKde85: boolean | null;
  insideKde90: boolean | null;
  insideKde99: boolean | null;
  reachedGround: boolean;
}

export const RECOVERY_MAP_DISCLAIMER =
  'Engineering model — conditional simulation overlay only; does not replace LCO/RSO judgment, NOTAMs, or FAA Part 101/450 waiver review.';

export function assertValidLatLon(latDeg: number, lonDeg: number): void {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) {
    throw new RangeError(`Coordinates must be finite (got lat=${latDeg}, lon=${lonDeg}).`);
  }
  if (latDeg < -90 || latDeg > 90 || lonDeg < -180 || lonDeg > 180) {
    throw new RangeError(`Coordinates out of WGS-84 bounds (got lat=${latDeg}, lon=${lonDeg}).`);
  }
}

function geodeticToEcef(latDeg: number, lonDeg: number, hM: number): [number, number, number] {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  const n = WGS84_A_M / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return [
    (n + hM) * cosLat * cosLon,
    (n + hM) * cosLat * sinLon,
    (n * (1 - WGS84_E2) + hM) * sinLat,
  ];
}

function ecefToGeodetic(x: number, y: number, z: number): { latDeg: number; lonDeg: number; hM: number } {
  const p = Math.hypot(x, y);
  if (p < 1e-12) {
    return {
      latDeg: z >= 0 ? 90 : -90,
      lonDeg: 0,
      hM: Math.abs(z) - WGS84_B_M,
    };
  }
  const lon = Math.atan2(y, x);
  // Bowring initial estimate + 4 Newton-Raphson iterations (< 1e-12 rad accuracy)
  const theta = Math.atan2(z * WGS84_A_M, p * WGS84_B_M);
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  let lat = Math.atan2(
    z + WGS84_EP2 * WGS84_B_M * sinT * sinT * sinT,
    p - WGS84_E2 * WGS84_A_M * cosT * cosT * cosT,
  );
  let n = WGS84_A_M;
  for (let i = 0; i < 4; i++) {
    const sinLat = Math.sin(lat);
    n = WGS84_A_M / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
    lat = Math.atan2(z + WGS84_E2 * n * sinLat, p);
  }
  const cosLat = Math.cos(lat);
  const hM =
    Math.abs(cosLat) > 1e-6
      ? p / cosLat - n
      : z / Math.sin(lat) - n * (1 - WGS84_E2);
  let lonDeg = lon * RAD2DEG;
  if (lonDeg > 180) lonDeg -= 360;
  if (lonDeg < -180) lonDeg += 360;
  return { latDeg: lat * RAD2DEG, lonDeg, hM };
}

/**
 * Exact WGS-84 local ENU (meters East, North, Up) to geodetic `(latDeg, lonDeg)`
 * via ECEF rotation and ellipsoidal inversion (eliminates flat-plane curvature drift).
 */
export function enuToLatLon(
  pad: Pick<GeoPadOrigin, 'latDeg' | 'lonDeg'> & { elevationAslM?: number },
  eastM: number,
  northM: number,
  upM: number = 0,
): { latDeg: number; lonDeg: number } {
  assertValidLatLon(pad.latDeg, pad.lonDeg);
  if (!Number.isFinite(eastM) || !Number.isFinite(northM) || !Number.isFinite(upM)) {
    throw new RangeError(`ENU offsets must be finite (got east=${eastM}, north=${northM}, up=${upM}).`);
  }
  const h0 = Number.isFinite(pad.elevationAslM) ? pad.elevationAslM! : 0;
  const [x0, y0, z0] = geodeticToEcef(pad.latDeg, pad.lonDeg, h0);
  const lat0 = pad.latDeg * DEG2RAD;
  const lon0 = pad.lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);

  const dx = -sinLon * eastM - sinLat * cosLon * northM + cosLat * cosLon * upM;
  const dy = cosLon * eastM - sinLat * sinLon * northM + cosLat * sinLon * upM;
  const dz = cosLat * northM + sinLat * upM;
  const geo = ecefToGeodetic(x0 + dx, y0 + dy, z0 + dz);
  return { latDeg: geo.latDeg, lonDeg: geo.lonDeg };
}

/**
 * Exact WGS-84 geodetic `(latDeg, lonDeg)` to local tangent-plane ENU offset (meters)
 * relative to pad via ECEF difference projection.
 */
export function latLonToEnu(
  pad: Pick<GeoPadOrigin, 'latDeg' | 'lonDeg'> & { elevationAslM?: number },
  latDeg: number,
  lonDeg: number,
  altAslM?: number,
): { eastM: number; northM: number } {
  assertValidLatLon(pad.latDeg, pad.lonDeg);
  assertValidLatLon(latDeg, lonDeg);
  const h0 = Number.isFinite(pad.elevationAslM) ? pad.elevationAslM! : 0;
  const h1 = altAslM !== undefined && Number.isFinite(altAslM) ? altAslM : h0;
  const [x0, y0, z0] = geodeticToEcef(pad.latDeg, pad.lonDeg, h0);
  const [x1, y1, z1] = geodeticToEcef(latDeg, lonDeg, h1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;

  const lat0 = pad.latDeg * DEG2RAD;
  const lon0 = pad.lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);

  return {
    eastM: -sinLon * dx + cosLon * dy,
    northM: -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz,
  };
}

function closeRing(ring: [number, number][]): [number, number][] {
  if (ring.length === 0) return [];
  const out = ring.map(([lon, lat]) => [lon, lat] as [number, number]);
  const first = out[0];
  const last = out[out.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    out.push([first[0], first[1]]);
  }
  return out;
}

/** 2D ray-casting point-in-ring test in local ENU meters (for shell/hole nesting). */
function pointInRingEnu(pt: Point2D, ring: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x;
    const yi = ring[i].y;
    const xj = ring[j].x;
    const yj = ring[j].y;
    const intersect = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-30) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ringAbsAreaEnu(ring: readonly Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Group marching-squares rings by nesting depth into proper `(outer, holes[])` polygons:
 * - Depth 0, 2, 4, ... -> exterior shells
 * - Depth 1, 3, 5, ... -> interior holes attached to their smallest enclosing shell at depth - 1
 */
function groupRingsWithHoles(rings: readonly Point2D[][]): Array<{ outer: Point2D[]; holes: Point2D[][] }> {
  const valid = rings.filter((r) => r.length >= 3).map((r) => ({ ring: r, area: ringAbsAreaEnu(r) }));
  if (valid.length === 0) return [];

  // Determine nesting depth and direct parent shell for each ring.
  const depths = new Array<number>(valid.length).fill(0);
  const directParent = new Array<number>(valid.length).fill(-1);

  for (let i = 0; i < valid.length; i++) {
    const probe = valid[i].ring[0];
    let depth = 0;
    let bestParent = -1;
    let bestParentArea = Infinity;
    for (let j = 0; j < valid.length; j++) {
      if (i === j) continue;
      if (valid[j].area > valid[i].area && pointInRingEnu(probe, valid[j].ring)) {
        depth++;
        if (valid[j].area < bestParentArea) {
          bestParentArea = valid[j].area;
          bestParent = j;
        }
      }
    }
    depths[i] = depth;
    directParent[i] = bestParent;
  }

  const shellMap = new Map<number, { outer: Point2D[]; holes: Point2D[][] }>();
  for (let i = 0; i < valid.length; i++) {
    if (depths[i] % 2 === 0) {
      shellMap.set(i, { outer: valid[i].ring, holes: [] });
    }
  }
  for (let i = 0; i < valid.length; i++) {
    if (depths[i] % 2 === 1 && directParent[i] >= 0) {
      const parentShell = shellMap.get(directParent[i]);
      if (parentShell) {
        parentShell.holes.push(valid[i].ring);
      }
    }
  }
  return [...shellMap.values()];
}

/** Phase colors matching Astraea's flight telemetry palette. */
export const PHASE_COLORS: Record<NonNullable<TrajectoryPointEnu['phase']>, string> = {
  boost: '#f97316',
  coast: '#38bdf8',
  drogue: '#facc15',
  main: '#34d399',
  booster_descent: '#c084fc',
};

/** KML 2.2 colors use `aabbggrr` byte order. */
const KML_PHASE_STYLES: Record<NonNullable<TrajectoryPointEnu['phase']>, string> = {
  boost: 'ff1673f9',
  coast: 'fff8bd38',
  drogue: 'ff15ccfa',
  main: 'ff99d334',
  booster_descent: 'fffc84c0',
};

/**
 * Build 3D phase-segmented WGS-84 GeoJSON LineStrings (`[lon, lat, altAslM]`)
 * for sustainer and optional jettisoned booster trajectories.
 */
export function buildTrajectoryPhaseGeoJson(
  pad: GeoPadOrigin,
  sustainerPoints: TrajectoryPointEnu[],
  boosterPoints?: TrajectoryPointEnu[],
): FeatureCollection<LineString> {
  const features: Feature<LineString>[] = [];

  const appendSegmented = (
    vehicle: 'sustainer' | 'booster',
    pts: TrajectoryPointEnu[],
    defaultPhase: NonNullable<TrajectoryPointEnu['phase']>,
  ) => {
    if (pts.length < 2) return;
    let currentPhase = pts[0].phase ?? defaultPhase;
    let coords: [number, number, number][] = [];

    const toCoord = (p: TrajectoryPointEnu): [number, number, number] => {
      const ll = enuToLatLon(pad, p.eastM, p.northM, p.altitudeAglM);
      return [ll.lonDeg, ll.latDeg, pad.elevationAslM + p.altitudeAglM];
    };

    coords.push(toCoord(pts[0]));
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      const phase = p.phase ?? defaultPhase;
      const coord = toCoord(p);
      if (phase !== currentPhase) {
        coords.push(coord);
        if (coords.length >= 2) {
          features.push({
            type: 'Feature',
            properties: {
              vehicle,
              phase: currentPhase,
              color: PHASE_COLORS[currentPhase],
            },
            geometry: { type: 'LineString', coordinates: coords },
          });
        }
        currentPhase = phase;
        coords = [coord];
      } else {
        coords.push(coord);
      }
    }
    if (coords.length >= 2) {
      features.push({
        type: 'Feature',
        properties: {
          vehicle,
          phase: currentPhase,
          color: PHASE_COLORS[currentPhase],
        },
        geometry: { type: 'LineString', coordinates: coords },
      });
    }
  };

  appendSegmented('sustainer', sustainerPoints, 'coast');
  if (boosterPoints && boosterPoints.length >= 2) {
    appendSegmented('booster', boosterPoints, 'booster_descent');
  }

  return { type: 'FeatureCollection', features };
}

/**
 * Convert a Wave 2 `KdeContourResult` into terrain-draped WGS-84 GeoJSON Polygons
 * preserving exact shell/hole nesting (`[outerRing, ...holeRings]`), exact hole-subtracted
 * `@turf/area` geodesic areas, and per-branch `engineering-model` provenance.
 */
export function buildKdeContoursGeoJson(
  pad: GeoPadOrigin,
  kde: KdeContourResult,
  branch: HazardBranchKind = 'nominal',
): FeatureCollection<Polygon> {
  const features: Feature<Polygon>[] = [];
  const branchLabel =
    branch === 'nominal'
      ? 'Nominal dispersion'
      : branch === 'drogue-only'
        ? 'Conditional off-nominal: Drogue-only'
        : branch === 'ballistic'
          ? 'Conditional off-nominal: Ballistic'
          : 'Conditional off-nominal: Stage-2 No-Light';

  const toGeoRing = (ring: readonly Point2D[]): [number, number][] =>
    closeRing(
      ring.map((pt) => {
        const ll = enuToLatLon(pad, pt.x, pt.y);
        return [ll.lonDeg, ll.latDeg] as [number, number];
      }),
    );

  for (const level of kde.levels) {
    const grouped = groupRingsWithHoles(level.polygons);
    for (let shellIdx = 0; shellIdx < grouped.length; shellIdx++) {
      const { outer, holes } = grouped[shellIdx];
      const outerGeo = toGeoRing(outer);
      if (outerGeo.length < 4) continue;
      const holeGeos = holes.map(toGeoRing).filter((r) => r.length >= 4);
      const feature: Feature<Polygon> = {
        type: 'Feature',
        properties: {
          levelPct: level.levelPct,
          label: `${Math.round(level.levelPct)}%`,
          branch,
          branchLabel,
          provenanceTier: 'engineering-model',
          isConditionalOffNominal: branch !== 'nominal',
          disclaimer: RECOVERY_MAP_DISCLAIMER,
          shellIndex: shellIdx,
          holeCount: holeGeos.length,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [outerGeo, ...holeGeos],
        },
      };
      feature.properties!.areaKm2 = turfArea(feature) / 1e6;
      features.push(feature);
    }
  }
  return { type: 'FeatureCollection', features };
}

/** Generate an FAA Part 101 waiver circle GeoJSON polygon via `@turf/circle`. */
export function buildWaiverCircleGeoJson(
  pad: GeoPadOrigin,
  waiverRadiusM: number,
  steps: number = 72,
): Feature<Polygon> {
  assertValidLatLon(pad.latDeg, pad.lonDeg);
  if (!Number.isFinite(waiverRadiusM) || waiverRadiusM <= 0) {
    throw new RangeError(`Waiver radius must be positive (got ${waiverRadiusM}).`);
  }
  const circle = turfCircle([pad.lonDeg, pad.latDeg], waiverRadiusM / 1000, {
    steps,
    units: 'kilometers',
  });
  circle.properties = {
    kind: 'waiver',
    radiusM: waiverRadiusM,
    areaKm2: turfArea(circle) / 1e6,
    provenanceTier: 'engineering-model',
    disclaimer: RECOVERY_MAP_DISCLAIMER,
  };
  return circle;
}

/**
 * Evaluate conditional landing containment inside a WGS-84 keep-out or waiver polygon
 * using `@turf/boolean-point-in-polygon` and `@turf/area`.
 * Returns `null` fraction/CI when `landingPointsEnu` is empty (never reports `0.0%` on 0 samples).
 */
export function evaluateGeoPolygonContainment(
  pad: GeoPadOrigin,
  polygon: GeoKeepOutPolygon,
  landingPointsEnu: { x: number; y: number }[],
): GeoContainmentReport {
  const closed = closeRing(polygon.ringLonLat);
  if (closed.length < 4) {
    throw new RangeError(`Polygon "${polygon.name}" requires at least 3 distinct vertices.`);
  }
  const polyFeature: Feature<Polygon> = {
    type: 'Feature',
    properties: { id: polygon.id, name: polygon.name, kind: polygon.kind },
    geometry: { type: 'Polygon', coordinates: [closed] },
  };
  const areaKm2 = turfArea(polyFeature) / 1e6;
  let insideCount = 0;
  for (const pt of landingPointsEnu) {
    const ll = enuToLatLon(pad, pt.x, pt.y);
    const pointFeature: Feature<Point> = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [ll.lonDeg, ll.latDeg] },
    };
    if (booleanPointInPolygon(pointFeature, polyFeature)) {
      insideCount++;
    }
  }
  const totalCount = landingPointsEnu.length;
  if (totalCount === 0) {
    return {
      polygonId: polygon.id,
      polygonName: polygon.name,
      kind: polygon.kind,
      areaKm2,
      insideCount: 0,
      totalCount: 0,
      conditionalFraction: null,
      ci95Low: null,
      ci95High: null,
      disclaimer: RECOVERY_MAP_DISCLAIMER,
    };
  }
  const ci = clopperPearsonCI(insideCount, totalCount);
  return {
    polygonId: polygon.id,
    polygonName: polygon.name,
    kind: polygon.kind,
    areaKm2,
    insideCount,
    totalCount,
    conditionalFraction: insideCount / totalCount,
    ci95Low: ci.ci95Low,
    ci95High: ci.ci95High,
    disclaimer: RECOVERY_MAP_DISCLAIMER,
  };
}

function parseAltitudeMeters(
  val: unknown,
  unit: unknown,
  ref: unknown,
  padElevationAslM: number,
  fallbackM: number,
): number {
  if (val === undefined || val === null || val === '') return fallbackM;
  const str = String(val).trim().toUpperCase();
  if (str === 'SFC' || str === 'SURFACE' || str === 'GND') return padElevationAslM;
  if (str === 'UNL' || str === 'UNLIMITED') return 100_000;
  let numeric = Number(str.replace(/^FL/, ''));
  if (!Number.isFinite(numeric)) return fallbackM;
  const unitStr = String(unit ?? (str.startsWith('FL') ? 'FL' : 'FT')).trim().toUpperCase();
  let meters =
    unitStr === 'M' || unitStr === 'METERS'
      ? numeric
      : unitStr === 'FL' || str.startsWith('FL')
        ? numeric * 100 * 0.3048
        : numeric * 0.3048;
  const refStr = String(ref ?? 'MSL').trim().toUpperCase();
  if (refStr === 'AGL') {
    meters += padElevationAslM;
  }
  return meters;
}

function parseRingList(ringsRaw: unknown): [number, number][][] | null {
  if (!Array.isArray(ringsRaw) || ringsRaw.length === 0) return null;
  const rings: [number, number][][] = [];
  for (const r of ringsRaw) {
    if (!Array.isArray(r) || r.length < 4) continue;
    const coords: [number, number][] = [];
    for (const c of r) {
      if (Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1]))) {
        coords.push([Number(c[0]), Number(c[1])]);
      }
    }
    if (coords.length >= 4) rings.push(closeRing(coords));
  }
  return rings.length > 0 ? rings : null;
}

/**
 * Parse normalized FAA NASR / Special Use Airspace (SUA) GeoJSON features.
 * Supports both `Polygon` (with holes) and `MultiPolygon`, normalizing FT/M/FL and MSL/AGL units.
 */
export function parseFaaSuaGeoJson(raw: unknown, padElevationAslM: number = 0): FaaSuaAirspaceFeature[] {
  if (!raw || typeof raw !== 'object') return [];
  const fc = raw as { type?: string; features?: unknown[] };
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) return [];
  const out: FaaSuaAirspaceFeature[] = [];
  for (let i = 0; i < fc.features.length; i++) {
    const feat = fc.features[i] as {
      id?: unknown;
      properties?: Record<string, unknown>;
      geometry?: { type?: string; coordinates?: unknown };
    };
    if (!feat?.geometry || !Array.isArray(feat.geometry.coordinates)) continue;
    let geometry: Polygon | MultiPolygon | null = null;
    if (feat.geometry.type === 'Polygon') {
      const rings = parseRingList(feat.geometry.coordinates);
      if (rings) geometry = { type: 'Polygon', coordinates: rings };
    } else if (feat.geometry.type === 'MultiPolygon') {
      const polys: [number, number][][][] = [];
      for (const polyRaw of feat.geometry.coordinates) {
        const rings = parseRingList(polyRaw);
        if (rings) polys.push(rings);
      }
      if (polys.length > 0) geometry = { type: 'MultiPolygon', coordinates: polys };
    }
    if (!geometry) continue;

    const props = feat.properties ?? {};
    const name = String(props.NAME ?? props.name ?? `SUA-${i + 1}`);
    const rawType = String(props.TYPE_CODE ?? props.typeCode ?? 'OTHER').toUpperCase();
    const typeCode =
      rawType === 'R' || rawType === 'MOA' || rawType === 'W' || rawType === 'P' || rawType === 'A'
        ? rawType
        : 'OTHER';
    const lowerAltAslM =
      typeof props.lowerAltAslM === 'number'
        ? props.lowerAltAslM
        : parseAltitudeMeters(props.LOWER_VAL, props.LOWER_UOM ?? props.UNIT, props.LOWER_CODE ?? props.LOWER_REF, padElevationAslM, 0);
    const upperAltAslM =
      typeof props.upperAltAslM === 'number'
        ? props.upperAltAslM
        : parseAltitudeMeters(props.UPPER_VAL, props.UPPER_UOM ?? props.UNIT, props.UPPER_CODE ?? props.UPPER_REF, padElevationAslM, 18288);
    out.push({
      id: String(feat.id ?? props.IDENT ?? `sua-${i}`),
      name,
      typeCode,
      lowerAltAslM,
      upperAltAslM,
      geometry,
    });
  }
  return out;
}

/**
 * Check advisory 3D intersection of pad column AND sampled sustainer/booster
 * trajectory points against FAA SUA Polygon/MultiPolygon boundaries (respecting holes).
 */
export function checkAirspaceIntersections(
  pad: GeoPadOrigin,
  maxApogeeAglM: number,
  airspaces: FaaSuaAirspaceFeature[],
  trajectoryPointsEnu?: TrajectoryPointEnu[],
): AirspaceConflict[] {
  assertValidLatLon(pad.latDeg, pad.lonDeg);
  const padPt: Feature<Point> = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [pad.lonDeg, pad.latDeg] },
  };
  const peakAslM = pad.elevationAslM + Math.max(0, maxApogeeAglM);
  const trajPtsGeo = (trajectoryPointsEnu ?? []).map((p) => {
    const ll = enuToLatLon(pad, p.eastM, p.northM, p.altitudeAglM);
    return {
      pt: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [ll.lonDeg, ll.latDeg] } } as Feature<Point>,
      altAslM: pad.elevationAslM + p.altitudeAglM,
    };
  });

  const conflicts: AirspaceConflict[] = [];
  for (const sua of airspaces) {
    const polyFeat: Feature<Polygon | MultiPolygon> = {
      type: 'Feature',
      properties: {},
      geometry: sua.geometry,
    };
    const padInsideHorizontal = booleanPointInPolygon(padPt, polyFeat);
    const padVerticalOverlap = peakAslM >= sua.lowerAltAslM && pad.elevationAslM <= sua.upperAltAslM;

    let trajectoryInsideHorizontal = false;
    let trajectoryVerticalOverlap = false;
    for (const tp of trajPtsGeo) {
      if (booleanPointInPolygon(tp.pt, polyFeat)) {
        trajectoryInsideHorizontal = true;
        if (tp.altAslM >= sua.lowerAltAslM && tp.altAslM <= sua.upperAltAslM) {
          trajectoryVerticalOverlap = true;
          break;
        }
      }
    }

    const hitPad = padInsideHorizontal && padVerticalOverlap;
    const hitTraj = trajectoryInsideHorizontal && trajectoryVerticalOverlap;
    if (hitPad || hitTraj) {
      const scope = hitPad && hitTraj ? 'pad and trajectory' : hitPad ? 'pad column' : 'trajectory';
      conflicts.push({
        airspaceId: sua.id,
        name: sua.name,
        typeCode: sua.typeCode,
        padInsideHorizontal,
        trajectoryInsideHorizontal,
        verticalOverlap: true,
        advisory: `Advisory: ${scope} intersects ${sua.name} (${sua.typeCode}, ${Math.round(sua.lowerAltAslM)}–${Math.round(sua.upperAltAslM)} m ASL). Verify active NOTAMs, TFRs, and FAA COA.`,
      });
    }
  }
  return conflicts;
}

/**
 * Convert an imported Wave 2 `ParsedFlightLog` GPS track into WGS-84 GeoJSON.
 * Uses true MSL altitude (`gpsAltMslM`) when available, or adds `padElevationAslM`
 * to AGL altitude so KML/GeoJSON Z values are never raw AGL mistaken for MSL.
 */
export function buildActualGpsGeoJson(
  log: ParsedFlightLog,
  padElevationAslM?: number,
): FeatureCollection<LineString | Point> {
  const features: Feature<LineString | Point>[] = [];
  const gpsSamples = log.samples.filter(
    (s) => s.latDeg !== undefined && s.lonDeg !== undefined && Number.isFinite(s.latDeg) && Number.isFinite(s.lonDeg),
  );
  if (gpsSamples.length >= 2) {
    const baseAsl = padElevationAslM ?? log.gpsTrack?.padAltMslM ?? undefined;
    features.push({
      type: 'Feature',
      properties: { kind: 'actual-gps-track', format: log.format, color: '#ffffff' },
      geometry: {
        type: 'LineString',
        coordinates: gpsSamples.map((s) => {
          if (s.gpsAltMslM !== undefined && Number.isFinite(s.gpsAltMslM)) {
            return [s.lonDeg!, s.latDeg!, s.gpsAltMslM];
          }
          if (baseAsl !== undefined && Number.isFinite(baseAsl) && Number.isFinite(s.altitudeAglM)) {
            return [s.lonDeg!, s.latDeg!, baseAsl + s.altitudeAglM];
          }
          return [s.lonDeg!, s.latDeg!];
        }),
      },
    });
  }
  const td = log.gpsTrack?.touchdownEnu;
  if (td) {
    features.push({
      type: 'Feature',
      properties: {
        kind: 'actual-touchdown',
        format: log.format,
        reachedGround: log.gpsTrack?.reachedGround ?? false,
      },
      geometry: {
        type: 'Point',
        coordinates: [td.lonDeg, td.latDeg],
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** Check whether a geographic point falls inside a KDE level (using proper hole-aware GeoJSON polygons). */
function pointInKdeGeoLevel(
  pad: GeoPadOrigin,
  kde: KdeContourResult,
  levelPct: number,
  latDeg: number,
  lonDeg: number,
): boolean {
  const fc = buildKdeContoursGeoJson(pad, kde, 'nominal');
  const pt: Feature<Point> = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [lonDeg, latDeg] },
  };
  for (const feat of fc.features) {
    if (Math.abs(Number(feat.properties?.levelPct) - levelPct) < 1e-6) {
      if (booleanPointInPolygon(pt, feat)) {
        return true;
      }
    }
  }
  return false;
}

/** Compare predicted nominal touchdown & optional KDE contours against an imported post-flight GPS log. */
export function comparePredictedVsActualGps(
  pad: GeoPadOrigin,
  predictedTouchdownEnu: { x: number; y: number },
  predictedApogeeAglM: number | null,
  log: ParsedFlightLog,
  kde?: KdeContourResult,
): GpsComparisonResult | null {
  const td = log.gpsTrack?.touchdownEnu;
  if (!td) return null;
  const actualEnu = latLonToEnu(pad, td.latDeg, td.lonDeg, td.altMslM ?? pad.elevationAslM);
  const dx = actualEnu.eastM - predictedTouchdownEnu.x;
  const dy = actualEnu.northM - predictedTouchdownEnu.y;
  const horizontalMissM = Math.hypot(dx, dy);

  const predBrg = (Math.atan2(predictedTouchdownEnu.x, predictedTouchdownEnu.y) * RAD2DEG + 360) % 360;
  const actBrg = (Math.atan2(actualEnu.eastM, actualEnu.northM) * RAD2DEG + 360) % 360;
  const rawDiff = Math.abs(actBrg - predBrg);
  const bearingErrorDeg = Math.min(rawDiff, 360 - rawDiff);

  const actualMaxAltAglM = Number.isFinite(log.apogeeAglM) ? log.apogeeAglM : null;
  const apogeeResidualM =
    predictedApogeeAglM !== null && actualMaxAltAglM !== null
      ? predictedApogeeAglM - actualMaxAltAglM
      : null;

  return {
    actualTouchdownLatDeg: td.latDeg,
    actualTouchdownLonDeg: td.lonDeg,
    actualTouchdownEastM: actualEnu.eastM,
    actualTouchdownNorthM: actualEnu.northM,
    predictedTouchdownEastM: predictedTouchdownEnu.x,
    predictedTouchdownNorthM: predictedTouchdownEnu.y,
    horizontalMissM,
    bearingErrorDeg,
    actualMaxAltAglM,
    apogeeResidualM,
    insideKde50: kde ? pointInKdeGeoLevel(pad, kde, 50, td.latDeg, td.lonDeg) : null,
    insideKde85: kde ? pointInKdeGeoLevel(pad, kde, 85, td.latDeg, td.lonDeg) : null,
    insideKde90: kde ? pointInKdeGeoLevel(pad, kde, 90, td.latDeg, td.lonDeg) : null,
    insideKde99: kde ? pointInKdeGeoLevel(pad, kde, 99, td.latDeg, td.lonDeg) : null,
    reachedGround: log.gpsTrack?.reachedGround ?? false,
  };
}

/** Build a crew walk-out deep link for Google Maps (validated WGS-84 coordinates). */
export function buildGoogleMapsWalkoutUrl(latDeg: number, lonDeg: number): string {
  assertValidLatLon(latDeg, lonDeg);
  return `https://www.google.com/maps/search/?api=1&query=${latDeg.toFixed(6)},${lonDeg.toFixed(6)}`;
}

/** Build a crew walk-out deep link for Apple Maps (validated WGS-84 coordinates). */
export function buildAppleMapsWalkoutUrl(latDeg: number, lonDeg: number, label: string = 'Predicted Landing'): string {
  assertValidLatLon(latDeg, lonDeg);
  return `https://maps.apple.com/?ll=${latDeg.toFixed(6)},${lonDeg.toFixed(6)}&q=${encodeURIComponent(label)}`;
}

/** Escape XML special entities and strip XML 1.0 illegal control characters. */
function escapeXml(text: string): string {
  // Strip C0 control characters disallowed by XML 1.0 (keeping TAB 0x09, LF 0x0A, CR 0x0D).
  const sanitized = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface RecoveryExportInput {
  missionName: string;
  pad: GeoPadOrigin;
  sustainerPoints?: TrajectoryPointEnu[];
  boosterPoints?: TrajectoryPointEnu[];
  predictedTouchdownEnu?: { x: number; y: number } | null;
  boosterTouchdownEnu?: { x: number; y: number } | null;
  kde?: KdeContourResult;
  /** Exact hazard branch corresponding to `kde` (never silently relabeled). */
  kdeBranch?: HazardBranchKind;
  waiverRadiusM?: number;
  keepOuts?: GeoKeepOutPolygon[];
  actualLog?: ParsedFlightLog | null;
}

/**
 * Export recovery waypoints, 3D sustainer/booster tracks, and KDE contours as valid GPX 1.1 XML.
 */
export function exportRecoveryGpx(input: RecoveryExportInput): string {
  assertValidLatLon(input.pad.latDeg, input.pad.lonDeg);
  const branch = input.kdeBranch ?? 'nominal';
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Astraea Workstation" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${escapeXml(input.missionName)} — Recovery Package</name>`,
    `    <desc>${escapeXml(RECOVERY_MAP_DISCLAIMER)}</desc>`,
    '  </metadata>',
  ];

  const addWpt = (lat: number, lon: number, ele: number, name: string, desc: string) => {
    lines.push(`  <wpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">`);
    lines.push(`    <ele>${ele.toFixed(1)}</ele>`);
    lines.push(`    <name>${escapeXml(name)}</name>`);
    lines.push(`    <desc>${escapeXml(desc)}</desc>`);
    lines.push('  </wpt>');
  };

  addWpt(input.pad.latDeg, input.pad.lonDeg, input.pad.elevationAslM, input.pad.name ?? 'Launch Pad', 'Launch pad origin');

  if (input.predictedTouchdownEnu) {
    const ll = enuToLatLon(input.pad, input.predictedTouchdownEnu.x, input.predictedTouchdownEnu.y);
    addWpt(ll.latDeg, ll.lonDeg, input.pad.elevationAslM, 'Predicted Sustainer Landing', 'Nominal modeled landing');
  }
  if (input.boosterTouchdownEnu) {
    const ll = enuToLatLon(input.pad, input.boosterTouchdownEnu.x, input.boosterTouchdownEnu.y);
    addWpt(ll.latDeg, ll.lonDeg, input.pad.elevationAslM, 'Predicted Booster Landing', 'Jettisoned booster modeled landing');
  }
  if (input.actualLog?.gpsTrack?.touchdownEnu) {
    const td = input.actualLog.gpsTrack.touchdownEnu;
    addWpt(
      td.latDeg,
      td.lonDeg,
      td.altMslM ?? input.pad.elevationAslM,
      'Actual GPS Touchdown',
      `Imported ${input.actualLog.format} GPS log`,
    );
  }

  const addTrack = (name: string, coords: [number, number, number][]) => {
    if (coords.length < 2) return;
    lines.push('  <trk>');
    lines.push(`    <name>${escapeXml(name)}</name>`);
    lines.push('    <trkseg>');
    for (const [lon, lat, ele] of coords) {
      lines.push(`      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele.toFixed(1)}</ele></trkpt>`);
    }
    lines.push('    </trkseg>');
    lines.push('  </trk>');
  };

  if (input.sustainerPoints && input.sustainerPoints.length >= 2) {
    addTrack(
      'Sustainer 3D Trajectory',
      input.sustainerPoints.map((p) => {
        const ll = enuToLatLon(input.pad, p.eastM, p.northM, p.altitudeAglM);
        return [ll.lonDeg, ll.latDeg, input.pad.elevationAslM + p.altitudeAglM];
      }),
    );
  }
  if (input.boosterPoints && input.boosterPoints.length >= 2) {
    addTrack(
      'Booster 3D Trajectory',
      input.boosterPoints.map((p) => {
        const ll = enuToLatLon(input.pad, p.eastM, p.northM, p.altitudeAglM);
        return [ll.lonDeg, ll.latDeg, input.pad.elevationAslM + p.altitudeAglM];
      }),
    );
  }
  if (input.kde) {
    const fc = buildKdeContoursGeoJson(input.pad, input.kde, branch);
    for (const f of fc.features) {
      for (let rIdx = 0; rIdx < f.geometry.coordinates.length; rIdx++) {
        const ring = f.geometry.coordinates[rIdx];
        const ringRole = rIdx === 0 ? 'Outer' : `Hole ${rIdx}`;
        addTrack(
          `KDE ${String(f.properties?.label ?? '')} (${branch}, ${ringRole})`,
          ring.map(([lon, lat]) => [lon, lat, input.pad.elevationAslM]),
        );
      }
    }
  }

  lines.push('</gpx>');
  return lines.join('\n') + '\n';
}

/**
 * Export 3D phase-colored trajectories (with KML `aabbggrr` styles), terrain-draped
 * hole-preserving KDE contours (`<innerBoundaryIs>`), waiver circle, keep-out polygons,
 * actual GPS track, and crew waypoints as valid KML 2.2 XML.
 */
export function exportRecoveryKml(input: RecoveryExportInput): string {
  assertValidLatLon(input.pad.latDeg, input.pad.lonDeg);
  const branch = input.kdeBranch ?? 'nominal';
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${escapeXml(input.missionName)} — Astraea Recovery Map</name>`,
    `    <description>${escapeXml(RECOVERY_MAP_DISCLAIMER)}</description>`,
    // KML color order is aabbggrr: cyan (#22d3ee -> eed322), amber (#f59e0b -> 0b9ef5), emerald (#34d399 -> 99d334), red (#ef4444 -> 4444ef)
    '    <Style id="kde_nominal"><LineStyle><color>ffeed322</color><width>2</width></LineStyle><PolyStyle><color>44eed322</color></PolyStyle></Style>',
    '    <Style id="kde_hazard"><LineStyle><color>ff0b9ef5</color><width>2</width></LineStyle><PolyStyle><color>440b9ef5</color></PolyStyle></Style>',
    '    <Style id="waiver"><LineStyle><color>ff99d334</color><width>2</width></LineStyle><PolyStyle><color>1a99d334</color></PolyStyle></Style>',
    '    <Style id="keepout"><LineStyle><color>ff4444ef</color><width>2</width></LineStyle><PolyStyle><color>444444ef</color></PolyStyle></Style>',
    '    <Style id="actual_gps"><LineStyle><color>ffffffff</color><width>2.5</width></LineStyle></Style>',
  ];

  for (const [phase, kmlColor] of Object.entries(KML_PHASE_STYLES)) {
    lines.push(
      `    <Style id="phase_${phase}"><LineStyle><color>${kmlColor}</color><width>3</width></LineStyle></Style>`,
    );
  }

  const addPin = (name: string, lat: number, lon: number, altM: number) => {
    lines.push('    <Placemark>');
    lines.push(`      <name>${escapeXml(name)}</name>`);
    lines.push(`      <Point><coordinates>${lon.toFixed(6)},${lat.toFixed(6)},${altM.toFixed(1)}</coordinates></Point>`);
    lines.push('    </Placemark>');
  };

  addPin(input.pad.name ?? 'Launch Pad', input.pad.latDeg, input.pad.lonDeg, input.pad.elevationAslM);
  if (input.predictedTouchdownEnu) {
    const ll = enuToLatLon(input.pad, input.predictedTouchdownEnu.x, input.predictedTouchdownEnu.y);
    addPin('Predicted Sustainer Landing', ll.latDeg, ll.lonDeg, input.pad.elevationAslM);
  }
  if (input.boosterTouchdownEnu) {
    const ll = enuToLatLon(input.pad, input.boosterTouchdownEnu.x, input.boosterTouchdownEnu.y);
    addPin('Predicted Booster Landing', ll.latDeg, ll.lonDeg, input.pad.elevationAslM);
  }
  if (input.actualLog?.gpsTrack?.touchdownEnu) {
    const td = input.actualLog.gpsTrack.touchdownEnu;
    addPin(
      'Actual GPS Touchdown',
      td.latDeg,
      td.lonDeg,
      td.altMslM ?? input.pad.elevationAslM,
    );
  }
  if (input.actualLog) {
    const actualFc = buildActualGpsGeoJson(input.actualLog, input.pad.elevationAslM);
    for (const f of actualFc.features) {
      if (f.geometry.type === 'LineString' && f.geometry.coordinates.length >= 2) {
        const hasZ = f.geometry.coordinates.every((c) => c.length >= 3 && Number.isFinite(c[2]));
        const coords = f.geometry.coordinates
          .map((c) =>
            hasZ
              ? `${c[0].toFixed(6)},${c[1].toFixed(6)},${c[2].toFixed(1)}`
              : `${c[0].toFixed(6)},${c[1].toFixed(6)},0`,
          )
          .join(' ');
        lines.push('    <Placemark>');
        lines.push(`      <name>Actual GPS Track (${escapeXml(input.actualLog.format)})</name>`);
        lines.push('      <styleUrl>#actual_gps</styleUrl>');
        lines.push(`      <LineString><extrude>0</extrude><altitudeMode>${hasZ ? 'absolute' : 'clampToGround'}</altitudeMode>`);
        lines.push(`        <coordinates>${coords}</coordinates>`);
        lines.push('      </LineString>');
        lines.push('    </Placemark>');
      }
    }
  }

  const trajFc = buildTrajectoryPhaseGeoJson(input.pad, input.sustainerPoints ?? [], input.boosterPoints);
  for (const f of trajFc.features) {
    const phase = String(f.properties?.phase ?? 'coast');
    const label = `${String(f.properties?.vehicle ?? 'vehicle')} (${phase})`;
    const coords = f.geometry.coordinates.map(([lon, lat, alt]) => `${lon.toFixed(6)},${lat.toFixed(6)},${alt.toFixed(1)}`).join(' ');
    lines.push('    <Placemark>');
    lines.push(`      <name>${escapeXml(label)}</name>`);
    lines.push(`      <styleUrl>#phase_${escapeXml(phase)}</styleUrl>`);
    lines.push('      <LineString><extrude>0</extrude><altitudeMode>absolute</altitudeMode>');
    lines.push(`        <coordinates>${coords}</coordinates>`);
    lines.push('      </LineString>');
    lines.push('    </Placemark>');
  }

  const addPolygonWithHoles = (name: string, styleId: string, rings: [number, number][][]) => {
    if (rings.length === 0) return;
    const outer = closeRing(rings[0]);
    if (outer.length < 4) return;
    const fmtRing = (r: [number, number][]) =>
      r.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)},0`).join(' ');
    lines.push('    <Placemark>');
    lines.push(`      <name>${escapeXml(name)}</name>`);
    lines.push(`      <styleUrl>#${styleId}</styleUrl>`);
    lines.push('      <Polygon><altitudeMode>clampToGround</altitudeMode>');
    lines.push(`        <outerBoundaryIs><LinearRing><coordinates>${fmtRing(outer)}</coordinates></LinearRing></outerBoundaryIs>`);
    for (let h = 1; h < rings.length; h++) {
      const hole = closeRing(rings[h]);
      if (hole.length < 4) continue;
      lines.push(`        <innerBoundaryIs><LinearRing><coordinates>${fmtRing(hole)}</coordinates></LinearRing></innerBoundaryIs>`);
    }
    lines.push('      </Polygon>');
    lines.push('    </Placemark>');
  };

  if (input.kde) {
    const fc = buildKdeContoursGeoJson(input.pad, input.kde, branch);
    const styleId = branch === 'nominal' ? 'kde_nominal' : 'kde_hazard';
    for (const f of fc.features) {
      addPolygonWithHoles(
        `KDE ${String(f.properties?.label ?? '')} (${String(f.properties?.branchLabel ?? '')})`,
        styleId,
        f.geometry.coordinates as [number, number][][],
      );
    }
  }
  if (input.waiverRadiusM && input.waiverRadiusM > 0) {
    const waiver = buildWaiverCircleGeoJson(input.pad, input.waiverRadiusM);
    addPolygonWithHoles(
      `FAA Waiver Radius (${Math.round(input.waiverRadiusM)} m)`,
      'waiver',
      waiver.geometry.coordinates as [number, number][][],
    );
  }
  for (const ko of input.keepOuts ?? []) {
    addPolygonWithHoles(ko.name, 'keepout', [ko.ringLonLat]);
  }

  lines.push('  </Document>');
  lines.push('</kml>');
  return lines.join('\n') + '\n';
}
