/**
 * Drag scale from a flight log: the effective Cd fitted to the logged coast,
 * divided by the model's own effective Cd fitted to its coast of the same
 * design with the same estimator (`deriveCoastPoints` + `calibrateCd`).
 *
 * Both sides use the same procedure; different sampling, smoothing windows,
 * trajectory support and sensor errors can bias the ratio. This effective
 * vertical-coast reconstruction assumes unpowered, approximately vertical, calm,
 * constant-mass flight without recovery in the filter support and ISA density.
 * It cannot identify mass and physical Cd separately or validate flight prediction.
 */
import type { TrajectorySample } from './altimetry';
import { calibrateCd } from './calibration';
import { coastWindowSummary, deriveCoastPoints, MIN_COAST_POINTS, type CoastDerivation, type CoastWindowSummary } from './coastWindow';
import { requireCalibrationEvents, type CalibrationEvidence, type CalibrationSideEvidence } from './calibrationEligibility';

/** Operational bounds for refusing a fit; crossing them does not identify the physical cause. */
export const DRAG_SCALE_MIN = 0.25;
export const DRAG_SCALE_MAX = 4;
/** Outside this range the scale is applied only with a visible warning. */
export const DRAG_SCALE_TYPICAL_MIN = 0.7;
export const DRAG_SCALE_TYPICAL_MAX = 1.4;

/** The model trajectory fields the model-side fit reads (a subset of the engine telemetry). */
export interface ModelTelemetryPoint {
  time: number;
  altitude: number;
  velocity: { z: number };
  /** Optional engine Mach number for transonic-regime abstention screening. */
  mach?: number;
}

/** Wave 4 — Pre-registered abstention thresholds for 1-flight coast drag calibration. */
export const CALIBRATION_TRANSONIC_MACH_LIMIT = 0.80;
export const CALIBRATION_BARO_SPIKE_STEP_M = 15.0;
export const CALIBRATION_MAX_BARO_SPIKE_FRACTION = 0.08;
export const CALIBRATION_MAX_NONPOSITIVE_DECEL_FRACTION = 0.40;
/**
 * Maximum tolerable discrepancy between observed pad ASL elevation (e.g. from
 * barometer/GPS) and the assumed model `launchElevationM` (m). Beyond 150 m,
 * ISA air density shifts by > ~1.5%, biasing the fitted scalar `Cd`.
 */
export const CALIBRATION_MAX_ELEVATION_MISMATCH_M = 150.0;
/**
 * Self-consistency guard: applying `fit.scale` back to the fit flight itself
 * must not worsen its apogee |error| by more than this many percentage points
 * whenever the calibrated fit-flight error exceeds the noise floor.
 */
export const CALIBRATION_MAX_FIT_APOGEE_WORSENING_PP = 1.0;
export const CALIBRATION_FIT_APOGEE_NOISE_FLOOR_PCT = 3.0;

export type CalibrationAbstentionCode =
  | 'transonic-regime'
  | 'baro-spike'
  | 'baro-lag-or-powered'
  | 'insufficient-points'
  | 'site-elevation-mismatch'
  | 'fit-apogee-inconsistency'
  | 'fit-apogee-check-failed';

export type CalibrationCheckStatus = 'passed' | 'failed' | 'unavailable';

export interface CalibrationAbstentionReason {
  code: CalibrationAbstentionCode;
  detail: string;
}

export interface CalibrationAbstentionContext {
  /** Observed launch-pad elevation above sea level (m ASL, e.g. from pad barometer or GPS). */
  observedLaunchElevationM?: number;
  /** Model apogee predicted WITH `dragCdScale = fit.scale` on the fit flight itself (m AGL). */
  calibratedModelApogeeM?: number;
  /** Error message when the calibrated-apogee self-check flight failed to execute or returned non-finite apogee. */
  calibratedApogeeCheckError?: string;
}

export interface CalibrationAbstentionResult {
  eligible: boolean;
  reasons: CalibrationAbstentionReason[];
  peakCoastMach: number;
  baroSpikeCount: number;
  baroSpikeFraction: number;
  nonPositiveDecelFraction: number;
  /** |observedLaunchElevationM - fit.launchElevationM| when observed elevation was supplied (m). */
  elevationMismatchM: number | null;
  /** Distinguishes verified pass vs failure vs unavailable pad ASL evidence. */
  elevationCheckStatus: CalibrationCheckStatus;
  /** |calErrPct| - |rawErrPct| on the fit flight itself when `calibratedModelApogeeM` was supplied (pp). */
  fitApogeeWorseningPp: number | null;
  /** Distinguishes verified self-check pass vs failure/error vs unavailable evidence. */
  fitApogeeCheckStatus: CalibrationCheckStatus;
}

/**
 * Screen a fitted 1-flight coast drag calibration against Wave 4 transonic,
 * barometric-spike, barometric-lag/powered-coast, launch-site density/elevation,
 * and fit-flight apogee self-consistency abstention criteria.
 *
 * Every abstained flight is reported explicitly with its structured reason so
 * benchmark abstention rates remain auditable.
 */
export function screenCalibrationAbstention(
  fit: DragFit,
  modelTelemetry: ReadonlyArray<ModelTelemetryPoint>,
  logSamples: ReadonlyArray<TrajectorySample>,
  context?: CalibrationAbstentionContext,
): CalibrationAbstentionResult {
  const reasons: CalibrationAbstentionReason[] = [];

  // 1. Peak coast Mach check (from model telemetry Mach in coast window, else ISA sound speed).
  const winStart = fit.modelWindow.windowStartS;
  const winEnd = fit.modelWindow.windowEndS;
  let peakCoastMach = 0;
  for (const pt of modelTelemetry) {
    if (pt.time < winStart || pt.time > winEnd) continue;
    const altAsl = Math.max(0, fit.launchElevationM + pt.altitude);
    const tempK = Math.max(216.65, 288.15 - 0.0065 * Math.min(altAsl, 11000));
    const speedOfSound = Math.sqrt(1.4 * 287.05287 * tempK);
    const m =
      pt.mach !== undefined && Number.isFinite(pt.mach)
        ? pt.mach
        : Math.abs(pt.velocity.z) / speedOfSound;
    if (m > peakCoastMach) peakCoastMach = m;
  }
  if (peakCoastMach === 0 && fit.modelWindow.maxSpeedMs > 0) {
    const tempK = Math.max(216.65, 288.15 - 0.0065 * Math.min(Math.max(0, fit.launchElevationM), 11000));
    peakCoastMach = fit.modelWindow.maxSpeedMs / Math.sqrt(1.4 * 287.05287 * tempK);
  }
  if (peakCoastMach >= CALIBRATION_TRANSONIC_MACH_LIMIT) {
    reasons.push({
      code: 'transonic-regime',
      detail: `Peak coast Mach ${peakCoastMach.toFixed(2)} >= ${CALIBRATION_TRANSONIC_MACH_LIMIT.toFixed(2)}; nonlinear transonic wave drag cannot be represented by a single scalar multiplier.`,
    });
  }

  // 2. Barometric spike detection inside the logged coast window.
  const coastLog = logSamples
    .filter((s) => Number.isFinite(s.timeS) && Number.isFinite(s.altitudeM))
    .filter((s) => s.timeS >= fit.logWindow.windowStartS && s.timeS <= fit.logWindow.windowEndS)
    .sort((a, b) => a.timeS - b.timeS);

  let baroSpikeCount = 0;
  for (let i = 1; i < coastLog.length - 1; i++) {
    const prev = coastLog[i - 1];
    const curr = coastLog[i];
    const next = coastLog[i + 1];
    const dt = next.timeS - prev.timeS;
    if (!(dt > 1e-6)) continue;
    const interp = prev.altitudeM + ((curr.timeS - prev.timeS) / dt) * (next.altitudeM - prev.altitudeM);
    const residualM = Math.abs(curr.altitudeM - interp);
    const stepRate =
      curr.timeS > prev.timeS ? Math.abs((curr.altitudeM - prev.altitudeM) / (curr.timeS - prev.timeS)) : 0;
    if (residualM > CALIBRATION_BARO_SPIKE_STEP_M || stepRate > 600) {
      baroSpikeCount++;
    }
  }
  const baroSpikeFraction = coastLog.length > 2 ? baroSpikeCount / (coastLog.length - 2) : 0;
  if (baroSpikeFraction > CALIBRATION_MAX_BARO_SPIKE_FRACTION) {
    reasons.push({
      code: 'baro-spike',
      detail: `Barometric spikes detected on ${baroSpikeCount}/${Math.max(1, coastLog.length - 2)} coast samples (${(baroSpikeFraction * 100).toFixed(1)}% > ${(CALIBRATION_MAX_BARO_SPIKE_FRACTION * 100).toFixed(0)}%).`,
    });
  }

  // 3. Barometric lag / residual thrust / non-positive coast deceleration fraction.
  const nonPositiveDecelFraction =
    fit.logWindow.used > 0 ? fit.logWindow.nonPositiveKept / fit.logWindow.used : 1;
  if (nonPositiveDecelFraction > CALIBRATION_MAX_NONPOSITIVE_DECEL_FRACTION) {
    reasons.push({
      code: 'baro-lag-or-powered',
      detail: `${fit.logWindow.nonPositiveKept}/${fit.logWindow.used} coast points (${(nonPositiveDecelFraction * 100).toFixed(1)}%) show non-positive drag deceleration (possible baro lag, Mach dip, or residual thrust).`,
    });
  }

  if (fit.logWindow.used < MIN_COAST_POINTS) {
    reasons.push({
      code: 'insufficient-points',
      detail: `Only ${fit.logWindow.used} coast points retained (minimum ${MIN_COAST_POINTS}).`,
    });
  }

  // 4. Launch-site elevation / air-density consistency guard.
  let elevationMismatchM: number | null = null;
  let elevationCheckStatus: CalibrationCheckStatus = 'unavailable';
  if (context?.observedLaunchElevationM !== undefined && Number.isFinite(context.observedLaunchElevationM)) {
    elevationMismatchM = Math.abs(context.observedLaunchElevationM - fit.launchElevationM);
    if (elevationMismatchM > CALIBRATION_MAX_ELEVATION_MISMATCH_M) {
      elevationCheckStatus = 'failed';
      reasons.push({
        code: 'site-elevation-mismatch',
        detail: `Observed pad elevation (${Math.round(context.observedLaunchElevationM)} m ASL) differs from assumed launch elevation (${Math.round(fit.launchElevationM)} m ASL) by ${Math.round(elevationMismatchM)} m (> ${CALIBRATION_MAX_ELEVATION_MISMATCH_M} m); ISA density mismatch biases inferred Cd.`,
      });
    } else {
      elevationCheckStatus = 'passed';
    }
  }

  // 5. Fit-flight apogee self-consistency check: applying the fitted scale to the
  //    very flight it was fitted on must not worsen its apogee error above noise.
  //    Never silently skip an execution error (even an empty error message):
  //    any defined error blocks eligibility.
  let fitApogeeWorseningPp: number | null = null;
  let fitApogeeCheckStatus: CalibrationCheckStatus = 'unavailable';
  if (context?.calibratedApogeeCheckError !== undefined) {
    fitApogeeCheckStatus = 'failed';
    const errDetail = context.calibratedApogeeCheckError.trim() || 'unknown engine or simulation error';
    reasons.push({
      code: 'fit-apogee-check-failed',
      detail: `Calibrated-apogee self-check failed to complete (${errDetail}); calibration cannot be applied without self-consistency verification.`,
    });
  } else if (context?.calibratedModelApogeeM !== undefined && Number.isFinite(context.calibratedModelApogeeM)) {
    let rawModelApogeeM = -Infinity;
    for (const pt of modelTelemetry) {
      if (Number.isFinite(pt.altitude) && pt.altitude > rawModelApogeeM) rawModelApogeeM = pt.altitude;
    }
    let logApogeeM = -Infinity;
    for (const s of logSamples) {
      if (Number.isFinite(s.altitudeM) && s.altitudeM > logApogeeM) logApogeeM = s.altitudeM;
    }
    if (rawModelApogeeM > 0 && logApogeeM > 10) {
      const rawErrPct = 100 * ((rawModelApogeeM - logApogeeM) / logApogeeM);
      const calErrPct = 100 * ((context.calibratedModelApogeeM - logApogeeM) / logApogeeM);
      const absRaw = Math.abs(rawErrPct);
      const absCal = Math.abs(calErrPct);
      fitApogeeWorseningPp = absCal - absRaw;
      if (absCal > CALIBRATION_FIT_APOGEE_NOISE_FLOOR_PCT && fitApogeeWorseningPp > CALIBRATION_MAX_FIT_APOGEE_WORSENING_PP) {
        fitApogeeCheckStatus = 'failed';
        reasons.push({
          code: 'fit-apogee-inconsistency',
          detail: `Applying fitted drag scale ${fit.scale.toFixed(2)} worsens the fit flight's own apogee error from ${rawErrPct >= 0 ? '+' : ''}${rawErrPct.toFixed(1)}% to ${calErrPct >= 0 ? '+' : ''}${calErrPct.toFixed(1)}% (+${fitApogeeWorseningPp.toFixed(1)} pp); coast deceleration and flight apogee are inconsistent (check launch elevation, mass, or impulse).`,
        });
      } else {
        fitApogeeCheckStatus = 'passed';
      }
    }
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    peakCoastMach,
    baroSpikeCount,
    baroSpikeFraction,
    nonPositiveDecelFraction,
    elevationMismatchM,
    elevationCheckStatus,
    fitApogeeWorseningPp,
    fitApogeeCheckStatus,
  };
}

export interface DragFitInputs {
  /** Logged flight, AGL altitude, with the vertical-velocity column when the log has one. */
  log: ReadonlyArray<TrajectorySample>;
  /**
   * Mass after burnout, kg: committed design dry mass + motor casing. The SAME
   * mass is used on both sides, so it cancels for fixed input trajectories.
   * Modeled mass still affects the simulated trajectory and thus the scale.
   * The engine's rounded telemetry mass is not used.
   */
  coastMassKg: number;
  /** Reference area from the vehicle reference diameter, m^2. */
  refAreaM2: number;
  /** Launch-site elevation, m ASL. */
  launchElevationM: number;
  /** The model's flight of the same design with no drag scale applied. */
  modelTelemetry: ReadonlyArray<ModelTelemetryPoint>;
}

export interface DragFit {
  fittedCd: number;
  rmseN: number;
  modelCd: number;
  modelRmseN: number;
  /** fittedCd / modelCd: the factor on the airframe drag coefficient. */
  scale: number;
  logWindow: CoastDerivation;
  modelWindow: CoastDerivation;
  coastMassKg: number;
  refAreaM2: number;
  launchElevationM: number;
  /** Set when the scale is legal but unusual; shown beside the result. */
  warning: string | null;
  /** Absent means the original heuristic selection; never silently upgraded. */
  selection?: DragFitEventSelection;
}

export interface EventExclusions {
  burnoutOnly: number;
  recoveryOnly: number;
  both: number;
  /** Sum(x²) retained / original, x = rho*v²*A/2. */
  retainedLeverageFraction: number;
  /** Noncryptographic identity of all original centre/support triples. */
  originalSupportIdentity: string;
}

export interface DragFitEventSelection {
  policy: 'reviewed-events-v1';
  events: CalibrationEvidence;
  originalLogWindow: CoastWindowSummary;
  originalModelWindow: CoastWindowSummary;
  logExclusions: EventExclusions;
  modelExclusions: EventExclusions;
}

/** Existing FNV-1a32 identity convention; not a source checksum or proof. */
function supportIdentity(window: CoastDerivation): string {
  const input = JSON.stringify(window.pointSupport);
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/** Select whole pre-existing point fits; raw input, filters and proxies are frozen. */
function selectEventPoints(original: CoastDerivation, evidence: CalibrationSideEvidence, name: string): { window: CoastDerivation; exclusions: EventExclusions } {
  if (original.pointSupport.length !== original.points.length) throw new Error(`event refit: ${name} has inconsistent original point support`);
  const burnout = evidence.burnout!;
  const recovery = evidence.recovery!;
  const points: CoastDerivation['points'] = [];
  const pointSupport: CoastDerivation['pointSupport'] = [];
  let burnoutOnly = 0;
  let recoveryOnly = 0;
  let both = 0;
  let originalXX = 0;
  let retainedXX = 0;
  for (let i = 0; i < original.points.length; i++) {
    const support = original.pointSupport[i];
    const point = original.points[i];
    if (![support.timeS, support.supportStartS, support.supportEndS].every(Number.isFinite)
      || support.supportStartS > support.timeS || support.timeS > support.supportEndS
      || support.supportStartS < original.sampleStartS || support.supportEndS > original.sampleEndS) {
      throw new Error(`event refit: ${name} has invalid original raw point support`);
    }
    const beforeBurnout = support.supportStartS < burnout.latestS;
    const afterRecovery = recovery.kind === 'first-event'
      ? support.supportEndS >= recovery.event.earliestS : support.supportEndS > recovery.throughS;
    const x = point.density * point.velocityMs ** 2 * point.refAreaM2 / 2;
    originalXX += x * x;
    if (beforeBurnout || afterRecovery) {
      if (beforeBurnout && afterRecovery) both++;
      else if (beforeBurnout) burnoutOnly++;
      else recoveryOnly++;
      continue;
    }
    points.push(point);
    pointSupport.push(support);
    retainedXX += x * x;
  }
  if (points.length < MIN_COAST_POINTS) throw new Error(`event refit: ${name} has only ${points.length} qualified coast points; at least ${MIN_COAST_POINTS} are needed. Original preview retained.`);
  if (!(originalXX > 0) || !Number.isFinite(originalXX) || !Number.isFinite(retainedXX)) throw new Error(`event refit: ${name} has invalid regression leverage`);
  const window: CoastDerivation = {
    ...original,
    points, pointSupport,
    used: points.length,
    windowStartS: pointSupport[0].timeS,
    windowEndS: pointSupport[pointSupport.length - 1].timeS,
    supportStartS: Math.min(...pointSupport.map((s) => s.supportStartS)),
    supportEndS: Math.max(...pointSupport.map((s) => s.supportEndS)),
    minSpeedMs: Math.min(...points.map((p) => p.velocityMs)),
    maxSpeedMs: Math.max(...points.map((p) => p.velocityMs)),
    nonPositiveKept: points.filter((p) => !(p.accelMs2 > 0)).length,
    excluded: { lowSpeed: original.excluded.lowSpeed, event: burnoutOnly + recoveryOnly + both },
  };
  // Do not combine different mass regimes by deleting only separation neighborhoods.
  if (evidence.massChanges?.some((e) => e.earliestS <= window.supportEndS && e.latestS >= window.supportStartS)) {
    throw new Error(`event refit: ${name} has a known mass change across the retained support; constant-mass refit unsupported`);
  }
  return { window, exclusions: { burnoutOnly, recoveryOnly, both, retainedLeverageFraction: retainedXX / originalXX, originalSupportIdentity: supportIdentity(original) } };
}

/** Explicit conditional refit: no search over events, residuals, apogee or widths. */
export function refitDragScaleWithinEvents(original: DragFit, evidence: CalibrationEvidence): DragFit {
  if (original.selection !== undefined) throw new Error('event refit: start from the original heuristic preview, not a previous refit');
  const events = requireCalibrationEvents(evidence);
  const log = selectEventPoints(original.logWindow, events.log, 'log');
  const model = selectEventPoints(original.modelWindow, events.model, 'model');
  const logFit = calibrateCd(log.window.points, { allowNegativeAccel: true });
  const modelFit = calibrateCd(model.window.points, { allowNegativeAccel: true });
  const scale = logFit.cdCalibrated / modelFit.cdCalibrated;
  if (![logFit.cdCalibrated, modelFit.cdCalibrated, logFit.rmse, modelFit.rmse, scale].every(Number.isFinite)
    || !(logFit.cdCalibrated > 0) || !(modelFit.cdCalibrated > 0)) {
    throw new Error('event refit: signed OLS has a nonpositive or nonfinite effective Cd, residual or ratio; no usable scale');
  }
  if (scale < DRAG_SCALE_MIN || scale > DRAG_SCALE_MAX) throw new Error(`event refit: scale ${scale} is outside ${DRAG_SCALE_MIN}-${DRAG_SCALE_MAX}`);
  return {
    ...original,
    fittedCd: logFit.cdCalibrated, modelCd: modelFit.cdCalibrated,
    rmseN: logFit.rmse, modelRmseN: modelFit.rmse, scale,
    logWindow: log.window, modelWindow: model.window,
    warning: scale < DRAG_SCALE_TYPICAL_MIN || scale > DRAG_SCALE_TYPICAL_MAX
      ? `A scale of ${scale.toFixed(2)} is unusual (typical ${DRAG_SCALE_TYPICAL_MIN}-${DRAG_SCALE_TYPICAL_MAX}). Mass, geometry and sensor errors remain confounded.` : null,
    selection: { policy: 'reviewed-events-v1', events, originalLogWindow: coastWindowSummary(original.logWindow), originalModelWindow: coastWindowSummary(original.modelWindow), logExclusions: log.exclusions, modelExclusions: model.exclusions },
  };
}

export function fitDragScale(inputs: DragFitInputs): DragFit {
  if (!(inputs.coastMassKg > 0) || !Number.isFinite(inputs.coastMassKg)) {
    throw new Error('drag fit: the coast mass must be a positive number');
  }
  const logWindow = deriveCoastPoints(inputs.log, {
    massKg: inputs.coastMassKg,
    refAreaM2: inputs.refAreaM2,
    launchElevationM: inputs.launchElevationM,
  });
  const logFit = calibrateCd(logWindow.points, { allowNegativeAccel: true });

  const model = [...inputs.modelTelemetry].sort((a, b) => a.time - b.time);
  if (model.length === 0) throw new Error('drag fit: the model flight produced no telemetry');
  let modelWindow: CoastDerivation;
  try {
    modelWindow = deriveCoastPoints(
      model.map((p) => ({ timeS: p.time, altitudeM: p.altitude, velocityMs: p.velocity.z })),
      {
        massKg: inputs.coastMassKg,
        refAreaM2: inputs.refAreaM2,
        launchElevationM: inputs.launchElevationM,
      },
    );
  } catch (err) {
    throw new Error(`drag fit: the model's own coast could not be measured (${err instanceof Error ? err.message : String(err)})`);
  }
  const modelFit = calibrateCd(modelWindow.points, { allowNegativeAccel: true });
  if (!(modelFit.cdCalibrated > 0)) {
    throw new Error('drag fit: the model coast Cd is not positive');
  }

  const scale = logFit.cdCalibrated / modelFit.cdCalibrated;
  if (!Number.isFinite(scale) || scale < DRAG_SCALE_MIN || scale > DRAG_SCALE_MAX) {
    throw new Error(
      `drag fit: the scale ${Number.isFinite(scale) ? scale.toFixed(2) : String(scale)} is outside ` +
        `${DRAG_SCALE_MIN}-${DRAG_SCALE_MAX}. Check the mass, diameter, motor, launch elevation and log units before trusting a drag scale.`,
    );
  }
  return {
    fittedCd: logFit.cdCalibrated,
    rmseN: logFit.rmse,
    modelCd: modelFit.cdCalibrated,
    modelRmseN: modelFit.rmse,
    scale,
    logWindow,
    modelWindow,
    coastMassKg: inputs.coastMassKg,
    refAreaM2: inputs.refAreaM2,
    launchElevationM: inputs.launchElevationM,
    warning:
      scale < DRAG_SCALE_TYPICAL_MIN || scale > DRAG_SCALE_TYPICAL_MAX
        ? `A scale of ${scale.toFixed(2)} is unusual (typical ${DRAG_SCALE_TYPICAL_MIN}-${DRAG_SCALE_TYPICAL_MAX}). Part of it may be a mass or geometry error in the design, which the scale absorbs.`
        : null,
  };
}
