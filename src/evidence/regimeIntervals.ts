/**
 * Wave 4 — Per-Regime & Per-Flight-Class Apogee Prediction Intervals with Finite-Sample Guards.
 *
 * Groups audited flight errors by Mach regime (`subsonic` M < 0.80,
 * `transonic` 0.80 <= M < 1.20, `supersonic` M >= 1.20) and optional flight class,
 * reporting sample size `n`, signed bias, MAE, finite-sample split-conformal
 * 80% / 90% half-widths (`ceil((n+1)*(1-alpha))-th` order statistic), explicit
 * `insufficient-sample` disclosure whenever `ceil((n+1)*(1-alpha)) > n`, and
 * independent held-out coverage evaluation (`evaluateHeldOutIntervalCoverage`).
 */

export type MachRegimeId = 'subsonic' | 'transonic' | 'supersonic';
export type FlightClassId = 'lpr-mpr' | 'hpr' | 'collegiate-highmach';

export interface FlightErrorObservation {
  id: string;
  airframe: string;
  peakMach: number;
  /** Signed relative apogee prediction error in percent: `100 * (pred / meas - 1)`. */
  signedErrorPct: number;
  flightClass?: FlightClassId;
}

export interface RegimePredictionInterval {
  bucket: string;
  sampleCount: number;
  uniqueAirframes: number;
  meanSignedBiasPct: number | null;
  maePct: number | null;
  rmsePct: number | null;
  /** Finite-sample split-conformal 80% symmetric half-width (pp), or null when `ceil((n+1)*0.8) > n`. */
  halfWidth80Pct: number | null;
  /** Finite-sample split-conformal 90% symmetric half-width (pp), or null when `ceil((n+1)*0.9) > n`. */
  halfWidth90Pct: number | null;
  /** In-sample capture of the 80% interval (null when interval undefined). */
  inSampleCoverage80: number | null;
  /** In-sample capture of the 90% interval (null when interval undefined). */
  inSampleCoverage90: number | null;
  status: 'finite-interval' | 'insufficient-sample';
  note: string;
}

export interface HeldOutCoverageReport {
  bucket: string;
  heldOutCount: number;
  sharedAirframesWithCalibration: number;
  captured80: number | null;
  coverage80: number | null;
  captured90: number | null;
  coverage90: number | null;
}

export function classifyMachRegime(peakMach: number): MachRegimeId {
  if (!Number.isFinite(peakMach) || peakMach < 0) {
    throw new RangeError(`peakMach must be finite >= 0 (got ${peakMach}).`);
  }
  if (peakMach < 0.8) return 'subsonic';
  if (peakMach < 1.2) return 'transonic';
  return 'supersonic';
}

/**
 * Exact finite-sample split-conformal quantile: `ceil((n + 1) * targetCoverage)`-th
 * order statistic of `|signedErrorPct|`. Returns `null` when order index `> n`.
 */
export function finiteSampleConformalHalfWidth(
  absErrorsSorted: readonly number[],
  targetCoverage: number,
): number | null {
  if (!Number.isFinite(targetCoverage) || targetCoverage <= 0 || targetCoverage >= 1) {
    throw new RangeError(`targetCoverage must be finite in (0, 1) (got ${targetCoverage}).`);
  }
  const n = absErrorsSorted.length;
  if (n === 0) return null;
  const k = Math.ceil((n + 1) * targetCoverage);
  if (k < 1 || k > n) return null;
  return absErrorsSorted[k - 1];
}

function summarizeBucket(bucket: string, list: readonly FlightErrorObservation[]): RegimePredictionInterval {
  const n = list.length;
  if (n === 0) {
    return {
      bucket,
      sampleCount: 0,
      uniqueAirframes: 0,
      meanSignedBiasPct: null,
      maePct: null,
      rmsePct: null,
      halfWidth80Pct: null,
      halfWidth90Pct: null,
      inSampleCoverage80: null,
      inSampleCoverage90: null,
      status: 'insufficient-sample',
      note: 'No audited flights in this bucket.',
    };
  }
  const uniqueAirframes = new Set(list.map((o) => o.airframe)).size;
  const meanSignedBiasPct = list.reduce((s, o) => s + o.signedErrorPct, 0) / n;
  const absSorted = list.map((o) => Math.abs(o.signedErrorPct)).sort((a, b) => a - b);
  const maePct = absSorted.reduce((s, v) => s + v, 0) / n;
  const rmsePct = Math.sqrt(list.reduce((s, o) => s + o.signedErrorPct * o.signedErrorPct, 0) / n);

  const halfWidth80Pct = finiteSampleConformalHalfWidth(absSorted, 0.8);
  const halfWidth90Pct = finiteSampleConformalHalfWidth(absSorted, 0.9);
  const inSampleCoverage80 =
    halfWidth80Pct !== null
      ? absSorted.filter((v) => v <= halfWidth80Pct + 1e-12).length / n
      : null;
  const inSampleCoverage90 =
    halfWidth90Pct !== null
      ? absSorted.filter((v) => v <= halfWidth90Pct + 1e-12).length / n
      : null;

  const status = halfWidth90Pct !== null ? 'finite-interval' : 'insufficient-sample';
  const note =
    halfWidth90Pct !== null
      ? `Finite 80% (±${halfWidth80Pct!.toFixed(1)} pp) and 90% (±${halfWidth90Pct.toFixed(1)} pp) order statistics across n=${n} flights (${uniqueAirframes} airframes).`
      : halfWidth80Pct !== null
        ? `Finite 80% (±${halfWidth80Pct.toFixed(1)} pp) only; n=${n} < 9 cannot support a finite 90% split-conformal quantile.`
        : `n=${n} < 4 cannot support finite 80% or 90% split-conformal quantiles.`;

  return {
    bucket,
    sampleCount: n,
    uniqueAirframes,
    meanSignedBiasPct,
    maePct,
    rmsePct,
    halfWidth80Pct,
    halfWidth90Pct,
    inSampleCoverage80,
    inSampleCoverage90,
    status,
    note,
  };
}

/** Fit honest per-Mach-regime apogee prediction intervals across calibration observations. */
export function fitPerRegimeIntervals(
  observations: readonly FlightErrorObservation[],
): Record<MachRegimeId, RegimePredictionInterval> {
  const buckets: Record<MachRegimeId, FlightErrorObservation[]> = {
    subsonic: [],
    transonic: [],
    supersonic: [],
  };
  for (const obs of observations) {
    if (!Number.isFinite(obs.signedErrorPct)) {
      throw new RangeError(`Observation "${obs.id}" has non-finite signedErrorPct.`);
    }
    buckets[classifyMachRegime(obs.peakMach)].push(obs);
  }
  return {
    subsonic: summarizeBucket('subsonic', buckets.subsonic),
    transonic: summarizeBucket('transonic', buckets.transonic),
    supersonic: summarizeBucket('supersonic', buckets.supersonic),
  };
}

/** Fit per-flight-class apogee prediction intervals across observations carrying `flightClass`. */
export function fitPerFlightClassIntervals(
  observations: readonly FlightErrorObservation[],
): Record<FlightClassId, RegimePredictionInterval> {
  const buckets: Record<FlightClassId, FlightErrorObservation[]> = {
    'lpr-mpr': [],
    hpr: [],
    'collegiate-highmach': [],
  };
  for (const obs of observations) {
    if (!Number.isFinite(obs.signedErrorPct)) {
      throw new RangeError(`Observation "${obs.id}" has non-finite signedErrorPct.`);
    }
    if (obs.flightClass) {
      buckets[obs.flightClass].push(obs);
    }
  }
  return {
    'lpr-mpr': summarizeBucket('lpr-mpr', buckets['lpr-mpr']),
    hpr: summarizeBucket('hpr', buckets.hpr),
    'collegiate-highmach': summarizeBucket('collegiate-highmach', buckets['collegiate-highmach']),
  };
}

/** Evaluate an already-fitted interval on an independent held-out partition, reporting airframe overlap. */
export function evaluateHeldOutIntervalCoverage(
  interval: RegimePredictionInterval,
  calibrationAirframes: ReadonlySet<string>,
  heldOut: readonly FlightErrorObservation[],
): HeldOutCoverageReport {
  const n = heldOut.length;
  const sharedAirframesWithCalibration = new Set(
    heldOut.map((o) => o.airframe).filter((af) => calibrationAirframes.has(af)),
  ).size;
  if (n === 0) {
    return {
      bucket: interval.bucket,
      heldOutCount: 0,
      sharedAirframesWithCalibration: 0,
      captured80: null,
      coverage80: null,
      captured90: null,
      coverage90: null,
    };
  }
  const captured80 =
    interval.halfWidth80Pct !== null
      ? heldOut.filter((o) => Math.abs(o.signedErrorPct) <= interval.halfWidth80Pct! + 1e-12).length
      : null;
  const captured90 =
    interval.halfWidth90Pct !== null
      ? heldOut.filter((o) => Math.abs(o.signedErrorPct) <= interval.halfWidth90Pct! + 1e-12).length
      : null;
  return {
    bucket: interval.bucket,
    heldOutCount: n,
    sharedAirframesWithCalibration,
    captured80,
    coverage80: captured80 !== null ? captured80 / n : null,
    captured90,
    coverage90: captured90 !== null ? captured90 / n : null,
  };
}
