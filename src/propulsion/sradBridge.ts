/**
 * SRAD Grain Ballistics -> 6-DOF MotorSpec & RASP `.eng` Export Bridge (Labs).
 *
 * Converts a `CoupledBatesResult` (from BATES, 3D grains, mixed-core stacks, or
 * imported OpenMotor `.ric` files) into a `MotorSpec` with explicit `'derived'`
 * provenance and unvalidated-hardware disclosure, plus a standard RASP `.eng`
 * serializer that round-trips through Astraea's `.eng` parser.
 */

import type { CoupledBatesResult } from './grainRegression';
import type { MotorSpec } from './motorDatabase';

export const SRAD_UNVALIDATED_NOTE =
  'Labs SRAD derived thrust curve — unvalidated hardware prediction; static-test before flight.';

/** Dry-mass fraction of propellant assumed when no casing mass is entered. */
const ASSUMED_DRY_MASS_FRACTION = 0.45;

/** Casing dry mass flown when the user enters none (kg). A placeholder, not a measurement. */
export function assumedDryCasingMassKg(propellantMassKg: number): number {
  return Math.max(0.05, Number((propellantMassKg * ASSUMED_DRY_MASS_FRACTION).toFixed(4)));
}

/** Motor note; says so when the casing mass was assumed rather than entered. */
export function sradMotorNote(motor: MotorSpec, dryMassEntered: boolean): string {
  return dryMassEntered
    ? SRAD_UNVALIDATED_NOTE
    : `${SRAD_UNVALIDATED_NOTE} Dry casing mass ASSUMED ${(motor.dryMass * 1000).toFixed(0)} g (45% of propellant, 50 g minimum); enter the weighed mass.`;
}

/** Standard NAR/TRA impulse letter class from total impulse (N·s). */
export function impulseClassFromNs(totalImpulseNs: number): string {
  if (!Number.isFinite(totalImpulseNs) || totalImpulseNs <= 0) return 'A';
  const limits: readonly [number, string][] = [
    [2.5, 'A'],
    [5, 'B'],
    [10, 'C'],
    [20, 'D'],
    [40, 'E'],
    [80, 'F'],
    [160, 'G'],
    [320, 'H'],
    [640, 'I'],
    [1280, 'J'],
    [2560, 'K'],
    [5120, 'L'],
    [10240, 'M'],
    [20480, 'N'],
    [40960, 'O'],
  ];
  for (const [cap, letter] of limits) {
    if (totalImpulseNs <= cap) return letter;
  }
  return 'P';
}

export interface SradMotorBuildOptions {
  /** Base label or file stem (sanitized into a valid designation and motor id). */
  designation: string;
  /** Motor casing outer diameter (m). */
  outerDiameterM: number;
  /** Motor casing total length (m). */
  totalLengthM: number;
  /** Optional explicit dry casing + nozzle mass (kg). Defaults to max(0.05, 0.45 * propellantMassKg). */
  dryCasingMassKg?: number;
}

/**
 * Downsample a grain-regression thrust curve to <= `maxPoints` monotonically
 * increasing samples while preserving t=0, peak thrust, and burnout (thrust=0).
 */
function buildMonotonicThrustCurve(
  timeS: readonly number[],
  thrustN: readonly number[],
  maxPoints = 64,
): { time: number; thrust: number }[] {
  const n = Math.min(timeS.length, thrustN.length);
  if (n < 2) {
    throw new RangeError('buildSradMotorSpec: thrust curve requires at least 2 samples');
  }
  let peakIdx = 0;
  let peakThrust = -Infinity;
  for (let i = 0; i < n; i++) {
    const t = timeS[i];
    const f = thrustN[i];
    if (!Number.isFinite(t) || !Number.isFinite(f) || t < 0 || f < 0) {
      throw new RangeError('buildSradMotorSpec: thrust curve contains non-finite or negative values');
    }
    if (f > peakThrust) {
      peakThrust = f;
      peakIdx = i;
    }
  }
  const indices = new Set<number>([0, peakIdx, n - 1]);
  const stride = Math.max(1, Math.ceil((n - 1) / Math.max(2, maxPoints - 2)));
  for (let i = 0; i < n; i += stride) indices.add(i);
  const sorted = [...indices].sort((a, b) => a - b);

  const curve: { time: number; thrust: number }[] = [];
  let lastRawT = -1;
  let lastRoundedT = -1;
  for (const idx of sorted) {
    const t = timeS[idx];
    const f = thrustN[idx];
    if (t <= lastRawT + 1e-6 && idx !== n - 1) continue;
    if (t <= lastRawT) continue;
    let roundedT = Number(t.toFixed(4));
    if (roundedT <= lastRoundedT) {
      if (idx === n - 1) {
        roundedT = Number((lastRoundedT + 0.0001).toFixed(4));
      } else {
        continue;
      }
    }
    curve.push({ time: roundedT, thrust: Number(f.toFixed(3)) });
    lastRawT = t;
    lastRoundedT = roundedT;
  }
  if (curve.length < 2) {
    throw new RangeError('buildSradMotorSpec: degenerate monotonic time axis');
  }
  // Quasi-steady BATES starts at nonzero thrust at t=0; insert a clean 0-thrust
  // ignition point so the curve satisfies standard RASP .eng & 6-DOF endpoint rules.
  if (curve[0].time === 0 && curve[0].thrust > 0) {
    const dtRise = Math.min(0.005, curve[1].time * 0.25);
    let riseTime = Number(dtRise.toFixed(4));
    if (riseTime <= 0) {
      riseTime = Number(Math.max(0.0001, curve[1].time * 0.5).toFixed(4));
    }
    if (riseTime > 0 && riseTime < curve[1].time) {
      curve[0] = { time: riseTime, thrust: curve[0].thrust };
      curve.unshift({ time: 0, thrust: 0 });
    } else {
      curve[0] = { time: 0, thrust: 0 };
    }
  } else if (curve[0].time > 0) {
    curve.unshift({ time: 0, thrust: 0 });
  }
  // Ensure clean burnout tail at thrust = 0 for RASP & 6-DOF compatibility.
  const last = curve[curve.length - 1];
  if (last.thrust > 0) {
    curve.push({ time: Number((last.time + 0.01).toFixed(4)), thrust: 0 });
  }
  return curve;
}

/** Build a 6-DOF-ready `MotorSpec` from a coupled SRAD grain simulation. */
export function buildSradMotorSpec(
  sim: CoupledBatesResult,
  opts: SradMotorBuildOptions,
): MotorSpec {
  if (!Number.isFinite(opts.outerDiameterM) || opts.outerDiameterM <= 0) {
    throw new RangeError('buildSradMotorSpec: outerDiameterM must be positive finite');
  }
  if (!Number.isFinite(opts.totalLengthM) || opts.totalLengthM <= 0) {
    throw new RangeError('buildSradMotorSpec: totalLengthM must be positive finite');
  }
  if (!Number.isFinite(sim.totalImpulseNs) || sim.totalImpulseNs <= 0) {
    throw new RangeError('buildSradMotorSpec: totalImpulseNs must be positive finite');
  }
  if (!Number.isFinite(sim.burnTimeS) || sim.burnTimeS <= 0) {
    throw new RangeError('buildSradMotorSpec: burnTimeS must be positive finite');
  }
  if (!Number.isFinite(sim.propellantMassKg) || sim.propellantMassKg <= 0) {
    throw new RangeError('buildSradMotorSpec: propellantMassKg must be positive finite');
  }
  if (
    opts.dryCasingMassKg !== undefined &&
    (!Number.isFinite(opts.dryCasingMassKg) || opts.dryCasingMassKg <= 0)
  ) {
    throw new RangeError('buildSradMotorSpec: dryCasingMassKg must be positive finite when provided');
  }

  const thrustCurve = buildMonotonicThrustCurve(sim.timeS, sim.thrustN);
  const impulseClass = impulseClassFromNs(sim.totalImpulseNs);
  const avgThrust = sim.totalImpulseNs / sim.burnTimeS;
  const cleanLabel = opts.designation
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const designation = cleanLabel.length > 0
    ? cleanLabel
    : `${impulseClass}${Math.round(avgThrust)}-SRAD`;
  const id = `srad_${designation.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  const dryMassRaw = opts.dryCasingMassKg ?? assumedDryCasingMassKg(sim.propellantMassKg);
  const propellantMass = Number(sim.propellantMassKg.toFixed(4));
  const dryMass = Number(dryMassRaw.toFixed(4));
  const totalMass = Number((dryMass + propellantMass).toFixed(4));

  return {
    id,
    designation,
    manufacturer: 'SRAD (Labs)',
    impulseClass,
    diameter: Number(opts.outerDiameterM.toFixed(4)),
    length: Number(opts.totalLengthM.toFixed(4)),
    totalImpulse: Number(sim.totalImpulseNs.toFixed(2)),
    avgThrust: Number(avgThrust.toFixed(2)),
    maxThrust: Number(sim.peakThrustN.toFixed(2)),
    burnTime: Number(thrustCurve[thrustCurve.length - 1].time.toFixed(4)),
    propellantMass,
    totalMass,
    dryMass,
    thrustCurve,
  };
}

/** Serialize a `MotorSpec` into a standard RASP `.eng` thrust-curve file. */
export function exportSradRaspEng(motor: MotorSpec, note = SRAD_UNVALIDATED_NOTE): string {
  const designationToken = motor.designation.replace(/\s+/g, '-');
  const diamMm = (motor.diameter * 1000).toFixed(1);
  const lenMm = (motor.length * 1000).toFixed(1);
  const propKg = motor.propellantMass.toFixed(4);
  const totalKg = motor.totalMass.toFixed(4);
  const lines: string[] = [
    `; Generated by Astraea Labs SRAD Grain Ballistics`,
    `; ${note}`,
    `${designationToken} ${diamMm} ${lenMm} P ${propKg} ${totalKg} SRAD`,
  ];
  for (const pt of motor.thrustCurve) {
    if (pt.time <= 0 && pt.thrust === 0) continue;
    lines.push(`  ${pt.time.toFixed(4)} ${pt.thrust.toFixed(3)}`);
  }
  lines.push(';');
  return `${lines.join('\n')}\n`;
}
