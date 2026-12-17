/**
 * Wave 3b — Launch-Rail Azimuth & Tilt Centering Assist (Engineering Model).
 *
 * Recommends a conservative rail tilt (`[minElevationDeg, 90°]`) and rail azimuth
 * to offset modeled recovery drift (or pull a landing closer to a recovery target)
 * while strictly enforcing configured tilt limits and prohibited spectator/flight-line
 * azimuth sectors AFTER integer/half-degree quantization.
 *
 * Strictly advisory (`Engineering model`) — never overrides RSO rail setup limits.
 */

export interface RailAssistInput {
  /** Modeled nominal landing offset with vertical/baseline rail (m East, m North). */
  baselineLandingEnuM: { eastM: number; northM: number };
  /** Target recovery center in local ENU (default `{ eastM: 0, northM: 0 }` = pad). */
  targetLandingEnuM?: { eastM: number; northM: number };
  /** Modeled apogee altitude AGL (m). */
  apogeeAglM: number;
  /** Modeled rail-exit speed (m/s). */
  railExitSpeedMps: number;
  /** Surface wind speed at pad (m/s, finite >= 0). */
  surfaceWindMps: number;
  /** Surface wind direction FROM (deg clockwise from north, finite). */
  surfaceWindFromDeg: number;
  /** Minimum allowable rail elevation from horizontal (deg, default 80°; hard floor 75°). */
  minElevationDeg?: number;
  /** Maximum allowable rail tilt away from vertical (deg, default 10°; hard ceiling 15°). */
  maxTiltFromVerticalDeg?: number;
  /** Optional safety azimuth sector to avoid pointing into (e.g. flight line / spectators, deg ± halfWidth). */
  prohibitedAzimuthSector?: { centerDeg: number; halfWidthDeg: number };
}

export interface RailAssistRecommendation {
  provenanceTier: 'engineering-model';
  /** Recommended rail elevation from horizontal (deg, strictly >= max(75, minElevationDeg) and <= 90). */
  recommendedElevationDeg: number;
  /** Recommended rail tilt from vertical (deg, `90 - elevation`). */
  recommendedTiltFromVerticalDeg: number;
  /** Recommended rail azimuth pointing direction (deg clockwise from north, `[0, 360)`). */
  recommendedAzimuthDeg: number;
  /** Baseline drift magnitude to target (m). */
  baselineMissM: number;
  /** First-order estimated drift after applying the returned quantized rail tilt & azimuth (m). */
  estimatedPostAssistMissM: number;
  /** First-order lateral ballistic offset per degree of rail tilt `0.85 * H * tan(1°)` (m/deg). */
  sensitivityMPerDeg: number;
  /** Conservative vertical-rail crosswind incidence angle `atan2(surfaceWind, railExitSpeed)` (deg). */
  railExitCrosswindAoaDeg: number;
  /** Advisory notes (weathercocking, prohibited azimuth clamping, or speed warnings). */
  advisories: string[];
  disclaimer: string;
}

export const RAIL_ASSIST_DISCLAIMER =
  'Engineering model — first-order rail centering estimate only (heuristic 0.85·H·tan(θ) screen). Always verify final trajectory in 6-DOF simulation and obey RSO/range maximum tilt and flight-line pointing rules.';

function normalizeAzimuth(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs(normalizeAzimuth(a) - normalizeAzimuth(b));
  return Math.min(d, 360 - d);
}

/**
 * Compute an advisory launch-rail elevation and azimuth recommendation to reduce
 * modeled recovery drift toward the target recovery point within safe tilt & sector bounds.
 */
export function computeRailCenteringAssist(input: RailAssistInput): RailAssistRecommendation {
  if (!Number.isFinite(input.apogeeAglM) || input.apogeeAglM <= 0) {
    throw new RangeError(`apogeeAglM must be positive finite (got ${input.apogeeAglM}).`);
  }
  if (!Number.isFinite(input.railExitSpeedMps) || input.railExitSpeedMps <= 0) {
    throw new RangeError(`railExitSpeedMps must be positive finite (got ${input.railExitSpeedMps}).`);
  }
  if (!Number.isFinite(input.baselineLandingEnuM.eastM) || !Number.isFinite(input.baselineLandingEnuM.northM)) {
    throw new RangeError('baselineLandingEnuM coordinates must be finite.');
  }
  if (!Number.isFinite(input.surfaceWindMps) || input.surfaceWindMps < 0) {
    throw new RangeError(`surfaceWindMps must be finite >= 0 (got ${input.surfaceWindMps}).`);
  }
  if (!Number.isFinite(input.surfaceWindFromDeg)) {
    throw new RangeError(`surfaceWindFromDeg must be finite (got ${input.surfaceWindFromDeg}).`);
  }
  const target = input.targetLandingEnuM ?? { eastM: 0, northM: 0 };
  if (!Number.isFinite(target.eastM) || !Number.isFinite(target.northM)) {
    throw new RangeError('targetLandingEnuM coordinates must be finite.');
  }

  const rawMinElev = input.minElevationDeg ?? 80;
  const rawMaxTilt = input.maxTiltFromVerticalDeg ?? 10;
  if (!Number.isFinite(rawMinElev) || rawMinElev < 0 || rawMinElev > 90) {
    throw new RangeError(`minElevationDeg must be finite in [0, 90] (got ${rawMinElev}).`);
  }
  if (!Number.isFinite(rawMaxTilt) || rawMaxTilt < 0 || rawMaxTilt > 90) {
    throw new RangeError(`maxTiltFromVerticalDeg must be finite in [0, 90] (got ${rawMaxTilt}).`);
  }

  if (input.prohibitedAzimuthSector) {
    const { centerDeg, halfWidthDeg } = input.prohibitedAzimuthSector;
    if (!Number.isFinite(centerDeg) || !Number.isFinite(halfWidthDeg) || halfWidthDeg < 0 || halfWidthDeg > 180) {
      throw new RangeError(
        `prohibitedAzimuthSector requires finite centerDeg and halfWidthDeg in [0, 180] (got center=${centerDeg}, halfWidth=${halfWidthDeg}).`,
      );
    }
  }

  const errEast = input.baselineLandingEnuM.eastM - target.eastM;
  const errNorth = input.baselineLandingEnuM.northM - target.northM;
  const baselineMissM = Math.hypot(errEast, errNorth);

  // Hard safety clamp: never recommend steeper than 15° from vertical (75° elevation).
  const minElev = Math.max(75, Math.min(90, rawMinElev));
  const maxTilt = Math.max(0, Math.min(90 - minElev, rawMaxTilt));

  const advisories: string[] = [];
  const railExitCrosswindAoaDeg = (Math.atan2(input.surfaceWindMps, input.railExitSpeedMps) * 180) / Math.PI;

  if (input.railExitSpeedMps < 15.24) {
    advisories.push(
      `Rail-exit speed (${input.railExitSpeedMps.toFixed(1)} m/s) is below the 15.2 m/s (50 ft/s) HPR guideline; weathercocking uncertainty is high.`,
    );
  }
  if (railExitCrosswindAoaDeg > 12) {
    advisories.push(
      `High conservative vertical-rail crosswind incidence (${railExitCrosswindAoaDeg.toFixed(1)}°); verify stability margin and wind-cocking in 6-DOF before tilting rail.`,
    );
  }

  // First-order ballistic horizontal shift per degree of rail tilt: 0.85 * H * tan(1°).
  const sensitivityMPerDeg = Math.max(1, 0.85 * input.apogeeAglM * Math.tan(Math.PI / 180));

  const rawAzimuth =
    baselineMissM > 1
      ? normalizeAzimuth((Math.atan2(-errEast, -errNorth) * 180) / Math.PI)
      : normalizeAzimuth(input.surfaceWindFromDeg);

  let chosenAzimuthDeg = normalizeAzimuth(Math.round(rawAzimuth));
  let desiredTiltDeg = Math.min(maxTilt, baselineMissM / sensitivityMPerDeg);

  // Enforce prohibited azimuth sector AFTER integer degree quantization!
  if (input.prohibitedAzimuthSector) {
    const center = normalizeAzimuth(input.prohibitedAzimuthSector.centerDeg);
    const hw = input.prohibitedAzimuthSector.halfWidthDeg;
    if (hw >= 180) {
      desiredTiltDeg = 0;
      advisories.push('Prohibited azimuth sector spans the full 360° circle; keeping rail strictly vertical (90°).');
    } else if (angularDiffDeg(chosenAzimuthDeg, center) < hw) {
      // Quantize strictly OUTWARD from prohibited sector center so integer azimuth never falls inside.
      const edgeCCW = normalizeAzimuth(Math.floor(center - hw));
      const edgeCW = normalizeAzimuth(Math.ceil(center + hw));
      const candidates = [edgeCCW, edgeCW].filter((az) => angularDiffDeg(az, center) >= hw - 1e-9);
      if (candidates.length === 0) {
        desiredTiltDeg = 0;
        advisories.push('No integer rail azimuth clears the prohibited sector; keeping rail strictly vertical (90°).');
      } else {
        chosenAzimuthDeg =
          candidates.length === 1
            ? candidates[0]
            : angularDiffDeg(rawAzimuth, candidates[0]) <= angularDiffDeg(rawAzimuth, candidates[1])
              ? candidates[0]
              : candidates[1];
        const cosProj = Math.cos((angularDiffDeg(rawAzimuth, chosenAzimuthDeg) * Math.PI) / 180);
        desiredTiltDeg = Math.max(0, desiredTiltDeg * Math.max(0, cosProj));
        advisories.push(
          `Clamped rail azimuth to ${chosenAzimuthDeg}° to stay strictly outside prohibited safety sector (${center.toFixed(0)}° ± ${hw.toFixed(1)}°).`,
        );
      }
    }
  }

  // Keep rail vertical when drift error is negligible (< 5% of apogee and < 50 m).
  if (baselineMissM < Math.min(50, input.apogeeAglM * 0.05)) {
    desiredTiltDeg = 0;
  }

  // Floor (never round up!) to 0.5° launcher increments so elevation is strictly >= minElev!
  const recommendedTiltFromVerticalDeg = Math.floor(Math.min(maxTilt, desiredTiltDeg) * 2 + 1e-9) / 2;
  const recommendedElevationDeg = 90 - recommendedTiltFromVerticalDeg;

  // Estimate residual miss using the ACTUAL returned quantized azimuth & tilt!
  const azRad = (chosenAzimuthDeg * Math.PI) / 180;
  const shiftM = 0.85 * input.apogeeAglM * Math.tan((recommendedTiltFromVerticalDeg * Math.PI) / 180);
  const postEast = errEast + Math.sin(azRad) * shiftM;
  const postNorth = errNorth + Math.cos(azRad) * shiftM;
  const estimatedPostAssistMissM = Math.hypot(postEast, postNorth);

  if (recommendedTiltFromVerticalDeg >= Math.floor(maxTilt * 2) / 2 - 1e-6 && baselineMissM / sensitivityMPerDeg > maxTilt) {
    advisories.push(
      `Tilt capped at ${recommendedTiltFromVerticalDeg.toFixed(1)}° from vertical (strictly respecting ${minElev.toFixed(1)}° minimum elevation); consider lower main deploy altitude or waiting for calmer winds.`,
    );
  }

  return {
    provenanceTier: 'engineering-model',
    recommendedElevationDeg,
    recommendedTiltFromVerticalDeg,
    recommendedAzimuthDeg: chosenAzimuthDeg,
    baselineMissM,
    estimatedPostAssistMissM,
    sensitivityMPerDeg,
    railExitCrosswindAoaDeg,
    advisories,
    disclaimer: RAIL_ASSIST_DISCLAIMER,
  };
}
