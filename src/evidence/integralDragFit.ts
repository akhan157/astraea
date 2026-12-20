/**
 * Integral Coast Drag Estimators (Gate 2 Research Track).
 *
 * Eliminates the noise-amplifying second numerical derivative (`d²h/dt²`) of
 * `deriveCoastPoints` + `calibrateCd` by integrating the vertical coast equation
 * of motion directly over the coast window `[t_1, t_2]`:
 *
 * 1. **Work-Energy Integral (`energy-integral`):**
 *    ΔE = 0.5 * (v_1² - v_2²) + g * (h_1 - h_2)
 *       = Cd * (A_ref / (2 * m)) * ∫ ρ(h(t)) * |v(t)|³ dt
 *
 * 2. **Impulse-Momentum / Velocity Integral (`velocity-integral`):**
 *    Δv_drag = (v_1 - v_2) - g * (t_2 - t_1)
 *            = Cd * (A_ref / (2 * m)) * ∫ ρ(h(t)) * v(t) * |v(t)| dt
 *
 * Both integrals average out zero-mean barometric noise instead of magnifying
 * it by 1/dt². Applying the identical integral estimator to the logged coast
 * and the model coast yields `scale = Cd_log / Cd_model`, canceling first-order
 * finite-window bias.
 */

import type { TrajectorySample } from './altimetry';
import { getAtmosphereAt } from '../sim/flightSimulator';
import { MIN_VELOCITY_MS } from './calibration';
import {
  MIN_COAST_POINTS,
  STANDARD_GRAVITY_MS2,
  WINDOW_HALF_WIDTH_ALTITUDE_S,
  WINDOW_HALF_WIDTH_VELOCITY_S,
  type CoastOptions,
} from './coastWindow';

export type IntegralEstimatorKind = 'energy-integral' | 'velocity-integral';

export interface IntegralCoastOptions extends CoastOptions {
  /**
   * Optional known motor burn time (s). When provided, the coast window opens
   * no earlier than `t_liftoff + burnTimeS + halfW`, preventing spike-plus-
   * sustainer motors (e.g. Estes C6) from opening the coast window during
   * powered flight.
   */
  burnTimeS?: number;
}

export interface IntegralCoastFit {
  kind: IntegralEstimatorKind;
  cdFitted: number;
  windowStartS: number;
  windowEndS: number;
  durationS: number;
  samplesUsed: number;
  maxSpeedMs: number;
  minSpeedMs: number;
  /** Numerator: ΔE (J/kg) for energy-integral, or Δv_drag (m/s) for velocity-integral. */
  numerator: number;
  /** Denominator: (A/(2m)) ∫ ρ |v|³ dt or (A/(2m)) ∫ ρ v|v| dt. */
  denominator: number;
}

interface SmoothedPoint {
  t: number;
  h: number;
  v: number;
}

/** Local linear least-squares fit at `centerS` over `times[lo..hi]`. */
function localLinear(
  times: readonly number[],
  values: readonly number[],
  lo: number,
  hi: number,
  centerS: number,
): { value: number; slope: number } | null {
  const n = hi - lo + 1;
  if (n < 2) return null;
  let sx = 0;
  let sxx = 0;
  let sy = 0;
  let sxy = 0;
  for (let i = lo; i <= hi; i++) {
    const x = times[i] - centerS;
    const y = values[i];
    sx += x;
    sxx += x * x;
    sy += y;
    sxy += x * y;
  }
  const det = n * sxx - sx * sx;
  if (!(Math.abs(det) > 1e-12)) return null;
  return {
    value: (sxx * sy - sx * sxy) / det,
    slope: (n * sxy - sx * sy) / det,
  };
}

/** Extract smoothed `(t, h, v)` coast samples using at most a first derivative (no `d²h/dt²`). */
function extractSmoothedCoast(
  samples: readonly TrajectorySample[],
  options: IntegralCoastOptions,
): SmoothedPoint[] {
  if (!(options.massKg > 0) || !Number.isFinite(options.massKg)) {
    throw new RangeError('integralCoastFit: massKg must be positive finite');
  }
  if (!(options.refAreaM2 > 0) || !Number.isFinite(options.refAreaM2)) {
    throw new RangeError('integralCoastFit: refAreaM2 must be positive finite');
  }
  if (!Number.isFinite(options.launchElevationM)) {
    throw new RangeError('integralCoastFit: launchElevationM must be finite');
  }
  if (
    options.burnTimeS !== undefined &&
    (!Number.isFinite(options.burnTimeS) || options.burnTimeS < 0)
  ) {
    throw new RangeError('integralCoastFit: burnTimeS must be nonnegative finite when provided');
  }

  const rawValid = samples
    .filter((s) => Number.isFinite(s.timeS) && Number.isFinite(s.altitudeM))
    .slice()
    .sort((a, b) => a.timeS - b.timeS);
  if (rawValid.length < MIN_COAST_POINTS) {
    throw new Error(`integralCoastFit: need at least ${MIN_COAST_POINTS} valid samples (got ${rawValid.length})`);
  }

  // Pass 1: physical vertical-rate glitch filter (rejects multi-sample barometric
  // ejection spikes such as 24,000 m pressure glitches where |dh/dt| > 600 m/s
  // relative to the last accepted physical sample).
  const valid: TrajectorySample[] = [rawValid[0]];
  for (let i = 1; i < rawValid.length; i++) {
    const prev = valid[valid.length - 1];
    const cur = rawValid[i];
    const dt = cur.timeS - prev.timeS;
    if (dt > 1e-6) {
      const rate = Math.abs((cur.altitudeM - prev.altitudeM) / dt);
      if (rate > 600 && Math.abs(cur.altitudeM - prev.altitudeM) > 15) {
        continue;
      }
    }
    valid.push(cur);
  }
  if (valid.length < MIN_COAST_POINTS) {
    throw new Error(`integralCoastFit: too few non-glitch samples (${valid.length})`);
  }

  const times = valid.map((s) => s.timeS);
  const rawAlts = valid.map((s) => s.altitudeM);
  // Pass 2: 5-point rolling median despike for isolated smaller baro glitches.
  const alts = rawAlts.map((val, i) => {
    const win: number[] = [];
    for (let j = Math.max(0, i - 2); j <= Math.min(rawAlts.length - 1, i + 2); j++) {
      win.push(rawAlts[j]);
    }
    win.sort((a, b) => a - b);
    const med = win[Math.floor(win.length / 2)];
    return Math.abs(val - med) > 15.0 ? med : val;
  });
  const hasVelocityCol = valid.every((s) => typeof s.velocityMs === 'number' && Number.isFinite(s.velocityMs));
  const vels = hasVelocityCol ? valid.map((s) => s.velocityMs!) : null;

  // Locate first apogee altitude index
  let apogeeIdx = 0;
  for (let i = 1; i < alts.length; i++) {
    if (alts[i] > alts[apogeeIdx]) apogeeIdx = i;
  }
  const apogeeS = times[apogeeIdx];
  const halfW = hasVelocityCol ? WINDOW_HALF_WIDTH_VELOCITY_S : WINDOW_HALF_WIDTH_ALTITUDE_S;

  const smoothed: SmoothedPoint[] = [];
  for (let i = 0; i <= apogeeIdx; i++) {
    const tc = times[i];
    let lo = i;
    let hi = i;
    while (lo > 0 && tc - times[lo - 1] <= halfW) lo--;
    while (hi < apogeeIdx && times[hi + 1] - tc <= halfW) hi++;
    // Ensure at least 5 samples when available
    while (hi - lo + 1 < 5 && (lo > 0 || hi < apogeeIdx)) {
      if (lo > 0 && (hi === apogeeIdx || tc - times[lo - 1] <= times[hi + 1] - tc)) lo--;
      else if (hi < apogeeIdx) hi++;
    }
    const hFit = localLinear(times, alts, lo, hi, tc);
    if (!hFit) continue;
    let v = hFit.slope;
    if (vels) {
      const vFit = localLinear(times, vels, lo, hi, tc);
      if (vFit) v = vFit.value;
    }
    if (Number.isFinite(hFit.value) && Number.isFinite(v)) {
      smoothed.push({ t: tc, h: hFit.value, v });
    }
  }
  if (smoothed.length < MIN_COAST_POINTS) {
    throw new Error(`integralCoastFit: too few smoothed ascent samples (${smoothed.length})`);
  }

  // Locate smoothed peak velocity (burnout proxy), and when `burnTimeS` is known,
  // also bound burnout below by `t_liftoff + burnTimeS` so spike-plus-sustainer
  // motors cannot open the coast window during powered flight.
  let peakVIdx = 0;
  for (let i = 1; i < smoothed.length; i++) {
    if (smoothed[i].v > smoothed[peakVIdx].v) peakVIdx = i;
  }
  let burnoutAnchorS = smoothed[peakVIdx].t;
  if (options.burnTimeS !== undefined && options.burnTimeS > 0) {
    const padH = smoothed[0].h;
    let climbIdx = -1;
    for (let i = 0; i < smoothed.length; i++) {
      if (smoothed[i].h - padH > 2.0 && smoothed[i].v > 2.0) {
        climbIdx = i;
        break;
      }
    }
    if (climbIdx >= 0) {
      let liftoffIdx = climbIdx;
      while (liftoffIdx > 0 && smoothed[liftoffIdx].h - padH > 0.5) {
        liftoffIdx--;
      }
      burnoutAnchorS = Math.max(burnoutAnchorS, smoothed[liftoffIdx].t + options.burnTimeS);
    }
  }
  const coastStartS = burnoutAnchorS + halfW;
  const coastEndS = apogeeS - halfW;
  const coast = smoothed.filter(
    (p) => p.t >= coastStartS && p.t <= coastEndS && p.v >= MIN_VELOCITY_MS,
  );
  if (coast.length < MIN_COAST_POINTS) {
    throw new Error(
      `integralCoastFit: need at least ${MIN_COAST_POINTS} coast samples above ${MIN_VELOCITY_MS} m/s (got ${coast.length})`,
    );
  }
  return coast;
}

/**
 * Fit effective vertical-coast Cd via cumulative integral OLS regression
 * (`energy-integral` or `velocity-integral`), eliminating both the second
 * derivative (`d²h/dt²`) and single-endpoint noise:
 *
 *   Y_i = b + Cd * X_i   (over all coast samples i = 0..N-1)
 *
 * where X_i is the cumulative trapezoidal drag integral from t_0 to t_i and
 * Y_i is the cumulative specific mechanical energy loss (or drag impulse).
 * Fitting the intercept `b` absorbs initial-endpoint `(h_0, v_0)` noise cleanly.
 */
export function fitCoastCdIntegral(
  samples: readonly TrajectorySample[],
  options: IntegralCoastOptions,
  kind: IntegralEstimatorKind = 'energy-integral',
): IntegralCoastFit {
  const coast = extractSmoothedCoast(samples, options);
  const first = coast[0];
  const last = coast[coast.length - 1];
  const durationS = last.t - first.t;
  if (!(durationS > 0.1)) {
    throw new Error(`integralCoastFit: coast duration too short (${durationS.toFixed(3)} s)`);
  }

  const coeff = options.refAreaM2 / (2 * options.massKg);
  const xs: number[] = new Array(coast.length);
  const ys: number[] = new Array(coast.length);
  let integral = 0;
  let maxSpeedMs = -Infinity;
  let minSpeedMs = Infinity;

  const e0 = 0.5 * first.v * first.v + STANDARD_GRAVITY_MS2 * first.h;

  for (let i = 0; i < coast.length; i++) {
    const p = coast[i];
    if (p.v > maxSpeedMs) maxSpeedMs = p.v;
    if (p.v < minSpeedMs) minSpeedMs = p.v;
    if (i > 0) {
      const prev = coast[i - 1];
      const dt = p.t - prev.t;
      if (dt > 0) {
        const rho0 = getAtmosphereAt(Math.max(0, options.launchElevationM + prev.h)).density;
        const rho1 = getAtmosphereAt(Math.max(0, options.launchElevationM + p.h)).density;
        const f0 =
          kind === 'energy-integral'
            ? rho0 * Math.abs(prev.v) ** 3
            : rho0 * prev.v * Math.abs(prev.v);
        const f1 =
          kind === 'energy-integral'
            ? rho1 * Math.abs(p.v) ** 3
            : rho1 * p.v * Math.abs(p.v);
        integral += 0.5 * (f0 + f1) * dt;
      }
    }
    xs[i] = coeff * integral;
    ys[i] =
      kind === 'energy-integral'
        ? e0 - (0.5 * p.v * p.v + STANDARD_GRAVITY_MS2 * p.h)
        : first.v - p.v - STANDARD_GRAVITY_MS2 * (p.t - first.t);
  }

  const denominator = xs[xs.length - 1];
  if (!Number.isFinite(denominator) || !(denominator > 1e-9)) {
    throw new Error('integralCoastFit: degenerate aerodynamic drag integral');
  }

  const n = xs.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    sxx += dx * dx;
    sxy += dx * (ys[i] - my);
  }
  if (!Number.isFinite(sxx) || !(sxx > 1e-12)) {
    throw new Error('integralCoastFit: degenerate regression variance');
  }

  const cdFitted = sxy / sxx;
  if (!Number.isFinite(cdFitted)) {
    throw new Error('integralCoastFit: non-finite fitted Cd');
  }

  return {
    kind,
    cdFitted,
    windowStartS: first.t,
    windowEndS: last.t,
    durationS,
    samplesUsed: coast.length,
    maxSpeedMs,
    minSpeedMs,
    numerator: ys[ys.length - 1],
    denominator,
  };
}

/**
 * Compute drag scale ratio `Cd_log / Cd_model` using the identical integral
 * estimator on both the logged coast and the model coast.
 */
export function fitDragScaleIntegral(
  logSamples: readonly TrajectorySample[],
  modelSamples: readonly TrajectorySample[],
  options: IntegralCoastOptions,
  kind: IntegralEstimatorKind = 'energy-integral',
): { scale: number; logFit: IntegralCoastFit; modelFit: IntegralCoastFit } {
  const logFit = fitCoastCdIntegral(logSamples, options, kind);
  const modelFit = fitCoastCdIntegral(modelSamples, options, kind);
  if (!(modelFit.cdFitted > 0)) {
    throw new Error(`fitDragScaleIntegral: non-positive model Cd (${modelFit.cdFitted.toFixed(4)})`);
  }
  return {
    scale: logFit.cdFitted / modelFit.cdFitted,
    logFit,
    modelFit,
  };
}
