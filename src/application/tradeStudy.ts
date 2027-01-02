/**
 * Fast iterative trade studies (collegiate 1.0 M3). Every point is a real
 * engine evaluation: the Rust 6-DOF flight summary plus the native stability
 * breakdown, through an injected engine so the logic is testable against the
 * WASM bytes. Nothing here changes the project; a chosen result is applied by
 * the caller as one undoable edit.
 */
import type { MassComponent, RocketVehicle, TrapezoidFinSetComponent, EllipticalFinSetComponent } from '../core/types';
import type { MotorSpec } from '../propulsion/motorDatabase';
import { touchdownDescentRate } from './flightLanding';
import type { SixDofOptions, SixDofSimulationResult } from '../sim/sixDofSimulator';
import type { StabilityBreakdown } from '../console/data/contract';
import { liftoffStability } from '../console/data/liftoffStability';
import { assessMounts, reasonMotorExcluded } from './caseResolver';
import { computeEllipticalFinFlutter, computeTrapezoidFinFlutter } from '../aero/finFlutter';
import type { Ruleset } from './rulesets';

export interface TradeEngine {
  preview(vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions): Promise<SixDofSimulationResult>;
  stability(vehicle: RocketVehicle): Promise<StabilityBreakdown>;
}

export interface DesignMetrics {
  apogeeM: number;
  railExitMps: number;
  marginCal: number;
  maxMach: number;
  maxSpeedMps: number;
  driftM: number;
  descentRateMps: number;
  /** Fin flutter margin vs peak speed, percent ((flutter - peak) / peak); NaN when no fins. */
  flutterMarginPct: number;
  liftoffMassKg: number;
}

export interface TradePoint { x: number; metrics: DesignMetrics | null; error?: string }

/** Fin flutter safety-factor warning threshold: 1.5× corresponds to 50 % margin ((Vf - Vmax) / Vmax * 100). */
export const FLUTTER_MARGIN_MIN_PCT = 50;

export const MULTI_STAGE_TRADE_ERROR =
  'Trade studies support single-stage rockets only; multi-stage vehicles require staged flight simulation.';

/** True when the vehicle defines serial stages (2+ stages). */
export function isMultiStageVehicle(vehicle: Pick<RocketVehicle, 'staging'>): boolean {
  return Boolean(vehicle.staging && vehicle.staging.stages.length > 1);
}

/**
 * Qualification check for trade-study and solver evaluations: non-PASS,
 * out-of-envelope, or non-nominal touchdown trajectories are rejected so
 * sweeps, motor rankings and apogee bisection never endorse a tumbling or
 * failed flight.
 */
export function flightDisqualificationReason(
  flight: Pick<SixDofSimulationResult, 'validity' | 'enveloped' | 'touchdownNominal' | 'terminated' | 'terminationReason'>,
): string | null {
  if (flight.validity !== 'PASS') {
    if (flight.validity === 'FAIL') {
      return flight.terminationReason === 'timeout'
        ? 'Flight timed out before touchdown (validity FAIL).'
        : 'Flight failed to complete validly (validity FAIL).';
    }
    return `Flight validity is ${flight.validity} (requires PASS).`;
  }
  if (!flight.enveloped) {
    return 'Flight left the modeled Mach/AoA envelope (extrapolated or tumbling trajectory).';
  }
  if (!flight.terminated || !flight.touchdownNominal) {
    return 'Flight did not end in a nominal touchdown under recovery.';
  }
  return null;
}

export async function evaluateDesign(engine: TradeEngine, vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions, shearPa?: number): Promise<DesignMetrics> {
  if (isMultiStageVehicle(vehicle)) throw new Error(MULTI_STAGE_TRADE_ERROR);
  const [flight, stab] = await Promise.all([engine.preview(vehicle, motor, options), engine.stability(vehicle)]);
  const disqualified = flightDisqualificationReason(flight);
  if (disqualified !== null) throw new Error(disqualified);
  return designMetrics(flight, stab, vehicle, motor, shearPa);
}

/** A comparison already has the full flight for its plots. Reuse its summary fields. */
export function designMetrics(flight: SixDofSimulationResult, stab: StabilityBreakdown, vehicle: RocketVehicle, motor: MotorSpec, shearPa?: number): DesignMetrics {
  const liftoff = liftoffStability(stab, vehicle, motor);
  let flutterMarginPct = NaN;
  if (flight.maxVelocity > 0) {
    for (const fin of vehicle.components) {
      if (fin.type !== 'trapezoidfinset' && fin.type !== 'ellipticalfinset') continue;
      try {
        const f = fin.type === 'trapezoidfinset' ? computeTrapezoidFinFlutter(fin, shearPa) : computeEllipticalFinFlutter(fin, shearPa);
        if (Number.isFinite(f.flutterVelocity)) {
          const margin = ((f.flutterVelocity - flight.maxVelocity) / flight.maxVelocity) * 100;
          if (!Number.isFinite(flutterMarginPct) || margin < flutterMarginPct) {
            flutterMarginPct = margin;
          }
        }
      } catch { /* no flutter estimate for this fin */ }
    }
  }
  return {
    apogeeM: flight.apogeeAltitude,
    railExitMps: flight.railExitVelocity,
    marginCal: liftoff.margin.value,
    maxMach: flight.maxMach,
    maxSpeedMps: flight.maxVelocity,
    driftM: flight.landingDistance,
    descentRateMps: touchdownDescentRate(flight),
    flutterMarginPct,
    liftoffMassKg: stab.totalMass.value + motor.totalMass,
  };
}

/* ───────────── parameters ───────────── */

export type SweepParam = 'ballastKg' | 'finSpanM' | 'finRootChordM' | 'mainDeployM';

export const SWEEP_LABELS: Record<SweepParam, { label: string; unit: string }> = {
  ballastKg: { label: 'Nose ballast', unit: 'kg' },
  finSpanM: { label: 'Fin span', unit: 'm' },
  finRootChordM: { label: 'Fin root chord', unit: 'm' },
  mainDeployM: { label: 'Main deploy altitude', unit: 'm' },
};

export const TRADE_BALLAST_ID = 'trade-ballast';

/**
 * Target for a ballast sweep/solve:
 * - `'nose'` (default): nosecone ballast (inside the nose cone if present, else front of the first body tube)
 * - `'tube'`: front of the first body tube (`axialOffset: 0`)
 * - any other string: the `id` of an existing `masscomponent` whose mass is varied directly.
 */
export type BallastTarget = 'nose' | 'tube' | string;

/** Existing mass components that can be targeted directly by ballast sweeps/solves. */
export function ballastTargetOptions(vehicle: RocketVehicle): Array<{ value: string; label: string }> {
  const opts: Array<{ value: string; label: string }> = [
    { value: 'nose', label: vehicle.components.some((c) => c.type === 'nosecone') ? 'Nose cone ballast (new)' : 'Forward tube ballast (new)' },
  ];
  for (const c of vehicle.components) {
    if (c.type === 'masscomponent' && c.id !== TRADE_BALLAST_ID) {
      opts.push({ value: c.id, label: `Existing: ${c.name}` });
    }
  }
  return opts;
}

/** The design with one parameter set. Ballast targets either the nose cone, front of first body tube, or an existing mass component. */
export function applyParam(vehicle: RocketVehicle, options: SixDofOptions, param: SweepParam, value: number, ballastTarget: BallastTarget = 'nose'): { vehicle: RocketVehicle; options: SixDofOptions } {
  if (param === 'mainDeployM') return { vehicle, options: { ...options, mainDeployAltitudeAGL: value } };
  if (param === 'ballastKg') {
    if (ballastTarget !== 'nose' && ballastTarget !== 'tube') {
      const idx = vehicle.components.findIndex((c) => c.id === ballastTarget && c.type === 'masscomponent');
      if (idx >= 0) {
        if (!(value > 0)) {
          return { vehicle: { ...vehicle, components: vehicle.components.filter((_, k) => k !== idx) }, options };
        }
        return {
          vehicle: {
            ...vehicle,
            components: vehicle.components.map((c, k) => (k === idx ? { ...c, mass: value } as MassComponent : c)),
          },
          options,
        };
      }
    }
    const rest = vehicle.components.filter((c) => c.id !== TRADE_BALLAST_ID);
    if (!(value > 0)) return { vehicle: { ...vehicle, components: rest }, options };
    const noseIdx = ballastTarget === 'nose' ? rest.findIndex((c) => c.type === 'nosecone') : -1;
    if (noseIdx >= 0) {
      const nose = rest[noseIdx];
      const len = nose.type === 'nosecone' ? Math.min(0.02, nose.length * 0.25) : 0.02;
      const offset = nose.type === 'nosecone' ? Math.max(0, nose.length * 0.25) : 0;
      const ballast: MassComponent = { id: TRADE_BALLAST_ID, name: 'Nose ballast', type: 'masscomponent', mass: value, length: len, axialOffset: offset, materialId: 'aluminum' };
      return { vehicle: { ...vehicle, components: [...rest.slice(0, noseIdx + 1), ballast, ...rest.slice(noseIdx + 1)] }, options };
    }
    const tube = rest.findIndex((c) => c.type === 'bodytube');
    if (tube < 0) throw new Error('Ballast needs a nose cone or body tube to sit in.');
    const ballast: MassComponent = { id: TRADE_BALLAST_ID, name: 'Nose ballast', type: 'masscomponent', mass: value, length: 0.02, axialOffset: 0, materialId: 'aluminum' };
    return { vehicle: { ...vehicle, components: [...rest.slice(0, tube + 1), ballast, ...rest.slice(tube + 1)] }, options };
  }
  const i = vehicle.components.findIndex((c) => c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset');
  if (i < 0) throw new Error('No trapezoidal or elliptical fin set to change.');
  const field = param === 'finSpanM' ? 'span' : 'rootChord';
  const components = vehicle.components.map((c, k) => (k === i ? { ...c, [field]: value } as typeof c : c));
  return { vehicle: { ...vehicle, components }, options };
}

/** Current value of a parameter on the design. */
export function paramValue(vehicle: RocketVehicle, options: SixDofOptions, param: SweepParam, ballastTarget: BallastTarget = 'nose'): number {
  if (param === 'mainDeployM') return options.mainDeployAltitudeAGL ?? 250;
  if (param === 'ballastKg') {
    const id = ballastTarget !== 'nose' && ballastTarget !== 'tube' ? ballastTarget : TRADE_BALLAST_ID;
    const found = vehicle.components.find((c) => c.id === id);
    return found?.type === 'masscomponent' ? found.mass : 0;
  }
  const fin = vehicle.components.find((c): c is TrapezoidFinSetComponent | EllipticalFinSetComponent => c.type === 'trapezoidfinset' || c.type === 'ellipticalfinset');
  if (!fin) return NaN;
  return param === 'finSpanM' ? fin.span : fin.rootChord;
}

export function linspace(lo: number, hi: number, n: number): number[] {
  if (n <= 1) return [lo];
  return Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
}

// Only share within one operation. An unchanged vehicle has the same dry
// stability breakdown, while liftoff metrics still depend on each motor.
function shareStability(engine: TradeEngine, vehicle: RocketVehicle): TradeEngine {
  let pending: Promise<StabilityBreakdown> | undefined;
  return {
    preview: (v, m, o) => engine.preview(v, m, o),
    stability: (v) => v === vehicle ? (pending ??= engine.stability(v)) : engine.stability(v),
  };
}

export async function sweep(engine: TradeEngine, vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions, param: SweepParam, values: readonly number[], shearPa?: number, ballastTarget: BallastTarget = 'nose'): Promise<TradePoint[]> {
  if (isMultiStageVehicle(vehicle)) {
    return values.map((x) => ({ x, metrics: null, error: MULTI_STAGE_TRADE_ERROR }));
  }
  const batch = shareStability(engine, vehicle);
  return Promise.all(values.map(async (x) => {
    try {
      const d = applyParam(vehicle, options, param, x, ballastTarget);
      return { x, metrics: await evaluateDesign(batch, d.vehicle, motor, d.options, shearPa) };
    } catch (err) {
      return { x, metrics: null, error: err instanceof Error ? err.message : String(err) };
    }
  }));
}

export interface SolveResult {
  ok: boolean;
  value: number;
  metrics: DesignMetrics | null;
  iterations: number;
  message: string;
}

/** Safety and ruleset warnings for a solved trade-study point. */
export function solveWarnings(metrics: DesignMetrics, ruleset?: Ruleset): string[] {
  const warnings: string[] = [];
  const minRail = ruleset?.thresholds.railExitMinMps;
  if (minRail !== undefined && Number.isFinite(metrics.railExitMps) && metrics.railExitMps < minRail) {
    warnings.push(`Rail exit ${metrics.railExitMps.toFixed(1)} m/s is below ${ruleset?.label ?? 'ruleset'} minimum (${minRail.toFixed(1)} m/s).`);
  }
  const minMargin = ruleset?.thresholds.marginMinCal ?? 1.0;
  const maxMargin = ruleset?.thresholds.marginMaxCal;
  if (Number.isFinite(metrics.marginCal) && metrics.marginCal < minMargin) {
    warnings.push(`Liftoff static margin ${metrics.marginCal.toFixed(2)} cal is below minimum (${minMargin} cal).`);
  }
  if (maxMargin !== undefined && Number.isFinite(metrics.marginCal) && metrics.marginCal > maxMargin) {
    warnings.push(`Liftoff static margin ${metrics.marginCal.toFixed(2)} cal exceeds ${maxMargin} cal (weathercocking risk).`);
  }
  if (Number.isFinite(metrics.flutterMarginPct) && metrics.flutterMarginPct < FLUTTER_MARGIN_MIN_PCT) {
    warnings.push(metrics.flutterMarginPct < 0
      ? `Fin flutter margin is negative (${metrics.flutterMarginPct.toFixed(0)} %): peak speed exceeds flutter speed.`
      : `Fin flutter margin is below ${FLUTTER_MARGIN_MIN_PCT} % (1.5× safety factor): ${metrics.flutterMarginPct.toFixed(0)} %.`);
  }
  return warnings;
}

/**
 * Bisection for the parameter value that gives a target apogee within `tolM`.
 * The bracket [lo, hi] must straddle the target (apogee is monotone in ballast
 * and fin size over a sensible range); otherwise it says which end falls short.
 * Non-PASS, out-of-envelope, or non-nominal touchdown trajectories are rejected
 * so bisection never reports convergence on a tumbling or failed flight.
 */
export async function solveForApogee(engine: TradeEngine, vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions, param: SweepParam, targetM: number, lo: number, hi: number, tolM = 1, maxIter = 30, shearPa?: number, ballastTarget: BallastTarget = 'nose'): Promise<SolveResult> {
  if (isMultiStageVehicle(vehicle)) {
    return { ok: false, value: NaN, metrics: null, iterations: 0, message: MULTI_STAGE_TRADE_ERROR };
  }
  const batch = shareStability(engine, vehicle);
  const at = async (x: number) => { const d = applyParam(vehicle, options, param, x, ballastTarget); return evaluateDesign(batch, d.vehicle, motor, d.options, shearPa); };
  let a = lo, b = hi;
  let fa: DesignMetrics;
  let fb: DesignMetrics;
  try {
    [fa, fb] = await Promise.all([at(a), at(b)]);
  } catch (err) {
    return { ok: false, value: NaN, metrics: null, iterations: 0, message: `Cannot solve: ${err instanceof Error ? err.message : String(err)}` };
  }
  const ga = fa.apogeeM - targetM, gb = fb.apogeeM - targetM;
  if (Math.abs(ga) <= tolM) return { ok: true, value: a, metrics: fa, iterations: 0, message: 'Target met at the lower bound.' };
  if (Math.abs(gb) <= tolM) return { ok: true, value: b, metrics: fb, iterations: 0, message: 'Target met at the upper bound.' };
  if (Math.sign(ga) === Math.sign(gb)) {
    return { ok: false, value: NaN, metrics: null, iterations: 0, message: `The range ${lo}–${hi} gives ${fa.apogeeM.toFixed(0)}–${fb.apogeeM.toFixed(0)} m, which does not reach ${targetM.toFixed(0)} m. Widen the range${ga > 0 && gb > 0 ? ' upward (more mass or drag)' : ga < 0 && gb < 0 ? ' downward, or choose a bigger motor' : ''}.` };
  }
  for (let i = 1; i <= maxIter; i++) {
    const m = (a + b) / 2;
    let fm: DesignMetrics;
    try {
      fm = await at(m);
    } catch (err) {
      return { ok: false, value: m, metrics: null, iterations: i, message: `Stopped at iteration ${i}: ${err instanceof Error ? err.message : String(err)}` };
    }
    const gm = fm.apogeeM - targetM;
    if (Math.abs(gm) <= tolM || Math.abs(b - a) < 1e-6) return { ok: true, value: m, metrics: fm, iterations: i, message: `Converged in ${i} engine runs.` };
    if (Math.sign(gm) === Math.sign(fa.apogeeM - targetM)) { a = m; fa = fm; } else { b = m; fb = fm; }
  }
  return { ok: false, value: (a + b) / 2, metrics: null, iterations: maxIter, message: 'Did not converge within the iteration limit.' };
}

/* ───────────── motor trade-off finder ───────────── */

export interface MotorTargets { apogeeM?: number; railExitMinMps?: number; marginMinCal?: number; marginMaxCal?: number }

export interface MotorRow {
  motor: MotorSpec;
  metrics: DesignMetrics | null;
  /** Why the motor cannot fly this airframe or fails a target; empty when it meets every target. */
  issues: string[];
  /** |apogee − target| / target, for ranking (Infinity when unknown). */
  apogeeError: number;
}

export async function rankMotors(engine: TradeEngine, vehicle: RocketVehicle, options: SixDofOptions, motors: readonly MotorSpec[], targets: MotorTargets, shearPa?: number): Promise<MotorRow[]> {
  if (isMultiStageVehicle(vehicle)) {
    return motors.map((motor) => ({ motor, metrics: null, issues: [MULTI_STAGE_TRADE_ERROR], apogeeError: Infinity }));
  }
  const mounts = assessMounts(vehicle);
  const batch = shareStability(engine, vehicle);
  const rows = await Promise.all(motors.map(async (motor): Promise<MotorRow> => {
    const excluded = reasonMotorExcluded(mounts, motor);
    if (excluded) return { motor, metrics: null, issues: [excluded], apogeeError: Infinity };
    try {
      const m = await evaluateDesign(batch, vehicle, motor, options, shearPa);
      const issues: string[] = [];
      if (targets.railExitMinMps !== undefined && !(m.railExitMps >= targets.railExitMinMps)) issues.push(`rail exit ${m.railExitMps.toFixed(1)} m/s < ${targets.railExitMinMps.toFixed(1)}`);
      if (targets.marginMinCal !== undefined && !(m.marginCal >= targets.marginMinCal)) issues.push(`margin ${m.marginCal.toFixed(2)} cal < ${targets.marginMinCal}`);
      if (targets.marginMaxCal !== undefined && m.marginCal > targets.marginMaxCal) issues.push(`margin ${m.marginCal.toFixed(2)} cal > ${targets.marginMaxCal}`);
      const apogeeError = targets.apogeeM !== undefined && targets.apogeeM > 0 ? Math.abs(m.apogeeM - targets.apogeeM) / targets.apogeeM : 0;
      return { motor, metrics: m, issues, apogeeError };
    } catch (err) {
      return { motor, metrics: null, issues: [err instanceof Error ? err.message : String(err)], apogeeError: Infinity };
    }
  }));
  return rows.sort((x, y) => (x.issues.length === 0 ? 0 : 1) - (y.issues.length === 0 ? 0 : 1) || x.apogeeError - y.apogeeError);
}

/* ───────────── variant comparison ───────────── */

export interface MetricDelta { key: keyof DesignMetrics; label: string; unit: string; a: number; b: number; delta: number }

const METRIC_LABELS: Array<[keyof DesignMetrics, string, string]> = [
  ['apogeeM', 'Apogee', 'm'], ['maxSpeedMps', 'Max speed', 'm/s'], ['maxMach', 'Max Mach', ''], ['railExitMps', 'Rail exit speed', 'm/s'],
  ['marginCal', 'Liftoff margin', 'cal'], ['flutterMarginPct', 'Flutter margin', '%'], ['driftM', 'Drift', 'm'], ['descentRateMps', 'Descent rate at touchdown', 'm/s'], ['liftoffMassKg', 'Liftoff mass', 'kg'],
];

export function compareMetrics(a: DesignMetrics, b: DesignMetrics): MetricDelta[] {
  return METRIC_LABELS.map(([key, label, unit]) => ({ key, label, unit, a: a[key], b: b[key], delta: b[key] - a[key] }));
}
