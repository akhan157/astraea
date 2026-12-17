/**
 * Wave 3b — Launch-Rail Azimuth & Tilt Centering Assist (Engineering Model).
 *
 * Recommends a conservative rail tilt (`[minElevationDeg, 90°]`) and rail azimuth
 * to offset modeled recovery drift (or pull a landing closer to a recovery target)
 * while respecting NAR / TRA / IREC safe tilt limits, weathercocking sensitivity,
 * and minimum rail-exit speed constraints.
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
  /** Surface wind speed at pad (m/s). */
  surfaceWindMps: number;
  /** Surface wind direction FROM (deg clockwise from north). */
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
  /** Recommended rail elevation from horizontal (deg, in [75, 90]). */
  recommendedElevationDeg: number;
  /** Recommended rail tilt from vertical (deg, `90 - elevation`). */
  recommendedTiltFromVerticalDeg: number;
  /** Recommended rail azimuth pointing direction (deg clockwise from north, `[0, 360)`). */
  recommendedAzimuthDeg: number;
  /** Baseline drift magnitude to target (m). */
  baselineMissM: number;
  /** First-order estimated drift after rail centering (m). */
  estimatedPostAssistMissM: number;
  /** Estimated lateral ballistic offset per degree of rail tilt (m/deg). */
  sensitivityMPerDeg: number;
  /** Estimated rail-exit crosswind angle of attack (deg). */
  railExitCrosswindAoaDeg: number;
  /** Advisory notes (weathercocking, prohibited azimuth clamping, or speed warnings). */
  advisories: string[];
  disclaimer: string;
}

export const RAIL_ASSIST_DISCLAIMER =
  'Engineering model — first-order rail centering estimate only. Always verify final trajectory in 6-DOF simulation and obey RSO/range maximum tilt and flight-line pointing rules.';

function normalizeAzimuth(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs(normalizeAzimuth(a) - normalizeAzimuth(b));
  return Math.min(d, 360 - d);
}

/**
 * Compute an advisory launch-rail elevation and azimuth recommendation to reduce
 * modeled recovery drift toward the target recovery point within safe tilt limits.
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

  const target = input.targetLandingEnuM ?? { eastM: 0, northM: 0 };
  const errEast = input.baselineLandingEnuM.eastM - target.eastM;
  const errNorth = input.baselineLandingEnuM.northM - target.northM;
  const baselineMissM = Math.hypot(errEast, errNorth);

  // Hard safety clamp: never recommend steeper than 15° from vertical (75° elevation).
  const minElev = Math.max(75, Math.min(90, input.minElevationDeg ?? 80));
  const maxTilt = Math.max(0, Math.min(90 - minElev, input.maxTiltFromVerticalDeg ?? 10));

  const advisories: string[] = [];
  const windSpd = Math.max(0, Number.isFinite(input.surfaceWindMps) ? input.surfaceWindMps : 0);
  const railExitCrosswindAoaDeg = (Math.atan2(windSpd, input.railExitSpeedMps) * 180) / Math.PI;

  if (input.railExitSpeedMps < 15.24) {
    advisories.push(
      `Rail-exit speed (${input.railExitSpeedMps.toFixed(1)} m/s) is below the 15.2 m/s (50 ft/s) HPR guideline; weathercocking uncertainty is high.`,
    );
  }
  if (railExitCrosswindAoaDeg > 12) {
    advisories.push(
      `High rail-exit crosswind incidence (${railExitCrosswindAoaDeg.toFixed(1)}°); verify stability margin and wind-cocking in 6-DOF before tilting rail.`,
    );
  }

  // First-order ballistic horizontal shift per degree of rail tilt:
  // A rocket climbing to apogee H at tilt angle θ shifts apogee horizontally by ~ k * H * tan(θ),
  // with k ≈ 0.85 accounting for gravity turn / drag curvature.
  const sensitivityMPerDeg = Math.max(1, 0.85 * input.apogeeAglM * (Math.PI / 180));

  // Desired pointing direction is directly opposite the baseline drift error vector.
  const rawAzimuth =
    baselineMissM > 1
      ? normalizeAzimuth((Math.atan2(-errEast, -errNorth) * 180) / Math.PI)
      : normalizeAzimuth(input.surfaceWindFromDeg);

  let recommendedAzimuthDeg = rawAzimuth;
  let desiredTiltDeg = Math.min(maxTilt, baselineMissM / sensitivityMPerDeg);

  // Respect prohibited azimuth sector (e.g., never point rail over spectator/flight line!).
  if (input.prohibitedAzimuthSector) {
    const { centerDeg, halfWidthDeg } = input.prohibitedAzimuthSector;
    const hw = Math.max(0, Math.min(180, halfWidthDeg));
    if (angularDiffDeg(recommendedAzimuthDeg, centerDeg) < hw) {
      const edgeA = normalizeAzimuth(centerDeg - hw);
      const edgeB = normalizeAzimuth(centerDeg + hw);
      recommendedAzimuthDeg =
        angularDiffDeg(rawAzimuth, edgeA) <= angularDiffDeg(rawAzimuth, edgeB) ? edgeA : edgeB;
      // Project correction onto allowed azimuth direction (clamp >= 0 so we never worsen drift).
      const cosProj = Math.cos((angularDiffDeg(rawAzimuth, recommendedAzimuthDeg) * Math.PI) / 180);
      desiredTiltDeg = Math.max(0, desiredTiltDeg * Math.max(0, cosProj));
      advisories.push(
        `Clamped rail azimuth to ${recommendedAzimuthDeg.toFixed(0)}° to stay outside prohibited safety sector (${normalizeAzimuth(centerDeg).toFixed(0)}° ± ${hw.toFixed(0)}°).`,
      );
    }
  }

  // Keep rail vertical when drift error is negligible (< 5% of apogee and < 50 m).
  if (baselineMissM < Math.min(50, input.apogeeAglM * 0.05)) {
    desiredTiltDeg = 0;
  }

  // Round to practical 0.5° launcher increments.
  const recommendedTiltFromVerticalDeg = Math.round(desiredTiltDeg * 2) / 2;
  const recommendedElevationDeg = 90 - recommendedTiltFromVerticalDeg;

  // Estimate residual miss after applying the recommended tilt vector.
  const azRad = (recommendedAzimuthDeg * Math.PI) / 180;
  const shiftM = recommendedTiltFromVerticalDeg * sensitivityMPerDeg;
  const postEast = errEast + Math.sin(azRad) * shiftM;
  const postNorth = errNorth + Math.cos(azRad) * shiftM;
  const estimatedPostAssistMissM = Math.hypot(postEast, postNorth);

  if (recommendedTiltFromVerticalDeg >= maxTilt - 1e-6 && baselineMissM / sensitivityMPerDeg > maxTilt) {
    advisories.push(
      `Tilt capped at ${maxTilt.toFixed(1)}° from vertical (${minElev.toFixed(0)}° min elevation); consider lower main deploy altitude or waiting for calmer winds.`,
    );
  }

  return {
    provenanceTier: 'engineering-model',
    recommendedElevationDeg,
    recommendedTiltFromVerticalDeg,
    recommendedAzimuthDeg: Math.round(recommendedAzimuthDeg),
    baselineMissM,
    estimatedPostAssistMissM,
    sensitivityMPerDeg,
    railExitCrosswindAoaDeg,
    advisories,
    disclaimer: RAIL_ASSIST_DISCLAIMER,
  };
}
