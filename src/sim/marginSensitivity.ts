/**
 * Wave 4 — Decision-Margin Sensitivity Tornado (Engineering Model).
 *
 * Ranks how parameter perturbations swing competition & safety margins:
 *   - Apogee AGL (m)
 *   - Rail-exit speed (m/s)
 *   - Sampled Max-Q (Pa)
 *   - Largest section landing kinetic energy (J)
 *   - Modeled horizontal landing drift (m)
 *
 * Scientific honesty:
 * - `computeMarginSensitivityTornado` accepts any evaluator (exact 6-DOF or generic screen)
 *   and distinguishes `'compliant'`, `'crosses-limit'`, and `'already-violates'`.
 * - `buildGenericElasticityEvaluator` is explicitly labeled a **first-order generic
 *   elasticity screen**, NOT design-specific 6-DOF perturbed simulations.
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

export type MarginLimitStatus = 'none' | 'compliant' | 'crosses-limit' | 'already-violates';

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
  /** True ONLY when baseline is compliant and at least one perturbed endpoint violates the limit. */
  crossesLimit: boolean;
  /** Full limit status distinguishing compliant, crossing, and already-failing baselines. */
  limitStatus: MarginLimitStatus;
}

export interface SensitivityTornadoResult {
  provenanceTier: 'engineering-model';
  evaluationKind: 'generic-elasticity-screen' | 'coupled-6dof';
  metricId: SensitivityMetricId;
  metricLabel: string;
  unit: string;
  baselineValue: number;
  baselineViolatesLimit: boolean;
  limit?: SensitivityMarginLimit;
  /** Sorted descending by `swingSpan`. */
  bars: SensitivityTornadoBar[];
  disclaimer: string;
}

export const DEFAULT_SENSITIVITY_PARAMETERS: readonly SensitivityParameterSpec[] = [
  { id: 'dryMassPct', label: 'Dry mass', perturbationLabel: '±5%', lowDelta: -0.05, highDelta: 0.05 },
  { id: 'impulsePct', label: 'Motor impulse / thrust', perturbationLabel: '±5%', lowDelta: -0.05, highDelta: 0.05 },
  { id: 'dragCdPct', label: 'Airframe drag Cd', perturbationLabel: '±10%', lowDelta: -0.10, highDelta: 0.10 },
  { id: 'surfaceWindMps', label: 'Surface wind', perturbationLabel: '±2 m/s', lowDelta: -2.0, highDelta: 2.0 },
  { id: 'chuteCdPct', label: 'Parachute Cd', perturbationLabel: '±10%', lowDelta: -0.10, highDelta: 0.10 },
  { id: 'railLengthPct', label: 'Launch rail length', perturbationLabel: '±20%', lowDelta: -0.20, highDelta: 0.20 },
];

export const MARGIN_SENSITIVITY_DISCLAIMER =
  'Engineering model — first-order generic elasticity screen around the nominal run (not design-specific perturbed 6-DOF simulations). Use Monte Carlo dispersion for coupled nonlinear margins.';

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
  evaluationKind?: 'generic-elasticity-screen' | 'coupled-6dof';
  parameters?: readonly SensitivityParameterSpec[];
  limit?: SensitivityMarginLimit;
  evaluate: (parameterId: string, delta: number) => number;
}): SensitivityTornadoResult {
  if (!Number.isFinite(options.baselineValue)) {
    throw new RangeError(`baselineValue for ${options.metricId} must be finite (got ${options.baselineValue}).`);
  }
  const params = options.parameters ?? DEFAULT_SENSITIVITY_PARAMETERS;
  const baselineViolatesLimit = violatesLimit(options.baselineValue, options.limit);

  const rawBars = params.map((p) => {
    const lowValue = options.evaluate(p.id, p.lowDelta);
    const highValue = options.evaluate(p.id, p.highDelta);
    if (!Number.isFinite(lowValue) || !Number.isFinite(highValue)) {
      throw new RangeError(`Non-finite sensitivity evaluation for parameter "${p.id}" on metric "${options.metricId}".`);
    }
    const deltaLow = lowValue - options.baselineValue;
    const deltaHigh = highValue - options.baselineValue;
    const swingSpan = Math.abs(highValue - lowValue);
    const endpointViolates =
      violatesLimit(lowValue, options.limit) || violatesLimit(highValue, options.limit);
    const limitStatus: MarginLimitStatus = !options.limit
      ? 'none'
      : baselineViolatesLimit
        ? 'already-violates'
        : endpointViolates
          ? 'crosses-limit'
          : 'compliant';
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
      crossesLimit: limitStatus === 'crosses-limit',
      limitStatus,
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
    evaluationKind: options.evaluationKind ?? 'generic-elasticity-screen',
    metricId: options.metricId,
    metricLabel: options.metricLabel,
    unit: options.unit,
    baselineValue: options.baselineValue,
    baselineViolatesLimit,
    ...(options.limit ? { limit: options.limit } : {}),
    bars,
    disclaimer: MARGIN_SENSITIVITY_DISCLAIMER,
  };
}

/**
 * First-order generic scaling-law screen for Verify margin triage.
 * Explicitly NOT design-specific 6-DOF perturbations: zero delta always returns
 * the exact nominal baseline value without discontinuity.
 */
export function buildGenericElasticityEvaluator(nominal: {
  apogeeM?: number;
  railExitSpeedMps?: number;
  staticMarginCal?: number;
  maxQPa?: number;
  landingEnergyJ?: number;
  driftM?: number;
  surfaceWindMps: number;
}): (metricId: SensitivityMetricId, parameterId: string, delta: number) => number {
  const req = (v: number | undefined, name: string): number => {
    if (v === undefined || !Number.isFinite(v)) {
      throw new RangeError(`Generic elasticity evaluator requires finite nominal ${name}.`);
    }
    return v;
  };
  return (metricId, parameterId, delta) => {
    if (!Number.isFinite(delta)) {
      throw new RangeError(`Perturbation delta must be finite (got ${delta}).`);
    }
    switch (metricId) {
      case 'apogeeM': {
        const base = req(nominal.apogeeM, 'apogeeM');
        if (delta === 0) return base;
        if (parameterId === 'impulsePct') return base * (1 + 1.55 * delta);
        if (parameterId === 'dryMassPct') return base * (1 - 0.85 * delta);
        if (parameterId === 'dragCdPct') return base * (1 - 0.42 * delta);
        if (parameterId === 'surfaceWindMps') {
          const w0 = Math.max(0, nominal.surfaceWindMps);
          const w1 = Math.max(0, w0 + delta);
          return base * Math.max(0.5, 1 - 0.0025 * (w1 * w1 - w0 * w0));
        }
        return base;
      }
      case 'railExitSpeedMps': {
        const base = req(nominal.railExitSpeedMps, 'railExitSpeedMps');
        if (delta === 0) return base;
        if (parameterId === 'railLengthPct') return base * Math.sqrt(Math.max(0.1, 1 + delta));
        if (parameterId === 'impulsePct') return base * Math.sqrt(Math.max(0.1, 1 + delta));
        if (parameterId === 'dryMassPct') return base / Math.sqrt(Math.max(0.2, 1 + delta));
        return base;
      }
      case 'staticMarginCal': {
        // Uniform dry-mass scaling has no universal CG shift direction without part-location geometry; return nominal unchanged.
        return req(nominal.staticMarginCal, 'staticMarginCal');
      }
      case 'maxQPa': {
        const base = req(nominal.maxQPa, 'maxQPa');
        if (delta === 0) return base;
        if (parameterId === 'impulsePct') return base * Math.pow(Math.max(0.2, 1 + delta), 1.8);
        if (parameterId === 'dryMassPct') return base * Math.pow(Math.max(0.2, 1 + delta), -1.6);
        if (parameterId === 'dragCdPct') return base * (1 - 0.30 * delta);
        return base;
      }
      case 'landingEnergyJ': {
        // Exact terminal-descent scaling (fixed canopy area & air density): KE = 0.5*m*v_t^2 ~ m^2 / Cd
        const base = req(nominal.landingEnergyJ, 'landingEnergyJ');
        if (delta === 0) return base;
        if (parameterId === 'dryMassPct') return base * Math.pow(Math.max(0.2, 1 + delta), 2);
        if (parameterId === 'chuteCdPct') return base / Math.max(0.2, 1 + delta);
        return base;
      }
      case 'driftM': {
        const base = req(nominal.driftM, 'driftM');
        if (delta === 0) return base;
        if (parameterId === 'surfaceWindMps') {
          // Smooth, zero-delta-exact ratio avoiding discontinuity below 0.5 m/s.
          const w0 = Math.max(0, nominal.surfaceWindMps);
          const w1 = Math.max(0, w0 + delta);
          return base * ((w1 + 0.5) / (w0 + 0.5));
        }
        if (parameterId === 'chuteCdPct') return base * Math.sqrt(Math.max(0.2, 1 + delta));
        if (parameterId === 'impulsePct') return base * (1 + 1.2 * delta);
        if (parameterId === 'dryMassPct') return base * (1 - 0.65 * delta);
        if (parameterId === 'dragCdPct') return base * (1 - 0.35 * delta);
        return base;
      }
    }
  };
}
