/**
 * Wave 3b — Advisory Multi-Hour Launch-Window Timeline (Engineering Model).
 *
 * Scientific honesty & operational safety contract:
 * - Strictly an ADVISORY engineering simulation summary — NEVER presented as
 *   an operational "Go/No-Go" authorization or LCO/RSO sign-off.
 * - Scores each forecast hour transparently across surface wind, upper-air shear,
 *   estimated drift vs. waiver radius, and estimated rail-exit wind incidence.
 */

import { windToENU, type WindLayer } from './weather';

export interface HourlyForecastSlice {
  /** ISO-8601 valid timestamp for this forecast hour. */
  validTimeISO: string;
  /** Forecast lead time in hours relative to model cycle issuance (null if unknown). */
  leadTimeHours: number | null;
  /** Surface wind speed at pad (m/s). */
  surfaceWindMps: number;
  /** Surface wind direction FROM (deg clockwise from north). */
  surfaceWindFromDeg: number;
  /** Optional upper-air wind profile layers for shear & drift screening. */
  layers?: readonly WindLayer[];
  /** Optional model-predicted horizontal drift for this hour (m). */
  modeledDriftM?: number;
  /** Optional fraction of ensemble landings inside waiver boundary [0, 1]. */
  waiverContainmentFraction?: number;
}

export interface LaunchWindowConfig {
  /** Nominal rail-exit speed (m/s) used to compute wind-induced incidence angle. */
  railExitSpeedMps: number;
  /** Optional FAA waiver / recovery boundary radius (m). */
  waiverRadiusM?: number;
  /** Reference maximum advisory surface wind (m/s, default 8.9 m/s ≈ 20 mph NAR/TRA guideline). */
  advisoryMaxSurfaceWindMps?: number;
  /** Reference maximum advisory wind shear between surface and 3 km AGL (m/s, default 15 m/s). */
  advisoryMaxShearMps?: number;
  /** Reference maximum rail-exit wind incidence angle (deg, default 15°). */
  advisoryMaxRailAoaDeg?: number;
  /** Pad elevation ASL (m) for AGL shear lookup. */
  padElevationAslM?: number;
}

export type AdvisoryTier = 'favorable' | 'caution' | 'elevated-risk';

export interface LaunchWindowHourAssessment {
  validTimeISO: string;
  leadTimeHours: number | null;
  surfaceWindMps: number;
  upperShearMps: number;
  railExitWindAoaDeg: number;
  modeledDriftM: number | null;
  waiverContainmentFraction: number | null;
  /** Advisory composite score in [0, 100] (higher = calmer/more favorable modeled conditions). */
  advisoryScore: number;
  /** Strictly advisory tier — never "GO" / "NO-GO". */
  advisoryTier: AdvisoryTier;
  /** Plain-language advisory flags explaining every score deduction. */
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

function computeUpperShearMps(
  surfaceWindMps: number,
  surfaceWindFromDeg: number,
  layers: readonly WindLayer[] | undefined,
  padElevationAslM: number,
): number {
  if (!layers || layers.length === 0) return 0;
  const surfVec = windToENU(surfaceWindMps, surfaceWindFromDeg);
  const topTargetAsl = padElevationAslM + 3000;
  let maxDelta = 0;
  for (const layer of layers) {
    if (layer.altitudeM < padElevationAslM - 50 || layer.altitudeM > topTargetAsl + 500) continue;
    const v = windToENU(layer.speedMs, layer.directionFromDeg);
    const delta = Math.hypot(v.east - surfVec.east, v.north - surfVec.north);
    if (delta > maxDelta) maxDelta = delta;
  }
  return maxDelta;
}

/**
 * Evaluate a 6–12 h sequence of forecast slices into an advisory engineering launch-window strip.
 */
export function evaluateLaunchWindow(
  slices: readonly HourlyForecastSlice[],
  config: LaunchWindowConfig,
): LaunchWindowSummary {
  if (!Number.isFinite(config.railExitSpeedMps) || config.railExitSpeedMps <= 0) {
    throw new RangeError(`railExitSpeedMps must be positive finite (got ${config.railExitSpeedMps}).`);
  }
  const maxSurf = Math.max(1, config.advisoryMaxSurfaceWindMps ?? 8.9);
  const maxShear = Math.max(1, config.advisoryMaxShearMps ?? 15.0);
  const maxAoa = Math.max(1, config.advisoryMaxRailAoaDeg ?? 15.0);
  const padAlt = config.padElevationAslM ?? 0;

  const hours: LaunchWindowHourAssessment[] = slices.map((sl) => {
    const surf = Math.max(0, Number.isFinite(sl.surfaceWindMps) ? sl.surfaceWindMps : 0);
    const dir = Number.isFinite(sl.surfaceWindFromDeg) ? sl.surfaceWindFromDeg : 0;
    const upperShearMps = computeUpperShearMps(surf, dir, sl.layers, padAlt);
    const railExitWindAoaDeg = (Math.atan2(surf, config.railExitSpeedMps) * 180) / Math.PI;
    const modeledDriftM =
      sl.modeledDriftM !== undefined && Number.isFinite(sl.modeledDriftM) ? sl.modeledDriftM : null;
    const waiverContainmentFraction =
      sl.waiverContainmentFraction !== undefined && Number.isFinite(sl.waiverContainmentFraction)
        ? Math.max(0, Math.min(1, sl.waiverContainmentFraction))
        : null;

    const flags: string[] = [];
    let penalty = 0;

    // 1. Surface wind penalty (up to 40 pts)
    const surfRatio = surf / maxSurf;
    penalty += Math.min(40, surfRatio * 30);
    if (surf > maxSurf) {
      flags.push(`Surface wind ${surf.toFixed(1)} m/s exceeds advisory ${maxSurf.toFixed(1)} m/s reference`);
    }

    // 2. Rail-exit crosswind incidence penalty (up to 25 pts)
    const aoaRatio = railExitWindAoaDeg / maxAoa;
    penalty += Math.min(25, aoaRatio * 18);
    if (railExitWindAoaDeg > maxAoa) {
      flags.push(`Rail-exit wind incidence ${railExitWindAoaDeg.toFixed(1)}° exceeds ${maxAoa.toFixed(0)}° reference`);
    }

    // 3. Upper-air wind shear penalty (up to 20 pts)
    const shearRatio = upperShearMps / maxShear;
    penalty += Math.min(20, shearRatio * 15);
    if (upperShearMps > maxShear) {
      flags.push(`0–3 km wind shear ${upperShearMps.toFixed(1)} m/s exceeds ${maxShear.toFixed(0)} m/s reference`);
    }

    // 4. Waiver / drift screening penalty (up to 25 pts)
    if (config.waiverRadiusM && config.waiverRadiusM > 0 && modeledDriftM !== null) {
      const driftRatio = modeledDriftM / config.waiverRadiusM;
      if (driftRatio > 0.75) {
        penalty += Math.min(25, (driftRatio - 0.75) * 50);
        flags.push(
          `Modeled drift ${(modeledDriftM / 1000).toFixed(2)} km is ${(driftRatio * 100).toFixed(0)}% of waiver radius`,
        );
      }
    }
    if (waiverContainmentFraction !== null && waiverContainmentFraction < 0.9) {
      penalty += Math.min(25, (0.9 - waiverContainmentFraction) * 60);
      flags.push(
        `Conditional waiver containment ${(waiverContainmentFraction * 100).toFixed(0)}% (< 90% reference)`,
      );
    }

    const advisoryScore = Math.round(Math.max(0, Math.min(100, 100 - penalty)));
    const advisoryTier: AdvisoryTier =
      flags.length === 0 && advisoryScore >= 70
        ? 'favorable'
        : advisoryScore >= 45 && surf <= maxSurf * 1.15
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
