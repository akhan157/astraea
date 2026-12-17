/**
 * Wave 3a — WGS-84 Geodetic Recovery GeoJSON, Turf.js Keep-Out / Waiver / Airspace
 * Evaluation, Post-Flight GPS Residual Overlay, and Field-Recovery GPX 1.1 / KML 2.2
 * & Crew Walk-Out Handoff.
 *
 * Scientific honesty invariants:
 * - Every contour & keep-out fraction carries explicit provenance (`engineering-model`)
 *   and a mandatory disclaimer that conditional simulation fractions never constitute
 *   operational flight approval, FAA waiver approval, or Part 450 E_c clearance.
 */

import turfArea from '@turf/area';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import turfCircle from '@turf/circle';
import type { Feature, FeatureCollection, LineString, Point, Polygon } from 'geojson';
import type { KdeContourResult } from '../../sim/kdeContours';
import { clopperPearsonCI } from '../../sim/kdeContours';
import type { ParsedFlightLog } from '../../io/flightLogs';
import type { HazardBranchKind } from '../../sim/monteCarlo';

const WGS84_A_M = 6378137.0;
const WGS84_E2 = 0.00669437999014;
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
  ringLonLat: [number, number][];
}

export interface AirspaceConflict {
  airspaceId: string;
  name: string;
  typeCode: string;
  padInsideHorizontal: boolean;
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
  conditionalFraction: number;
  ci95Low: number;
  ci95High: number;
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
  insideKde50: boolean;
  insideKde85: boolean;
  insideKde90: boolean;
  insideKde99: boolean;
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

function wgs84CurvatureRadii(latDeg: number): { rN: number; rM: number } {
  const sinLat = Math.sin(latDeg * DEG2RAD);
  const denom = Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const rN = WGS84_A_M / denom;
  const rM = (WGS84_A_M * (1 - WGS84_E2)) / (denom * denom * denom);
  return { rN, rM };
}

/** Convert local tangent-plane ENU offset (meters) to WGS-84 `(latDeg, lonDeg)`. */
export function enuToLatLon(
  pad: Pick<GeoPadOrigin, 'latDeg' | 'lonDeg'>,
  eastM: number,
  northM: number,
): { latDeg: number; lonDeg: number } {
  assertValidLatLon(pad.latDeg, pad.lonDeg);
  const { rN, rM } = wgs84CurvatureRadii(pad.latDeg);
  const dLatDeg = (northM / rM) * RAD2DEG;
  const cosLat = Math.max(1e-6, Math.cos(pad.latDeg * DEG2RAD));
  const dLonDeg = (eastM / (rN * cosLat)) * RAD2DEG;
  const latDeg = Math.max(-90, Math.min(90, pad.latDeg + dLatDeg));
  let lonDeg = pad.lonDeg + dLonDeg;
  while (lonDeg > 180) lonDeg -= 360;
  while (lonDeg < -180) lonDeg += 360;
  return { latDeg, lonDeg };
}

/** Convert WGS-84 `(latDeg, lonDeg)` to local tangent-plane ENU offset (meters) from pad. */
export function latLonToEnu(
  pad: Pick<GeoPadOrigin, 'latDeg' | 'lonDeg'>,
  latDeg: number,
  lonDeg: number,
): { eastM: number; northM: number } {
  assertValidLatLon(pad.latDeg, pad.lonDeg);
  assertValidLatLon(latDeg, lonDeg);
  const { rN, rM } = wgs84CurvatureRadii(pad.latDeg);
  const dLatRad = (latDeg - pad.latDeg) * DEG2RAD;
  let dLonDeg = lonDeg - pad.lonDeg;
  if (dLonDeg > 180) dLonDeg -= 360;
  if (dLonDeg < -180) dLonDeg += 360;
  const dLonRad = dLonDeg * DEG2RAD;
  return {
    eastM: dLonRad * rN * Math.cos(pad.latDeg * DEG2RAD),
    northM: dLatRad * rM,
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

/** Phase colors matching Astraea's flight telemetry palette. */
export const PHASE_COLORS: Record<NonNullable<TrajectoryPointEnu['phase']>, string> = {
  boost: '#f97316',
  coast: '#38bdf8',
  drogue: '#facc15',
  main: '#34d399',
  booster_descent: '#c084fc',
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
      const ll = enuToLatLon(pad, p.eastM, p.northM);
      return [ll.lonDeg, ll.latDeg, pad.elevationAslM + p.altitudeAglM];
    };

    coords.push(toCoord(pts[0]));
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      const phase = p.phase ?? defaultPhase;
      const coord = toCoord(p);
      if (phase !== currentPhase) {
        // Connect phase transition seamlessly.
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
 * Convert a Wave 2 `KdeContourResult` into terrain-draped WGS-84 GeoJSON polygons
 * with exact `@turf/area` geodesic areas and explicit per-branch `engineering-model` provenance.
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

  for (const level of kde.levels) {
    for (let ringIdx = 0; ringIdx < level.polygons.length; ringIdx++) {
      const polyEnu = level.polygons[ringIdx];
      if (polyEnu.length < 3) continue;
      const ringLonLat = closeRing(
        polyEnu.map((pt) => {
          const ll = enuToLatLon(pad, pt.x, pt.y);
          return [ll.lonDeg, ll.latDeg] as [number, number];
        }),
      );
      if (ringLonLat.length < 4) continue;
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
          ringIndex: ringIdx,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ringLonLat],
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
  const ci =
    totalCount > 0
      ? clopperPearsonCI(insideCount, totalCount)
      : { ci95Low: 0, ci95High: 1 };
  return {
    polygonId: polygon.id,
    polygonName: polygon.name,
    kind: polygon.kind,
    areaKm2,
    insideCount,
    totalCount,
    conditionalFraction: totalCount > 0 ? insideCount / totalCount : 0,
    ci95Low: ci.ci95Low,
    ci95High: ci.ci95High,
    disclaimer: RECOVERY_MAP_DISCLAIMER,
  };
}

/**
 * Parse normalized FAA NASR / Special Use Airspace (SUA) GeoJSON features.
 * Supports standard GeoJSON FeatureCollection with `Polygon` geometries and
 * `UPPER_VAL` / `LOWER_VAL` (ft or m) or `upperAltAslM` / `lowerAltAslM` properties.
 */
export function parseFaaSuaGeoJson(raw: unknown): FaaSuaAirspaceFeature[] {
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
    if (!feat?.geometry || feat.geometry.type !== 'Polygon' || !Array.isArray(feat.geometry.coordinates)) {
      continue;
    }
    const outer = feat.geometry.coordinates[0];
    if (!Array.isArray(outer) || outer.length < 4) continue;
    const ring: [number, number][] = [];
    for (const c of outer) {
      if (Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1]))) {
        ring.push([Number(c[0]), Number(c[1])]);
      }
    }
    if (ring.length < 4) continue;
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
        : Number.isFinite(Number(props.LOWER_VAL))
          ? Number(props.LOWER_VAL) * 0.3048
          : 0;
    const upperAltAslM =
      typeof props.upperAltAslM === 'number'
        ? props.upperAltAslM
        : Number.isFinite(Number(props.UPPER_VAL))
          ? Number(props.UPPER_VAL) * 0.3048
          : 18288;
    out.push({
      id: String(feat.id ?? props.IDENT ?? `sua-${i}`),
      name,
      typeCode,
      lowerAltAslM,
      upperAltAslM,
      ringLonLat: closeRing(ring),
    });
  }
  return out;
}

/** Check advisory horizontal + vertical intersection of a pad & apogee against FAA SUA polygons. */
export function checkAirspaceIntersections(
  pad: GeoPadOrigin,
  maxApogeeAglM: number,
  airspaces: FaaSuaAirspaceFeature[],
): AirspaceConflict[] {
  assertValidLatLon(pad.latDeg, pad.lonDeg);
  const padPt: Feature<Point> = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [pad.lonDeg, pad.latDeg] },
  };
  const peakAslM = pad.elevationAslM + Math.max(0, maxApogeeAglM);
  const conflicts: AirspaceConflict[] = [];
  for (const sua of airspaces) {
    const poly: Feature<Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [closeRing(sua.ringLonLat)] },
    };
    const padInsideHorizontal = booleanPointInPolygon(padPt, poly);
    const verticalOverlap = peakAslM >= sua.lowerAltAslM && pad.elevationAslM <= sua.upperAltAslM;
    if (padInsideHorizontal && verticalOverlap) {
      conflicts.push({
        airspaceId: sua.id,
        name: sua.name,
        typeCode: sua.typeCode,
        padInsideHorizontal,
        verticalOverlap,
        advisory: `Advisory: pad/trajectory overlaps ${sua.name} (${sua.typeCode}, ${Math.round(sua.lowerAltAslM)}–${Math.round(sua.upperAltAslM)} m ASL). Verify active NOTAMs, TFRs, and FAA COA.`,
      });
    }
  }
  return conflicts;
}

/** Convert an imported Wave 2 `ParsedFlightLog` GPS track into WGS-84 GeoJSON. */
export function buildActualGpsGeoJson(log: ParsedFlightLog): FeatureCollection<LineString | Point> {
  const features: Feature<LineString | Point>[] = [];
  const gpsSamples = log.samples.filter(
    (s) => s.latDeg !== undefined && s.lonDeg !== undefined && Number.isFinite(s.latDeg) && Number.isFinite(s.lonDeg),
  );
  if (gpsSamples.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { kind: 'actual-gps-track', format: log.format, color: '#ffffff' },
      geometry: {
        type: 'LineString',
        coordinates: gpsSamples.map((s) => [s.lonDeg!, s.latDeg!, s.gpsAltMslM ?? s.altitudeAglM ?? 0]),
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

/** Check whether a geographic point falls inside a KDE level polygon (with even-odd hole parity). */
function pointInKdeGeoLevel(
  pad: GeoPadOrigin,
  kde: KdeContourResult,
  levelPct: number,
  latDeg: number,
  lonDeg: number,
): boolean {
  const level = kde.levels.find((l) => Math.abs(l.levelPct - levelPct) < 1e-6);
  if (!level) return false;
  const pt: Feature<Point> = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [lonDeg, latDeg] },
  };
  let insideCount = 0;
  for (const polyEnu of level.polygons) {
    if (polyEnu.length < 3) continue;
    const ring = closeRing(
      polyEnu.map((p) => {
        const ll = enuToLatLon(pad, p.x, p.y);
        return [ll.lonDeg, ll.latDeg] as [number, number];
      }),
    );
    if (ring.length < 4) continue;
    const poly: Feature<Polygon> = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [ring] },
    };
    if (booleanPointInPolygon(pt, poly)) {
      insideCount++;
    }
  }
  return insideCount % 2 === 1;
}

/** Compare predicted nominal touchdown & KDE contours against an imported post-flight GPS log. */
export function comparePredictedVsActualGps(
  pad: GeoPadOrigin,
  predictedTouchdownEnu: { x: number; y: number },
  predictedApogeeAglM: number | null,
  log: ParsedFlightLog,
  kde?: KdeContourResult,
): GpsComparisonResult | null {
  const td = log.gpsTrack?.touchdownEnu;
  if (!td) return null;
  const actualEnu = latLonToEnu(pad, td.latDeg, td.lonDeg);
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
    insideKde50: kde ? pointInKdeGeoLevel(pad, kde, 50, td.latDeg, td.lonDeg) : false,
    insideKde85: kde ? pointInKdeGeoLevel(pad, kde, 85, td.latDeg, td.lonDeg) : false,
    insideKde90: kde ? pointInKdeGeoLevel(pad, kde, 90, td.latDeg, td.lonDeg) : false,
    insideKde99: kde ? pointInKdeGeoLevel(pad, kde, 99, td.latDeg, td.lonDeg) : false,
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

function escapeXml(text: string): string {
  return text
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
  predictedTouchdownEnu?: { x: number; y: number };
  boosterTouchdownEnu?: { x: number; y: number };
  kde?: KdeContourResult;
  waiverRadiusM?: number;
  keepOuts?: GeoKeepOutPolygon[];
  actualLog?: ParsedFlightLog | null;
}

/**
 * Export recovery waypoints, 3D sustainer/booster tracks, and KDE contours as valid GPX 1.1 XML.
 */
export function exportRecoveryGpx(input: RecoveryExportInput): string {
  assertValidLatLon(input.pad.latDeg, input.pad.lonDeg);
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
        const ll = enuToLatLon(input.pad, p.eastM, p.northM);
        return [ll.lonDeg, ll.latDeg, input.pad.elevationAslM + p.altitudeAglM];
      }),
    );
  }
  if (input.boosterPoints && input.boosterPoints.length >= 2) {
    addTrack(
      'Booster 3D Trajectory',
      input.boosterPoints.map((p) => {
        const ll = enuToLatLon(input.pad, p.eastM, p.northM);
        return [ll.lonDeg, ll.latDeg, input.pad.elevationAslM + p.altitudeAglM];
      }),
    );
  }
  if (input.kde) {
    const fc = buildKdeContoursGeoJson(input.pad, input.kde, 'nominal');
    for (const f of fc.features) {
      const ring = f.geometry.coordinates[0];
      addTrack(
        `KDE ${String(f.properties?.label ?? '')} Contour`,
        ring.map(([lon, lat]) => [lon, lat, input.pad.elevationAslM]),
      );
    }
  }

  lines.push('</gpx>');
  return lines.join('\n') + '\n';
}

/**
 * Export 3D phase-colored trajectories, terrain-draped KDE contours, waiver circle,
 * keep-out polygons, and crew waypoints as valid KML 2.2 XML (Google Earth / GIS ready).
 */
export function exportRecoveryKml(input: RecoveryExportInput): string {
  assertValidLatLon(input.pad.latDeg, input.pad.lonDeg);
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${escapeXml(input.missionName)} — Astraea Recovery Map</name>`,
    `    <description>${escapeXml(RECOVERY_MAP_DISCLAIMER)}</description>`,
    '    <Style id="kde90"><LineStyle><color>ff22d3ee</color><width>2</width></LineStyle><PolyStyle><color>4422d3ee</color></PolyStyle></Style>',
    '    <Style id="waiver"><LineStyle><color>ff34d399</color><width>2</width></LineStyle><PolyStyle><color>1a34d399</color></PolyStyle></Style>',
    '    <Style id="keepout"><LineStyle><color>ff4444ef</color><width>2</width></LineStyle><PolyStyle><color>444444ef</color></PolyStyle></Style>',
    '    <Style id="track"><LineStyle><color>ff38bdf8</color><width>3</width></LineStyle></Style>',
  ];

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
    const actualFc = buildActualGpsGeoJson(input.actualLog);
    for (const f of actualFc.features) {
      if (f.geometry.type === 'LineString' && f.geometry.coordinates.length >= 2) {
        const coords = f.geometry.coordinates
          .map(([lon, lat, alt]) => `${lon.toFixed(6)},${lat.toFixed(6)},${(alt ?? input.pad.elevationAslM).toFixed(1)}`)
          .join(' ');
        lines.push('    <Placemark>');
        lines.push(`      <name>Actual GPS Track (${escapeXml(input.actualLog.format)})</name>`);
        lines.push('      <styleUrl>#track</styleUrl>');
        lines.push('      <LineString><extrude>0</extrude><altitudeMode>absolute</altitudeMode>');
        lines.push(`        <coordinates>${coords}</coordinates>`);
        lines.push('      </LineString>');
        lines.push('    </Placemark>');
      }
    }
  }

  const trajFc = buildTrajectoryPhaseGeoJson(input.pad, input.sustainerPoints ?? [], input.boosterPoints);
  for (const f of trajFc.features) {
    const label = `${String(f.properties?.vehicle ?? 'vehicle')} (${String(f.properties?.phase ?? 'phase')})`;
    const coords = f.geometry.coordinates.map(([lon, lat, alt]) => `${lon.toFixed(6)},${lat.toFixed(6)},${alt.toFixed(1)}`).join(' ');
    lines.push('    <Placemark>');
    lines.push(`      <name>${escapeXml(label)}</name>`);
    lines.push('      <styleUrl>#track</styleUrl>');
    lines.push('      <LineString><extrude>0</extrude><altitudeMode>absolute</altitudeMode>');
    lines.push(`        <coordinates>${coords}</coordinates>`);
    lines.push('      </LineString>');
    lines.push('    </Placemark>');
  }

  const addPolygon = (name: string, styleId: string, ring: [number, number][]) => {
    const closed = closeRing(ring);
    if (closed.length < 4) return;
    const coords = closed.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)},0`).join(' ');
    lines.push('    <Placemark>');
    lines.push(`      <name>${escapeXml(name)}</name>`);
    lines.push(`      <styleUrl>#${styleId}</styleUrl>`);
    lines.push('      <Polygon><altitudeMode>clampToGround</altitudeMode><outerBoundaryIs><LinearRing>');
    lines.push(`        <coordinates>${coords}</coordinates>`);
    lines.push('      </LinearRing></outerBoundaryIs></Polygon>');
    lines.push('    </Placemark>');
  };

  if (input.kde) {
    const fc = buildKdeContoursGeoJson(input.pad, input.kde, 'nominal');
    for (const f of fc.features) {
      addPolygon(
        `KDE ${String(f.properties?.label ?? '')} (${String(f.properties?.branchLabel ?? '')})`,
        'kde90',
        f.geometry.coordinates[0] as [number, number][],
      );
    }
  }
  if (input.waiverRadiusM && input.waiverRadiusM > 0) {
    const waiver = buildWaiverCircleGeoJson(input.pad, input.waiverRadiusM);
    addPolygon(
      `FAA Waiver Radius (${Math.round(input.waiverRadiusM)} m)`,
      'waiver',
      waiver.geometry.coordinates[0] as [number, number][],
    );
  }
  for (const ko of input.keepOuts ?? []) {
    addPolygon(ko.name, 'keepout', ko.ringLonLat);
  }

  lines.push('  </Document>');
  lines.push('</kml>');
  return lines.join('\n') + '\n';
}
