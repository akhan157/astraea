/**
 * Wave 3b — Advisory Multi-Hour Launch-Window Timeline (Engineering Model).
 *
 * Scientific honesty & operational safety contract:
 * - Strictly an ADVISORY engineering simulation summary — NEVER presented as
 *   an operational "Go/No-Go" authorization or LCO/RSO sign-off.
 * - Fails closed on non-finite wind or threshold inputs (never silently defaults
 *   NaN wind to 0 m/s favorable).
 * - Distinguishes unassessed upper-air wind shear (`null` + explicit flag) from
 *   measured zero shear.
 * - Conservatively treats full surface wind speed as crosswind for rail-exit AoA.
 */

import { windToENU, type WindLayer } from './weather';

export interface HourlyForecastSlice {
  /** ISO-8601 valid timestamp for this forecast hour. */
  validTimeISO: string;
  /** Forecast lead time in hours relative to model cycle issuance (null if unknown). */
  leadTimeHours: number | null;
  /** Surface wind speed at pad (m/s, must be finite >= 0). */
  surfaceWindMps: number;
  /** Surface wind direction FROM (deg clockwise from north, finite). */
  surfaceWindFromDeg: number;
  /** Optional upper-air wind profile layers for 0–3 km AGL shear screening. */
  layers?: readonly WindLayer[];
  /** Optional model-predicted horizontal drift for this hour (m). */
  modeledDriftM?: number;
  /** Optional fraction of ensemble landings inside waiver boundary [0, 1]. */
  waiverContainmentFraction?: number;
}

export interface LaunchWindowConfig {
  /** Nominal rail-exit speed (m/s) used to compute conservative crosswind incidence angle. */
  railExitSpeedMps: number;
  /** Optional FAA waiver / recovery boundary radius (m). */
  waiverRadiusM?: number;
  /** Reference maximum advisory surface wind (m/s, default 8.9 m/s ≈ 20 mph NAR/TRA guideline). */
  advisoryMaxSurfaceWindMps?: number;
  /** Reference maximum advisory wind shear across 0–3 km AGL (m/s, default 15 m/s). */
  advisoryMaxShearMps?: number;
  /** Reference maximum rail-exit wind incidence angle (deg, default 15°). */
  advisoryMaxRailAoaDeg?: number;
  /** Pad elevation ASL (m) for 0–3 km AGL shear lookup (default 0 m). */
  padElevationAslM?: number;
}

export type AdvisoryTier = 'favorable' | 'caution' | 'elevated-risk';

export interface LaunchWindowHourAssessment {
  validTimeISO: string;
  leadTimeHours: number | null;
  surfaceWindMps: number;
  /** 0–3 km AGL vector wind shear (m/s), or `null` when no upper-air layers cover 0–3 km AGL. */
  upperShearMps: number | null;
  /** Conservative vertical-rail crosswind incidence angle `atan2(surfaceWind, railExitSpeed)` (deg). */
  railExitWindAoaDeg: number;
  modeledDriftM: number | null;
  waiverContainmentFraction: number | null;
  /** Advisory composite score in [0, 100] (higher = calmer modeled conditions). */
  advisoryScore: number;
  /** Strictly advisory tier — never "GO" / "NO-GO". */
  advisoryTier: AdvisoryTier;
  /** Plain-language advisory flags explaining every score deduction or unassessed dimension. */
  flags: string[];
}

export interface LaunchWindowSummary {
  provenanceTier: 'engineering-model';
  disclaimer: string;
  hours: LaunchWindowHourAssessment[];
  /** Index of the highest-scoring modeled hour (null if input empty). */
  bestHourIndex: number | null;
}

export const LAUNCH_WINDOW_DISCLAIMER =
  'Advisory engineering simulation summary only — never operational Go/No-Go flight authorization. LCO/RSO judgment, visual wind checks, and FAA waiver rules govern launch decisions.';

function assertPositiveFinite(name: string, value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be positive finite (got ${value}).`);
  }
  return value;
}

function computeUpperShearMps(
  surfaceWindMps: number,
  surfaceWindFromDeg: number,
  layers: readonly WindLayer[] | undefined,
  padElevationAslM: number,
): number | null {
  if (!layers || layers.length === 0) return null;
  const surfVec = windToENU(surfaceWindMps, surfaceWindFromDeg);
  const topTargetAsl = padElevationAslM + 3000;
  let maxDelta = 0;
  let validCount = 0;
  for (const layer of layers) {
    if (
      !Number.isFinite(layer.altitudeM) ||
      !Number.isFinite(layer.speedMs) ||
      layer.speedMs < 0 ||
      !Number.isFinite(layer.directionFromDeg)
    ) {
      continue;
    }
    if (layer.altitudeM < padElevationAslM || layer.altitudeM > topTargetAsl) continue;
    const v = windToENU(layer.speedMs, layer.directionFromDeg);
    const delta = Math.hypot(v.east - surfVec.east, v.north - surfVec.north);
    if (delta > maxDelta) maxDelta = delta;
    validCount++;
  }
  return validCount > 0 ? maxDelta : null;
}

/**
 * Evaluate a 6–12 h sequence of forecast slices into an advisory engineering launch-window strip.
 */
export function evaluateLaunchWindow(
  slices: readonly HourlyForecastSlice[],
  config: LaunchWindowConfig,
): LaunchWindowSummary {
  const railExitSpeedMps = assertPositiveFinite('railExitSpeedMps', config.railExitSpeedMps);
  const maxSurf = assertPositiveFinite(
    'advisoryMaxSurfaceWindMps',
    config.advisoryMaxSurfaceWindMps ?? 8.9,
  );
  const maxShear = assertPositiveFinite(
    'advisoryMaxShearMps',
    config.advisoryMaxShearMps ?? 15.0,
  );
  const maxAoa = assertPositiveFinite(
    'advisoryMaxRailAoaDeg',
    config.advisoryMaxRailAoaDeg ?? 15.0,
  );
  const padAlt = config.padElevationAslM ?? 0;
  if (!Number.isFinite(padAlt)) {
    throw new RangeError(`padElevationAslM must be finite (got ${padAlt}).`);
  }
  if (config.waiverRadiusM !== undefined && (!Number.isFinite(config.waiverRadiusM) || config.waiverRadiusM <= 0)) {
    throw new RangeError(`waiverRadiusM must be positive finite when supplied (got ${config.waiverRadiusM}).`);
  }

  const hours: LaunchWindowHourAssessment[] = slices.map((sl, idx) => {
    if (!Number.isFinite(sl.surfaceWindMps) || sl.surfaceWindMps < 0) {
      throw new RangeError(`Slice ${idx} (${sl.validTimeISO}): surfaceWindMps must be finite >= 0 (got ${sl.surfaceWindMps}).`);
    }
    if (!Number.isFinite(sl.surfaceWindFromDeg)) {
      throw new RangeError(`Slice ${idx} (${sl.validTimeISO}): surfaceWindFromDeg must be finite (got ${sl.surfaceWindFromDeg}).`);
    }
    if (sl.modeledDriftM !== undefined && (!Number.isFinite(sl.modeledDriftM) || sl.modeledDriftM < 0)) {
      throw new RangeError(`Slice ${idx}: modeledDriftM must be finite >= 0.`);
    }
    if (
      sl.waiverContainmentFraction !== undefined &&
      (!Number.isFinite(sl.waiverContainmentFraction) || sl.waiverContainmentFraction < 0 || sl.waiverContainmentFraction > 1)
    ) {
      throw new RangeError(`Slice ${idx}: waiverContainmentFraction must be finite in [0, 1].`);
    }

    const surf = sl.surfaceWindMps;
    const dir = sl.surfaceWindFromDeg;
    const upperShearMps = computeUpperShearMps(surf, dir, sl.layers, padAlt);
    const railExitWindAoaDeg = (Math.atan2(surf, railExitSpeedMps) * 180) / Math.PI;
    const modeledDriftM = sl.modeledDriftM ?? null;
    const waiverContainmentFraction = sl.waiverContainmentFraction ?? null;

    const flags: string[] = [];
    let penalty = 0;

    // 1. Surface wind penalty (up to 40 pts)
    const surfRatio = surf / maxSurf;
    penalty += Math.min(40, surfRatio * 30);
    if (surf > maxSurf) {
      flags.push(`Surface wind ${surf.toFixed(1)} m/s exceeds advisory ${maxSurf.toFixed(1)} m/s reference`);
    }

    // 2. Conservative vertical-rail crosswind incidence penalty (up to 25 pts)
    const aoaRatio = railExitWindAoaDeg / maxAoa;
    penalty += Math.min(25, aoaRatio * 18);
    if (railExitWindAoaDeg > maxAoa) {
      flags.push(`Rail-exit wind incidence ${railExitWindAoaDeg.toFixed(1)}° exceeds ${maxAoa.toFixed(0)}° reference`);
    }

    // 3. Upper-air 0–3 km AGL wind shear penalty (up to 20 pts; 10 pt uncertainty penalty when unassessed)
    if (upperShearMps === null) {
      penalty += 10;
      flags.push('Upper-air 0–3 km AGL wind shear not assessed (no upper-air layers supplied)');
    } else {
      const shearRatio = upperShearMps / maxShear;
      penalty += Math.min(20, shearRatio * 15);
      if (upperShearMps > maxShear) {
        flags.push(`0–3 km AGL wind shear ${upperShearMps.toFixed(1)} m/s exceeds ${maxShear.toFixed(1)} m/s reference`);
      }
    }

    // 4. Combined waiver / drift screening penalty (strictly capped at 25 pts total)
    let waiverPenalty = 0;
    if (config.waiverRadiusM && modeledDriftM !== null) {
      const driftRatio = modeledDriftM / config.waiverRadiusM;
      if (driftRatio > 0.75) {
        waiverPenalty += (driftRatio - 0.75) * 50;
        flags.push(
          `Modeled drift ${(modeledDriftM / 1000).toFixed(2)} km is ${(driftRatio * 100).toFixed(0)}% of waiver radius`,
        );
      }
    }
    if (waiverContainmentFraction !== null && waiverContainmentFraction < 0.9) {
      waiverPenalty += (0.9 - waiverContainmentFraction) * 60;
      flags.push(
        `Conditional waiver containment ${(waiverContainmentFraction * 100).toFixed(0)}% (< 90% reference)`,
      );
    }
    penalty += Math.min(25, waiverPenalty);

    const advisoryScore = Math.round(Math.max(0, Math.min(100, 100 - penalty)));
    // Any hour exceeding the surface wind reference (default 20 mph NAR/TRA limit) is strictly elevated-risk.
    const advisoryTier: AdvisoryTier =
      surf > maxSurf
        ? 'elevated-risk'
        : flags.length === 0 && advisoryScore >= 70
          ? 'favorable'
          : advisoryScore >= 45
            ? 'caution'
            : 'elevated-risk';

    return {
      validTimeISO: sl.validTimeISO,
      leadTimeHours: sl.leadTimeHours,
      surfaceWindMps: surf,
      upperShearMps,
      railExitWindAoaDeg,
      modeledDriftM,
      waiverContainmentFraction,
      advisoryScore,
      advisoryTier,
      flags,
    };
  });

  let bestHourIndex: number | null = null;
  let bestScore = -1;
  for (let i = 0; i < hours.length; i++) {
    if (hours[i].advisoryScore > bestScore) {
      bestScore = hours[i].advisoryScore;
      bestHourIndex = i;
    }
  }

  return {
    provenanceTier: 'engineering-model',
    disclaimer: LAUNCH_WINDOW_DISCLAIMER,
    hours,
    bestHourIndex,
  };
}
