/**
 * Astraea Propulsion Engine & Certified Motor Database
 * Contains real RASP .eng thrust curves, propellant consumption models, and thrust interpolator.
 */

export interface ThrustPoint {
  time: number;   // seconds
  thrust: number; // Newtons
}

export interface MotorSpec {
  id: string;
  designation: string;
  manufacturer: string;
  impulseClass: string;
  diameter: number;       // meters
  length: number;         // meters
  totalImpulse: number;   // N*s
  avgThrust: number;      // N
  maxThrust: number;      // N
  burnTime: number;       // s
  propellantMass: number; // kg
  totalMass: number;      // kg (wet mass)
  dryMass: number;        // kg (casing and nozzle after burn)
  thrustCurve: ThrustPoint[];
  /**
   * Tank motors (hybrid, liquid; coverage-10pct R11/R12): sampled total motor
   * mass and motor CG measured forward from the motor's aft end. Absent = the
   * solid law (mass falls with delivered impulse, CG at mid-length).
   */
  massTable?: MotorMassPoint[];
}

export interface MotorMassPoint {
  time: number;        // s
  massKg: number;      // total motor mass
  cgFromAftM: number;  // motor CG forward of its aft end
}

/**
 * Motor id normalization shared by the file adapters and the motor store:
 * lowercase with runs of non-alphanumerics collapsed to '_' and trimmed.
 * Empty/blank ids fall back to 'imported_motor'. This is the single source of
 * truth for what "normalized id" means in the store's upsert/import contract.
 */
export function normalizeMotorId(id: string): string {
  const normalized = (id ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return normalized || 'imported_motor';
}

/**
 * Impulse class lettering matching the bundled CERTIFIED_MOTORS convention
 * (A starts at 1.25 N*s and doubles per letter): estes_c6 (8.8 N*s) is 'C',
 * aerotech_h128w (180 N*s) is 'H', cesaroni_i205 (382 N*s) is 'I', etc.
 * Edited motors get their class recomputed from the curve integral they
 * implement, never carried over stale from the base record.
 */
export function impulseClassFor(totalImpulse: number): string {
  const index = Math.floor(Math.log2(totalImpulse / 1.25));
  const clamped = Math.min(25, Math.max(0, index));
  return String.fromCharCode('A'.charCodeAt(0) + clamped);
}

export const CERTIFIED_MOTORS: Record<string, MotorSpec> = {
  estes_c6: {
    id: 'estes_c6',
    designation: 'Estes C6',
    manufacturer: 'Estes',
    impulseClass: 'C',
    diameter: 0.018,
    length: 0.070,
    totalImpulse: 8.8,
    avgThrust: 4.74,
    maxThrust: 14.09,
    burnTime: 1.86,
    propellantMass: 0.0108,
    totalMass: 0.0231,
    dryMass: 0.0123,
    thrustCurve: [
      // Certified NAR static-test curve via ThrustCurve.org
      // (motorId 5f4294d20002310000000015, RASP simfile source "cert",
      // simfileId 69eb2379c7d63000021d8c29; profile page
      // https://www.thrustcurve.org/motors/Estes/C6/). 24 tabulated points
      // plus the (0, 0) ignition anchor required by validateMotorSpec.
      { time: 0.0, thrust: 0.0 },
      { time: 0.031, thrust: 0.946 },
      { time: 0.092, thrust: 4.826 },
      { time: 0.139, thrust: 9.936 },
      { time: 0.192, thrust: 14.09 },
      { time: 0.209, thrust: 11.446 },
      { time: 0.231, thrust: 7.381 },
      { time: 0.248, thrust: 6.151 },
      { time: 0.292, thrust: 5.489 },
      { time: 0.37, thrust: 4.921 },
      { time: 0.475, thrust: 4.448 },
      { time: 0.671, thrust: 4.258 },
      { time: 0.702, thrust: 4.542 },
      { time: 0.723, thrust: 4.164 },
      { time: 0.85, thrust: 4.448 },
      { time: 1.063, thrust: 4.353 },
      { time: 1.211, thrust: 4.353 },
      { time: 1.242, thrust: 4.069 },
      { time: 1.303, thrust: 4.258 },
      { time: 1.468, thrust: 4.353 },
      { time: 1.656, thrust: 4.448 },
      { time: 1.821, thrust: 4.448 },
      { time: 1.834, thrust: 2.933 },
      { time: 1.847, thrust: 1.325 },
      { time: 1.86, thrust: 0.0 },
    ],
  },

  aerotech_h128w: {
    id: 'aerotech_h128w',
    designation: 'AeroTech H128W-14A',
    manufacturer: 'AeroTech',
    impulseClass: 'H',
    diameter: 0.029,
    length: 0.203,
    totalImpulse: 180.0,
    avgThrust: 128.0,
    maxThrust: 188.0,
    burnTime: 1.41,
    propellantMass: 0.098,
    totalMass: 0.214,
    dryMass: 0.116,
    thrustCurve: [
      { time: 0.0, thrust: 0.0 },
      { time: 0.05, thrust: 85.0 },
      { time: 0.12, thrust: 188.0 },
      { time: 0.30, thrust: 165.0 },
      { time: 0.60, thrust: 142.0 },
      { time: 0.90, thrust: 128.0 },
      { time: 1.20, thrust: 95.0 },
      { time: 1.41, thrust: 0.0 },
    ],
  },

  cesaroni_i205: {
    id: 'cesaroni_i205',
    designation: 'Cesaroni Pro29 3G 145-I205',
    manufacturer: 'Cesaroni (CTI)',
    impulseClass: 'I',
    diameter: 0.029,
    length: 0.285,
    totalImpulse: 382.0,
    avgThrust: 205.0,
    maxThrust: 285.0,
    burnTime: 1.86,
    propellantMass: 0.198,
    totalMass: 0.365,
    dryMass: 0.167,
    thrustCurve: [
      { time: 0.0, thrust: 0.0 },
      { time: 0.08, thrust: 150.0 },
      { time: 0.18, thrust: 285.0 },
      { time: 0.45, thrust: 245.0 },
      { time: 0.90, thrust: 215.0 },
      { time: 1.40, thrust: 185.0 },
      { time: 1.86, thrust: 0.0 },
    ],
  },

  aerotech_k550w: {
    id: 'aerotech_k550w',
    designation: 'AeroTech K550W (54mm)',
    manufacturer: 'AeroTech',
    impulseClass: 'K',
    diameter: 0.054,
    length: 0.520,
    totalImpulse: 1550.0,
    avgThrust: 550.0,
    maxThrust: 720.0,
    burnTime: 2.82,
    propellantMass: 0.810,
    totalMass: 1.580,
    dryMass: 0.770,
    thrustCurve: [
      { time: 0.0, thrust: 0.0 },
      { time: 0.08, thrust: 350.0 },
      { time: 0.20, thrust: 720.0 },
      { time: 0.60, thrust: 680.0 },
      { time: 1.20, thrust: 620.0 },
      { time: 1.80, thrust: 550.0 },
      { time: 2.40, thrust: 420.0 },
      { time: 2.82, thrust: 0.0 },
    ],
  },

  cesaroni_m1820: {
    id: 'cesaroni_m1820',
    designation: 'Cesaroni Pro75 5G M1820',
    manufacturer: 'Cesaroni (CTI)',
    impulseClass: 'M',
    diameter: 0.075,
    length: 0.750,
    totalImpulse: 5850.0,
    avgThrust: 1820.0,
    maxThrust: 2450.0,
    burnTime: 3.21,
    propellantMass: 2.850,
    totalMass: 5.120,
    dryMass: 2.270,
    thrustCurve: [
      { time: 0.0, thrust: 0.0 },
      { time: 0.10, thrust: 1100.0 },
      { time: 0.25, thrust: 2450.0 },
      { time: 0.80, thrust: 2150.0 },
      { time: 1.60, thrust: 1950.0 },
      { time: 2.40, thrust: 1750.0 },
      { time: 3.00, thrust: 1150.0 },
      { time: 3.21, thrust: 0.0 },
    ],
  },
};

/**
 * Fail-closed motor record validation (audit §5.2/§5.4): ordered finite
 * times from ignition, finite nonnegative thrust, zero thrust endpoints
 * (flow continuity), wet/dry/propellant identity, and positive geometry.
 * Invalid records throw — depletion never silently degrades to a
 * time-fraction fallback or a discontinuous jump.
 */
export function validateMotorSpec(motor: MotorSpec): void {
  const what = motor && (motor.designation || motor.id) ? `motor '${motor.designation || motor.id}'` : 'motor';
  if (!motor || typeof motor !== 'object') throw new Error(`motor validation: ${what} is not a record`);
  const pos = (v: number, name: string): void => {
    if (!Number.isFinite(v) || v <= 0) throw new Error(`motor validation: ${what} ${name} must be finite and positive (got ${v})`);
  };
  const nonNeg = (v: number, name: string): void => {
    if (!Number.isFinite(v) || v < 0) throw new Error(`motor validation: ${what} ${name} must be finite and nonnegative (got ${v})`);
  };
  pos(motor.burnTime, 'burnTime');
  pos(motor.propellantMass, 'propellantMass');
  pos(motor.diameter, 'diameter');
  pos(motor.length, 'length');
  nonNeg(motor.dryMass, 'dryMass');
  nonNeg(motor.totalMass, 'totalMass');
  nonNeg(motor.totalImpulse, 'totalImpulse');
  nonNeg(motor.avgThrust, 'avgThrust');
  nonNeg(motor.maxThrust, 'maxThrust');
  const wetErr = Math.abs(motor.totalMass - (motor.dryMass + motor.propellantMass));
  if (wetErr > 1e-9 * Math.max(1e-12, motor.totalMass)) {
    throw new Error(`motor validation: ${what} wet/dry/propellant identity violated (total ${motor.totalMass} vs dry+prop ${motor.dryMass + motor.propellantMass})`);
  }
  const curve = motor.thrustCurve;
  if (!Array.isArray(curve) || curve.length < 2) {
    throw new Error(`motor validation: ${what} thrust curve needs at least two points`);
  }
  for (let i = 0; i < curve.length; i++) {
    const p = curve[i];
    if (!p || !Number.isFinite(p.time) || !Number.isFinite(p.thrust) || p.thrust < 0) {
      throw new Error(`motor validation: ${what} thrust point ${i} must carry finite time and nonnegative thrust`);
    }
    if (i > 0 && !(p.time > curve[i - 1].time)) {
      throw new Error(`motor validation: ${what} thrust times must strictly increase (point ${i})`);
    }
  }
  if (curve[0].time !== 0) {
    throw new Error(`motor validation: ${what} thrust curve must start at t=0`);
  }
  if (curve[curve.length - 1].time !== motor.burnTime) {
    throw new Error(`motor validation: ${what} thrust curve must end exactly at burnTime`);
  }
  if (curve[0].thrust !== 0 || curve[curve.length - 1].thrust !== 0) {
    throw new Error(`motor validation: ${what} thrust curve endpoints must be zero (mass-flow continuity)`);
  }
  // Finite positive integral (audit §4.2): `> 0` alone admits +Infinity.
  const deliveredTotal = integrateThrustCurve(motor, motor.burnTime);
  if (!Number.isFinite(deliveredTotal) || !(deliveredTotal > 0)) {
    throw new Error(`motor validation: ${what} thrust curve delivers no finite positive impulse`);
  }
  // Curve peak consistency: the tabulated peak cannot exceed the declared
  // maximum thrust (all bundled records match exactly).
  const peak = Math.max(...curve.map((p) => p.thrust));
  if (!(peak <= motor.maxThrust)) {
    throw new Error(`motor validation: ${what} curve peak ${peak} N exceeds maxThrust ${motor.maxThrust} N`);
  }
  // Tank-motor mass table (mirrors the engine's validate_motor_spec).
  if (motor.massTable !== undefined) {
    const t = motor.massTable;
    if (!Array.isArray(t) || t.length < 2 || t[0].time !== 0) throw new Error(`motor validation: ${what} mass table needs at least two points starting at t = 0`);
    t.forEach((p, i) => {
      if (!(Number.isFinite(p.time) && Number.isFinite(p.massKg) && p.massKg > 0 && Number.isFinite(p.cgFromAftM) && p.cgFromAftM >= 0 && p.cgFromAftM <= motor.length)) {
        throw new Error(`motor validation: ${what} mass table point ${i} needs finite time, positive mass and a CG inside the motor length`);
      }
      if (i > 0 && !(p.time > t[i - 1].time)) throw new Error(`motor validation: ${what} mass table times must strictly increase (point ${i})`);
    });
    const tol = 1e-6 * Math.max(motor.totalMass, motor.dryMass);
    if (Math.abs(t[0].massKg - motor.totalMass) > tol || Math.abs(t[t.length - 1].massKg - motor.dryMass) > tol) {
      throw new Error(`motor validation: ${what} mass table must start at the loaded mass and end at the dry mass`);
    }
  }
}

/**
 * Returns instantaneous motor thrust at time t via linear interpolation
 */
export function getMotorThrustAt(motor: MotorSpec, t: number): number {
  // Nonfinite query times throw (audit §4.2): NaN must never silently read
  // as zero thrust (and zero flow) under a VALID-looking query.
  if (!Number.isFinite(t)) throw new Error('motor query: time must be finite');
  if (t <= 0 || t >= motor.burnTime) return 0;

  const curve = motor.thrustCurve;
  if (curve.length === 0) return 0;

  for (let i = 0; i < curve.length - 1; i++) {
    const p1 = curve[i];
    const p2 = curve[i + 1];

    if (t >= p1.time && t <= p2.time) {
      const dt = p2.time - p1.time;
      if (dt <= 0) return p1.thrust;
      const factor = (t - p1.time) / dt;
      return p1.thrust + factor * (p2.thrust - p1.thrust);
    }
  }

  return 0;
}

/**
 * Authoritative total impulse (N*s) for the depletion law: the trapezoidal
 * integral of the supplied thrust curve. The certified nameplate totalImpulse
 * is retained for display and data-quality cross-checks, but depletion MUST
 * integrate the curve it differentiates. Degenerate curves throw — validated
 * motors (validateMotorSpec) always carry a positive integral, so generic
 * records cannot silently degrade to a discontinuous law (audit §5.2).
 */
export function getMotorImpulseTotal(motor: MotorSpec): number {
  const curveIntegral = integrateThrustCurve(motor, motor.burnTime);
  if (!Number.isFinite(curveIntegral) || curveIntegral <= 0) {
    throw new Error('motor depletion: thrust curve delivers no finite positive impulse — validate the motor record');
  }
  return curveIntegral;
}

/**
 * Trapezoidal integral of the piecewise-linear thrust curve over [0, t]
 * (clamped to the burn interval). The curve endpoints are zero thrust, so no
 * endpoint extrapolation is needed.
 */
export function integrateThrustCurve(motor: MotorSpec, t: number): number {
  if (!Number.isFinite(t)) throw new Error('motor query: time must be finite');
  const curve = motor.thrustCurve;
  if (!Array.isArray(curve) || curve.length < 2) return 0;
  const end = Math.min(Math.max(t, 0), motor.burnTime);
  let impulse = 0;
  for (let i = 0; i < curve.length - 1; i++) {
    const a = curve[i];
    const b = curve[i + 1];
    if (end <= a.time) break;
    const segEnd = Math.min(end, b.time);
    if (segEnd <= a.time) continue;
    // Exact segment duration (audit §4.2): validated records carry strictly
    // increasing times, so no epsilon floor distorts short segments — the
    // thrust interpolation's `dt <= 0` guard and this quotient agree.
    const f = (segEnd - a.time) / (b.time - a.time);
    const thrustEnd = a.thrust + f * (b.thrust - a.thrust);
    impulse += 0.5 * (a.thrust + thrustEnd) * (segEnd - a.time);
  }
  return impulse;
}

/**
 * Instantaneous propellant mass-flow rate (kg/s, nonpositive) from the
 * impulse-proportional law: dm/dt = -m_prop,total * F(t) / I_curve. Zero
 * outside the burn interval. This differentiates getMotorMassAt exactly on
 * the unsaturated interior (the denominator IS the curve integral).
 */
export function getMotorMassFlowAt(motor: MotorSpec, t: number): number {
  if (!Number.isFinite(t)) throw new Error('motor query: time must be finite');
  if (!(t >= 0) || t >= motor.burnTime) return 0;
  // getMotorImpulseTotal throws on degenerate curves: no silent linear rate.
  const total = getMotorImpulseTotal(motor);
  return -motor.propellantMass * getMotorThrustAt(motor, t) / total;
}

/**
 * Current motor mass and propellant remaining at time t (impulse-
 * proportional depletion on the curve integral: m_prop(t) = m_prop,total *
 * (1 - I(t)/I_curve)). Because I(BURN) == I_curve by construction, depletion
 * reaches exactly zero at burnout; the min/max guard is provably inactive
 * for validated curves (delivered/total stays in [0, 1]) and exists only
 * against floating-point overshoot at the boundary.
 */
export function getMotorMassAt(motor: MotorSpec, t: number): { currentMass: number; propellantRemaining: number } {
  if (!Number.isFinite(t)) throw new Error('motor query: time must be finite');
  if (t <= 0) {
    return { currentMass: motor.totalMass, propellantRemaining: motor.propellantMass };
  }
  if (t >= motor.burnTime) {
    return { currentMass: motor.dryMass, propellantRemaining: 0 };
  }

  const total = getMotorImpulseTotal(motor);
  // Curve-authoritative by construction: I(BURN) == total, so the interior
  // fraction reaches exactly zero at burnout with no clamp engagement.
  const delivered = integrateThrustCurve(motor, t);
  const propellantRemaining = motor.propellantMass * Math.min(1, Math.max(0, 1 - delivered / total));
  const currentMass = motor.dryMass + propellantRemaining;

  return { currentMass, propellantRemaining };
}
