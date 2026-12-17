/**
 * Wave 4 — Per-Regime Apogee Prediction Intervals with Finite-Sample Guards.
 *
 * Groups audited flight errors by Mach regime (`subsonic` M < 0.80,
 * `transonic` 0.80 <= M < 1.20, `supersonic` M >= 1.20) and flight class,
 * reporting sample size `n`, signed bias, MAE, finite-sample split-conformal
 * 80% / 90% half-widths (`ceil((n+1)*(1-alpha))-th` order statistic), and
 * explicit `insufficient-sample` disclosure whenever `ceil((n+1)*(1-alpha)) > n`
 * so small regimes never fabricate tight intervals.
 */

export type MachRegimeId = 'subsonic' | 'transonic' | 'supersonic';

export interface FlightErrorObservation {
  id: string;
  airframe: string;
  peakMach: number;
  /** Signed relative apogee prediction error in percent: `100 * (pred / meas - 1)`. */
  signedErrorPct: number;
  flightClass?: 'lpr-mpr' | 'hpr' | 'collegiate-highmach';
}

export interface RegimePredictionInterval {
  regime: MachRegimeId;
  sampleCount: number;
  uniqueAirframes: number;
  meanSignedBiasPct: number;
  maePct: number;
  rmsePct: number;
  /** Finite-sample split-conformal 80% symmetric half-width (pp), or null when `ceil((n+1)*0.8) > n`. */
  halfWidth80Pct: number | null;
  /** Finite-sample split-conformal 90% symmetric half-width (pp), or null when `ceil((n+1)*0.9) > n`. */
  halfWidth90Pct: number | null;
  /** Exact in-sample empirical capture of the 80% interval (null when interval undefined). */
  empiricalCoverage80: number | null;
  /** Exact in-sample empirical capture of the 90% interval (null when interval undefined). */
  empiricalCoverage90: number | null;
  status: 'finite-interval' | 'insufficient-sample';
  note: string;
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
 * Exact finite-sample split-conformal quantile: `ceil((n + 1) * (1 - alpha))`-th
 * order statistic of `|signedErrorPct|`. Returns `null` when order index `> n`
 * (infinite cutoff — never fakes a finite 90% bound for `n < 9`!).
 */
export function finiteSampleConformalHalfWidth(absErrorsSorted: readonly number[], targetCoverage: number): number | null {
  const n = absErrorsSorted.length;
  if (n === 0) return null;
  const k = Math.ceil((n + 1) * targetCoverage);
  if (k > n) return null;
  return absErrorsSorted[k - 1];
}

/** Fit honest per-regime apogee prediction intervals across audited observations. */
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

  const buildRegime = (regime: MachRegimeId): RegimePredictionInterval => {
    const list = buckets[regime];
    const n = list.length;
    if (n === 0) {
      return {
        regime,
        sampleCount: 0,
        uniqueAirframes: 0,
        meanSignedBiasPct: 0,
        maePct: 0,
        rmsePct: 0,
        halfWidth80Pct: null,
        halfWidth90Pct: null,
        empiricalCoverage80: null,
        empiricalCoverage90: null,
        status: 'insufficient-sample',
        note: 'No audited flights in this Mach regime.',
      };
    }
    const uniqueAirframes = new Set(list.map((o) => o.airframe)).size;
    const meanSignedBiasPct = list.reduce((s, o) => s + o.signedErrorPct, 0) / n;
    const absSorted = list.map((o) => Math.abs(o.signedErrorPct)).sort((a, b) => a - b);
    const maePct = absSorted.reduce((s, v) => s + v, 0) / n;
    const rmsePct = Math.sqrt(list.reduce((s, o) => s + o.signedErrorPct * o.signedErrorPct, 0) / n);

    const halfWidth80Pct = finiteSampleConformalHalfWidth(absSorted, 0.8);
    const halfWidth90Pct = finiteSampleConformalHalfWidth(absSorted, 0.9);
    const empiricalCoverage80 =
      halfWidth80Pct !== null
        ? absSorted.filter((v) => v <= halfWidth80Pct + 1e-12).length / n
        : null;
    const empiricalCoverage90 =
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
      regime,
      sampleCount: n,
      uniqueAirframes,
      meanSignedBiasPct,
      maePct,
      rmsePct,
      halfWidth80Pct,
      halfWidth90Pct,
      empiricalCoverage80,
      empiricalCoverage90,
      status,
      note,
    };
  };

  return {
    subsonic: buildRegime('subsonic'),
    transonic: buildRegime('transonic'),
    supersonic: buildRegime('supersonic'),
  };
}
