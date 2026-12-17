/**
 * Wave 4 — Decision-Margin Sensitivity Tornado (Engineering Model).
 *
 * Ranks how parameter perturbations (dry mass, motor impulse, drag Cd, surface wind,
 * parachute Cd, rail length) swing competition & safety margins:
 *   - Apogee AGL (m)
 *   - Rail-exit speed (m/s)
 *   - Liftoff static margin (calibers)
 *   - Sampled Max-Q (Pa)
 *   - Largest section landing kinetic energy (J)
 *   - Modeled horizontal landing drift (m)
 *
 * Strictly labeled `engineering-model` — one-at-a-time local sensitivity screen,
 * not a substitute for full coupled Monte Carlo dispersion.
 */

export type SensitivityMetricId =
  | 'apogeeM'
  | 'railExitSpeedMps'
  | 'staticMarginCal'
  | 'maxQPa'
  | 'landingEnergyJ'
  | 'driftM';

export interface SensitivityParameterSpec {
  id: string;
  label: string;
  /** Human-readable perturbation description (e.g. "±5%", "±2 m/s"). */
  perturbationLabel: string;
  /** Signed low and high perturbation offsets applied by the evaluator. */
  lowDelta: number;
  highDelta: number;
}

export interface SensitivityMarginLimit {
  min?: number;
  max?: number;
  label: string;
}

export interface SensitivityTornadoBar {
  parameterId: string;
  parameterLabel: string;
  perturbationLabel: string;
  baselineValue: number;
  lowValue: number;
  highValue: number;
  deltaLow: number;
  deltaHigh: number;
  /** Total span `|highValue - lowValue|` used for descending tornado ranking. */
  swingSpan: number;
  /** Relative share of the summed spans across all parameters for this metric (in [0, 1]). */
  normalizedShare: number;
  /** True if either low or high endpoint violates the supplied safety/competition margin limit. */
  crossesLimit: boolean;
}

export interface SensitivityTornadoResult {
  provenanceTier: 'engineering-model';
  metricId: SensitivityMetricId;
  metricLabel: string;
  unit: string;
  baselineValue: number;
  limit?: SensitivityMarginLimit;
  /** Sorted descending by `swingSpan`. */
  bars: SensitivityTornadoBar[];
  disclaimer: string;
}

export const DEFAULT_SENSITIVITY_PARAMETERS: readonly SensitivityParameterSpec[] = [
  { id: 'dryMassPct', label: 'Dry mass', perturbationLabel: '±5%', lowDelta: -0.05, highDelta: 0.05 },
  { id: 'impulsePct', label: 'Motor total impulse', perturbationLabel: '±5%', lowDelta: -0.05, highDelta: 0.05 },
  { id: 'dragCdPct', label: 'Airframe drag Cd', perturbationLabel: '±10%', lowDelta: -0.10, highDelta: 0.10 },
  { id: 'surfaceWindMps', label: 'Surface wind', perturbationLabel: '±2 m/s', lowDelta: -2.0, highDelta: 2.0 },
  { id: 'chuteCdPct', label: 'Parachute Cd', perturbationLabel: '±10%', lowDelta: -0.10, highDelta: 0.10 },
  { id: 'railLengthPct', label: 'Launch rail length', perturbationLabel: '±20%', lowDelta: -0.20, highDelta: 0.20 },
];

export const MARGIN_SENSITIVITY_DISCLAIMER =
  'Engineering model — one-at-a-time local sensitivity screen around the nominal point. Coupled nonlinear interactions require full 6-DOF Monte Carlo dispersion.';

function violatesLimit(value: number, limit: SensitivityMarginLimit | undefined): boolean {
  if (!limit) return false;
  if (limit.min !== undefined && value < limit.min) return true;
  if (limit.max !== undefined && value > limit.max) return true;
  return false;
}

/**
 * Compute a descending tornado sensitivity ranking for a single competition/safety metric
 * using an injected deterministic evaluator `(parameterId, delta) -> metricValue`.
 */
export function computeMarginSensitivityTornado(options: {
  metricId: SensitivityMetricId;
  metricLabel: string;
  unit: string;
  baselineValue: number;
  parameters?: readonly SensitivityParameterSpec[];
  limit?: SensitivityMarginLimit;
  evaluate: (parameterId: string, delta: number) => number;
}): SensitivityTornadoResult {
  if (!Number.isFinite(options.baselineValue)) {
    throw new RangeError(`baselineValue for ${options.metricId} must be finite (got ${options.baselineValue}).`);
  }
  const params = options.parameters ?? DEFAULT_SENSITIVITY_PARAMETERS;
  const rawBars = params.map((p) => {
    const lowValue = options.evaluate(p.id, p.lowDelta);
    const highValue = options.evaluate(p.id, p.highDelta);
    if (!Number.isFinite(lowValue) || !Number.isFinite(highValue)) {
      throw new RangeError(`Non-finite sensitivity evaluation for parameter "${p.id}" on metric "${options.metricId}".`);
    }
    const deltaLow = lowValue - options.baselineValue;
    const deltaHigh = highValue - options.baselineValue;
    const swingSpan = Math.abs(highValue - lowValue);
    const crossesLimit =
      violatesLimit(lowValue, options.limit) || violatesLimit(highValue, options.limit);
    return {
      parameterId: p.id,
      parameterLabel: p.label,
      perturbationLabel: p.perturbationLabel,
      baselineValue: options.baselineValue,
      lowValue,
      highValue,
      deltaLow,
      deltaHigh,
      swingSpan,
      normalizedShare: 0,
      crossesLimit,
    };
  });

  const totalSpan = rawBars.reduce((acc, b) => acc + b.swingSpan, 0);
  const bars: SensitivityTornadoBar[] = rawBars
    .map((b) => ({
      ...b,
      normalizedShare: totalSpan > 0 ? b.swingSpan / totalSpan : 0,
    }))
    .sort((a, b) => b.swingSpan - a.swingSpan);

  return {
    provenanceTier: 'engineering-model',
    metricId: options.metricId,
    metricLabel: options.metricLabel,
    unit: options.unit,
    baselineValue: options.baselineValue,
    ...(options.limit ? { limit: options.limit } : {}),
    bars,
    disclaimer: MARGIN_SENSITIVITY_DISCLAIMER,
  };
}

/**
 * Fast first-order analytical baseline evaluator for Verify margin screening
 * (used when the user wants an instant tornado preview before running 6-DOF sweeps).
 */
export function buildAnalyticalMarginEvaluator(nominal: {
  apogeeM: number;
  railExitSpeedMps: number;
  staticMarginCal: number;
  maxQPa: number;
  landingEnergyJ: number;
  driftM: number;
  surfaceWindMps: number;
}): (metricId: SensitivityMetricId, parameterId: string, delta: number) => number {
  return (metricId, parameterId, delta) => {
    switch (metricId) {
      case 'apogeeM':
        if (parameterId === 'impulsePct') return nominal.apogeeM * (1 + 1.55 * delta);
        if (parameterId === 'dryMassPct') return nominal.apogeeM * (1 - 0.85 * delta);
        if (parameterId === 'dragCdPct') return nominal.apogeeM * (1 - 0.42 * delta);
        if (parameterId === 'surfaceWindMps') {
          const wNew = Math.max(0, nominal.surfaceWindMps + delta);
          return nominal.apogeeM * Math.max(0.5, 1 - 0.0025 * (wNew * wNew - nominal.surfaceWindMps * nominal.surfaceWindMps));
        }
        return nominal.apogeeM;
      case 'railExitSpeedMps':
        if (parameterId === 'railLengthPct') return nominal.railExitSpeedMps * Math.sqrt(Math.max(0.1, 1 + delta));
        if (parameterId === 'impulsePct') return nominal.railExitSpeedMps * Math.sqrt(Math.max(0.1, 1 + delta));
        if (parameterId === 'dryMassPct') return nominal.railExitSpeedMps / Math.sqrt(Math.max(0.2, 1 + delta));
        return nominal.railExitSpeedMps;
      case 'staticMarginCal':
        // Approximate CG shift with dry-mass change; aerodynamics fixed.
        if (parameterId === 'dryMassPct') return nominal.staticMarginCal - 0.35 * delta;
        return nominal.staticMarginCal;
      case 'maxQPa':
        if (parameterId === 'impulsePct') return nominal.maxQPa * (1 + 1.45 * delta);
        if (parameterId === 'dryMassPct') return nominal.maxQPa * (1 - 0.95 * delta);
        if (parameterId === 'dragCdPct') return nominal.maxQPa * (1 - 0.30 * delta);
        return nominal.maxQPa;
      case 'landingEnergyJ':
        // Terminal KE = 0.5 * m * v_t^2, and v_t^2 ~ m / Cd => KE ~ m^2 / Cd!
        if (parameterId === 'dryMassPct') return nominal.landingEnergyJ * Math.pow(Math.max(0.2, 1 + delta), 2);
        if (parameterId === 'chuteCdPct') return nominal.landingEnergyJ / Math.max(0.2, 1 + delta);
        return nominal.landingEnergyJ;
      case 'driftM': {
        const wBase = Math.max(0.5, nominal.surfaceWindMps);
        if (parameterId === 'surfaceWindMps') {
          const wNew = Math.max(0, nominal.surfaceWindMps + delta);
          return nominal.driftM * (wNew / wBase);
        }
        if (parameterId === 'chuteCdPct') return nominal.driftM * Math.sqrt(Math.max(0.2, 1 + delta));
        if (parameterId === 'impulsePct') return nominal.driftM * (1 + 1.2 * delta);
        if (parameterId === 'dryMassPct') return nominal.driftM * (1 - 0.65 * delta);
        if (parameterId === 'dragCdPct') return nominal.driftM * (1 - 0.35 * delta);
        return nominal.driftM;
      }
    }
  };
}
