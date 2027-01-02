/**
 * Astraea 6-DOF (Six Degrees of Freedom) Numerical Trajectory Engine
 *
 * Implements rigid body dynamics in 3D space:
 * - 3 Translational DOF: Position r = [x, y, z]^T, Velocity v = [u, v, w]^T
 * - 3 Rotational DOF: Attitude Quaternion q = [q0, q1, q2, q3]^T, Angular Velocity omega = [p, q, r]^T
 *
 * Solves coupled Euler-Poinsot rotational dynamics and Newton-Euler translational equations:
 * - Atmospheric wind vectors and altitude shear
 * - Angle of attack (alpha) and sideslip (beta)
 * - Aerodynamic restoring moments (pitch/yaw weathercocking)
 * - Pitch/yaw/roll aerodynamic damping moments
 * - Roll spin induced by fin cant
 * - Dynamic motor plume base drag coupling during burn
 * - 3D launch rail guidance with elevation and azimuth vectors
 * - 3D landing coordinates and parachute drift
 */

import { RocketVehicle } from '../core/types';
import { MotorSpec, getMotorMassAt, validateMotorSpec } from '../propulsion/motorDatabase';
import { aggregateVehicleMass } from '../core/mass';
import { computeFlightLoads, flightAtmosphere, prepareVehicle, StageKinematicState, FlightLoadsDetail } from '../dynamics/loads';
import { integrateRigidAdaptive, denseOutputAt, normalizeQuaternion as normQ, simOmegaToKernel, kernelOmegaToSim, Vec3, LoadsAt, RigidState, StageValidity, AdaptiveDenseStep, AdaptiveResult } from '../dynamics/rigidBody';
import { detectEvents, EventState, NEWTON_EVENT_STATE, AstraeaEvent, EventSamplePair } from '../dynamics/events';

export interface Vector3D {
  x: number; // East (m)
  y: number; // North (m)
  z: number; // Up / Altitude AGL (m)
}

export interface Quaternion {
  w: number;
  x: number;
  y: number;
  z: number;
}

export interface SixDofTelemetryPoint {
  time: number;             // seconds
  /** Optional physical stage marker for a staged run, e.g. B or S. */
  stage?: string;
  /** Seconds since the active stage was installed, matching the engine dump's Stage Time. */
  stageTime?: number;
  /** Seconds relative to active-stage ignition, negative during ignition delay. */
  motorTime?: number;
  position: Vector3D;       // East, North, Up (m)
  velocity: Vector3D;       // navigation-frame GROUND velocity (m/s, includes wind advection)
  speed: number;            // AIRSPEED magnitude, |v_air| (m/s) — not |velocity|
  mach: number;
  altitude: number;         // z coordinate (m AGL)
  acceleration: number;     // scalar m/s^2
  angularVelocity: { p: number; q: number; r: number }; // roll, pitch, yaw rates (rad/s)
  angleOfAttackDeg: number; // total incidence angle (degrees)
  q: { w: number; x: number; y: number; z: number }; // canonical body-to-nav attitude (unit quaternion)
  pitchDeg: number;         // nose elevation, Rz*Rx*Ry presentation (degrees, nonauthoritative; q is canonical)
  rollDeg: number;          // right-handed spin about +Y (degrees, nonauthoritative; q is canonical)
  yawDeg: number;           // right-handed rotation about +Z, -azimuth (degrees, nonauthoritative; q is canonical)
  drag: number;             // Newtons
  thrust: number;           // Newtons
  mass: number;             // kg
  dynamicPressure: number;  // Pa
}
// NOTE (audit §8/§10): nonterminal telemetry points are NONCANONICAL display
// data (rounded scalars, presentation Euler angles). Canonical records are
// the full-precision terminal point, the per-point unit quaternion `q`, and
// the result-level metrics/duration/mass.

/** Explicit model/datums manifest for a production run (audit §10). */
export interface SixDofRunManifest {
  frames: string;            // navigation/body frame and origin conventions
  ground: string;            // terrain model
  atmosphere: string;        // atmosphere model
  depletion: string;         // propellant depletion law
  railContact: string;       // rail constraint model
  recovery: string;          // recovery model and declared simplifications
  unsupportedHandling: string; // how out-of-domain segments are treated
  unsupportedScope: string[];  // explicitly excluded capabilities
}

export interface SixDofEvent {
  time: number;
  name: string;
  altitude: number;
  velocity: number;
  description: string;
}

export interface BoosterPoint {
  time: number;
  x: number;
  y: number;
  altitude: number;
  speed: number;
}

export interface TerrainGrid {
  originXM: number;
  originYM: number;
  dxM: number;
  dyM: number;
  nx: number;
  ny: number;
  heightsM: number[];
}

export interface BoosterTrajectory {
  separationTime: number;
  separationAltitude: number;
  apogeeAltitude: number;
  apogeeTime: number;
  landingPosition: Vector3D;
  landingDistance: number;
  landingVelocity: number;
  impactTime: number;
  descentTime: number;
  boosterMass: number;
  hasRecovery: boolean;
  terminated: boolean;
  landingElevationRelM?: number;
  landingTerrainSlopeDeg?: number;
  points: BoosterPoint[];
}

export interface SixDofSimulationResult {
  apogeeAltitude: number;         // meters AGL
  apogeeTime: number;             // seconds
  apogeePosition: Vector3D;       // coordinates at apogee
  maxVelocity: number;           // m/s
  maxMach: number;
  maxAccelerationG: number;       // G's
  burnoutAltitude: number;
  burnoutVelocity: number;
  burnoutTime: number;
  railExitVelocity: number;       // m/s
  isRailExitSafe: boolean;        // >= 15 m/s
  weathercockAngleDeg: number;    // total air-relative incidence at rail exit (deg) — not a measured turn into wind
  landingPosition: Vector3D;      // touchdown coordinates (m)
  landingDistance: number;        // total lateral drift from launch pad (m)
  landingVelocity: number;        // total ground speed at touchdown, drift included (m/s)
  landingDescentRate?: number;    // downward component at touchdown (m/s); absent on older results
  landingKineticEnergy: number;   // Joules
  isLandingSafe: boolean;         // <= 20 J kinetic energy safety gate
  isLandingVelocitySafe: boolean; // <= 6.0 m/s descent rate at touchdown
  terminated: boolean;            // true only on actual ground touchdown
  terminationReason: 'touchdown' | 'timeout'; // how the loop ended (throws propagate)
  touchdownNominal: boolean;      // touchdown sequenced after apogee (abnormal impact => false)
  unsupportedHandling: 'continue-and-mark-UNKNOWN'; // classified-domain continuation; undefined normal-force CP throws before result
  runManifest: SixDofRunManifest; // explicit model/datums/scope manifest (audit §10)
  landingMass: number;            // actual retained mass at landing (kg)
  flightDuration: number;         // seconds
  validity: FlightValidity;       // contract §7 exclusive four-state
  enveloped: boolean;             // within Mach ∈ [0,4] & α ≤ 30° envelope
  offNominalExcursion: boolean;   // any committed free-flight stage left VALID (drives UNKNOWN with enveloped badge coexistence resolved)
  /** Why, when and how far the flight left the model's range (Rust engine only; absent when it never did). */
  envelopeExcursion?: EnvelopeExcursion;
  events: SixDofEvent[];
  telemetry: SixDofTelemetryPoint[];
  /** Optional raw reporting output from the Rust invocation, never computed here. */
  momentArmHistory?: import('../application/momentArmHistory').MomentArmHistory;
  /** Upper-stage ignition tilt-lockout state (present on staged runs with maxIgnitionTiltDeg). */
  ignitionLockedOut?: boolean;
  /** Measured zenith tilt angle at scheduled upper-stage ignition (deg). */
  ignitionTiltDeg?: number;
  /** Reason string when upper-stage ignition was locked out. */
  lockoutReason?: string;
  /** Post-separation trajectory of the jettisoned booster stage (multi-stage flights only). */
  boosterTrajectory?: BoosterTrajectory;
  /** Effective rail guidance length after subtracting upper rail button offset (m). */
  effectiveRailLengthM?: number;
  /** Local terrain elevation at touchdown relative to launch pad (m). */
  landingElevationRelM?: number;
  /** Local terrain slope at touchdown (deg). */
  landingTerrainSlopeDeg?: number;
  /** Screening Knacke peak drogue opening shock force (N; Engineering model). */
  drogueOpeningShockN?: number;
  /** Screening Knacke peak main canopy opening shock force (N; Engineering model). */
  mainOpeningShockN?: number;
}

export interface EnvelopeExcursion {
  /** `alpha_15_to_30`, `alpha_gt_30`, `mach_gt_ceiling`, `altitude_rarefied`, `canopy_extrapolated` or `other_excursion`. */
  reason: string;
  /** Flight phase it began in: rail, powered, coast, drogue or main. */
  phase: string;
  durationS: number;
  peakQPa: number;
  peakAlphaDeg: number;
  peakMach: number;
}

export type FlightValidity = 'PASS' | 'FAIL' | 'UNKNOWN' | 'NOT_APPLICABLE';

/**
 * Committed-root prerequisite evaluation (production event policy, Round-16
 * audit §6.2): whether the named transition's crossing predicate holds AT a
 * reconstructed root state. Chord-time simultaneity is never proof of
 * physical simultaneity — every applied tie must pass this check at the root
 * it is applied at. MOTOR_BURNOUT is time-based and handled by the caller.
 */
export function eventCrossedAtRoot(
  name: AstraeaEvent,
  root: RigidState,
  rail: { x: number; y: number; z: number },
  railLength: number,
  mainDeployAlt: number
): boolean {
  switch (name) {
    case 'RAIL_EXIT':
      return root.r.x * rail.x + root.r.y * rail.y + root.r.z * rail.z >= railLength;
    case 'APOGEE_DROGUE':
      return root.v.z <= 0;
    case 'MAIN_DEPLOY':
      return root.r.z <= mainDeployAlt;
    case 'TOUCHDOWN':
      return root.r.z <= 0;
    default:
      return false;
  }
}

/**
 * Root-order candidate selection (production event policy, audit Round-18
 * §7.2): general minimum over driver-assigned effective service times. The
 * driver assigns: prerequisite-free events their refined root; fresh
 * dependents max(refined, chord) (causal deferral); degenerate roots the
 * base time; already-satisfied-at-base dependents +∞ (they attach to chord
 * ties served at a committed root, so a deferred MAIN can never outrun its
 * own APOGEE). Minimum wins; near ties within 1e-9 s break by FSM priority,
 * then index (approximate priority ties, not exact-timestamp equality).
 * Returns the index into `names` to serve explicitly.
 */
export function selectNextCandidate(
  names: readonly AstraeaEvent[],
  selTimes: readonly number[]
): number {
  const PRIORITY: Record<AstraeaEvent, number> = {
    NONE: 5, RAIL_EXIT: 0, MOTOR_BURNOUT: 1, APOGEE_DROGUE: 2, MAIN_DEPLOY: 3, TOUCHDOWN: 4,
  };
  let best = 0;
  let bestKey = selTimes[0];
  for (let i = 1; i < names.length; i++) {
    const key = selTimes[i];
    if (key < bestKey - 1e-9 || (Math.abs(key - bestKey) <= 1e-9 && PRIORITY[names[i]] < PRIORITY[names[best]])) {
      best = i;
      bestKey = key;
    }
  }
  return best;
}
export function selectedPrereqsMet(name: AstraeaEvent, bEv: EventState): boolean {
  switch (name) {
    case 'RAIL_EXIT':
    case 'MOTOR_BURNOUT':
      return true;
    case 'APOGEE_DROGUE':
      return bEv.hasLeftRail && bEv.hasBurnedOut;
    case 'MAIN_DEPLOY':
    case 'TOUCHDOWN':
      return bEv.isApogeeReached;
    default:
      return false;
  }
}

/**
 * Projected base-contact policy (production rail policy, Round-16 audit
 * §6.5): clamp a rail-bound state against the launch stop. Zero force alone
 * leaves inward velocity integrating into penetration — position projects to
 * the stop plane and inward along-rail velocity is removed.
 */
export function clampRailBaseContact(
  pos: { x: number; y: number; z: number },
  vel: { x: number; y: number; z: number },
  rail: { x: number; y: number; z: number }
): void {
  const s = pos.x * rail.x + pos.y * rail.y + pos.z * rail.z;
  if (s < 0) {
    pos.x -= rail.x * s;
    pos.y -= rail.y * s;
    pos.z -= rail.z * s;
    const vAlong = vel.x * rail.x + vel.y * rail.y + vel.z * rail.z;
    if (vAlong < 0) {
      vel.x -= rail.x * vAlong;
      vel.y -= rail.y * vAlong;
      vel.z -= rail.z * vAlong;
    }
  }
}
/**
 * Declared launch-rail elevation domain, degrees from horizontal. The kernel
 * rejects values outside it; the Monte Carlo sampler folds into the same
 * bounds, so the two definitions cannot drift.
 */
export const RAIL_ELEVATION_MIN_DEG = 70;
export const RAIL_ELEVATION_MAX_DEG = 90;

export interface SixDofOptions {
  railLength?: number;            // meters (default 3.0m)
  railElevationDeg?: number;      // degrees from horizontal (default 85 deg, 90 = vertical)
  railAzimuthDeg?: number;        // degrees from North (default 0 deg = North)
  launchAltitudeASL?: number;     // meters above sea level
  windSpeedSurface?: number;      // m/s at ground level (default 3.0 m/s)
  windAzimuthDeg?: number;        // direction wind is coming from (degrees from North)
  mainDeployAltitudeAGL?: number; // meters AGL
  /** Delay between physical apogee and drogue parachute deployment, s (default 0). */
  drogueDeployDelayS?: number;
  timeStep?: number;              // seconds (default 0.01s)
  finCantAngleDeg?: number;       // fin cant angle for spin stabilization (degrees, default 0)
  /**
   * Airframe axial-drag multiplier (default 1.0: model curves unchanged).
   * Applies a field calibration learned from flight data (e.g. coast-phase
   * `calibrateCd`) to the airframe branch only — never to the declared canopy
   * drag constants. Must be a positive finite number when provided.
   */
  dragCdScale?: number;
  /**
   * Launch-site air temperature, °C. Absent keeps the product ISA-1976
   * atmosphere; present selects the site-anchored column. Derived from
   * `vehicle.launchSite.temperatureC`, never chosen by a caller.
   */
  launchSiteTemperatureC?: number;
  /**
   * Nozzle exit diameter for the in-flight back-pressure term, metres. Absent =
   * no term; derived from `vehicle.nozzleExitDiameter` only when the vehicle
   * opts in with `nozzleBackPressureThrust`.
   */
  nozzleExitDiameter?: number;
  /**
   * Measured atmosphere column `[altitude m ASL, pressure Pa, temperature K]`
   * (e.g. a radiosonde sounding for the launch). Absent keeps every other path
   * exactly; present replaces the flight air. The first knot must be at or
   * below the launch site. Research input: no UI sets it yet.
   */
  atmosphereTable?: Array<[number, number, number]>;
  /**
   * Layered wind `[altitude m ASL, speed m/s, direction FROM deg]` flown at
   * every altitude by the Rust engine (the TS oracle does not model it).
   * Absent keeps the surface power-law wind.
   */
  windTable?: Array<[number, number, number]>;
  /**
   * Axial-drag source for this flight. Absent keeps the legacy tables; the only
   * supported value is `'calibrated'` (derived from `vehicle.flightDragSource`).
   */
  flightDragSource?: string;
  /** Static-test reference ambient pressure (Pa) for back-pressure thrust correction (default 101325 Pa). */
  thrustReferencePressurePa?: number;
  /** Distance from rocket aft end to upper/forward rail button (m, default 0). */
  upperRailButtonOffsetM?: number;
  /** Enable tumbling-airframe broadside drag under distinct dual-deploy drogues (default true). */
  enableDrogueTumbleDrag?: boolean;
  /** Optional explicit main canopy inflation duration (s). */
  mainInflationTimeS?: number;
  /** Opt-in Knacke main canopy opening inflation ramp (t_f = clamp(4*D/V, 0.4, 3.5) s). */
  enableCanopyInflation?: boolean;
  /** Opt-in inverse-square altitude gravity g(h). */
  enableGeodeticHighAlt?: boolean;
  /** Optional launch-site geodetic latitude (deg, [-90, 90]) for ENU Coriolis & g(h). */
  launchLatitudeDeg?: number;
  /** Optional local 3D DEM heightgrid for terrain-surface touchdown z_ground(x, y). */
  terrainGrid?: TerrainGrid;
}

/** One physical stage in a continuous, state-carrying flight. */
export interface SixDofFlightStage {
  /** Engine-facing stage marker, usually 'B' or 'S'. */
  stage: string;
  /** Stage dry-mass vehicle. The launch mass is dry vehicle plus motor wet mass. */
  vehicle: RocketVehicle;
  motor: MotorSpec;
  /** Delay from this stage's start to its motor time origin. */
  ignitionDelayS: number;
  /** Delay after this stage's burnout before handing state to the following stage. */
  separationDelayS: number;
  /** Source-derived solver interval between motor burnout and stage handoff. */
  handoffRunoutS?: number;
}

/**
 * Normalizes a quaternion to prevent numerical drift (production kernel).
 */
const normalizeQuaternion = normQ;

/**
 * Converts quaternion to rotation matrix R (body to world)
 * Body frame convention:
 * +Y_b = longitudinal nose-pointing axis
 * +X_b = lateral pitch axis (along fin 1)
 * +Z_b = lateral yaw axis
 */

/**
 * Rotates a 3D vector from body frame to world frame: v_world = R * v_body
 */

/**
 * Rotates a 3D vector from world frame to body frame: v_body = R^T * v_world
 */

/**
 * Split-gauge threshold for the presentation extraction: both `atan2` pairs
 * have magnitude |cos(pitch)|, so inside this band the roll/yaw split is a
 * gauge (gimbal lock). This is a roundoff-level branch (~5.7e-7 deg from
 * vertical), not a display tolerance.
 */
const EULER_LOCK_COS_EPS = 1e-8;

/**
 * Converts the body-to-navigation attitude quaternion to presentation Euler
 * angles (degrees). Convention: `R_NB = Rz(yaw) * Rx(pitch) * Ry(roll)`
 * (intrinsic yaw -> pitch -> roll), so pitch is the nose elevation, roll the
 * right-handed spin about the longitudinal +Y, and yaw the right-handed
 * rotation about +Z (a launch azimuth `a` reads `yaw = -a`).
 *
 * `q` and `-q` return the same angles. At |pitch| = 90 the roll/yaw split is
 * indeterminate: roll is pinned to 0, pitch snapped to +/-90, and yaw carries
 * the combined z-rotation so the triple still reconstructs R. The triple is
 * nonauthoritative presentation data; `q` remains canonical.
 */
export function quaternionToEulerDeg(q: Quaternion): { pitchDeg: number; rollDeg: number; yawDeg: number } {
  const { w, x, y, z } = q;
  const sinPitch = 2 * (w * x + y * z);
  const sinRoll = 2 * (w * y - z * x);
  const cosPair = Math.hypot(sinRoll, 1 - 2 * (x * x + y * y));

  let pitchRad: number;
  let rollRad: number;
  let yawRad: number;
  if (cosPair <= EULER_LOCK_COS_EPS) {
    const sign = sinPitch < 0 ? -1 : 1;
    pitchRad = sign * (Math.PI / 2);
    rollRad = 0;
    yawRad = sign * Math.atan2(2 * (w * y + z * x), 1 - 2 * (y * y + z * z));
  } else {
    pitchRad = Math.abs(sinPitch) >= 1 ? Math.sign(sinPitch) * (Math.PI / 2) : Math.asin(sinPitch);
    rollRad = Math.atan2(sinRoll, 1 - 2 * (x * x + y * y));
    yawRad = Math.atan2(2 * (w * z - x * y), 1 - 2 * (x * x + z * z));
  }

  return {
    pitchDeg: pitchRad * (180 / Math.PI),
    rollDeg: rollRad * (180 / Math.PI),
    yawDeg: yawRad * (180 / Math.PI),
  };
}


/**
 * Runs full 6-DOF numerical flight trajectory simulation
 */
export function simulate6DofFlight(
  vehicle: RocketVehicle,
  motor: MotorSpec,
  options: SixDofOptions = {}
): SixDofSimulationResult {
  return simulate6DofStages([{
    stage: 'S',
    vehicle,
    motor,
    ignitionDelayS: 0,
    separationDelayS: 0,
  }], options);
}

/**
 * Simulate sequential stages as one trajectory. At each handoff the complete
 * rigid state and global clock are preserved while only stage mass, aero,
 * motor, and motor-local time change.
 */
export function simulate6DofStages(
  stages: readonly SixDofFlightStage[],
  options: SixDofOptions = {},
): SixDofSimulationResult {
  if (stages.length === 0) throw new Error('simulate6DofStages: at least one stage is required');
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i];
    if (!stage.stage.trim()) throw new Error(`simulate6DofStages: stage ${i} marker must not be empty`);
    for (const [name, value] of [
      ['ignitionDelayS', stage.ignitionDelayS],
      ['separationDelayS', stage.separationDelayS],
      ['handoffRunoutS', stage.handoffRunoutS ?? 0],
    ] as const) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`simulate6DofStages: stage ${stage.stage} ${name} must be a nonnegative finite number (got ${value})`);
      }
    }
  }
  return simulateFlightStages(stages, options);
}

function simulateFlightStages(
  stages: readonly SixDofFlightStage[],
  options: SixDofOptions,
): SixDofSimulationResult {
  let stageIndex = 0;
  let stageStartedAt = 0;
  let activeStage = stages[stageIndex];
  let vehicle = activeStage.vehicle;
  let motor = activeStage.motor;
  const stageMotorTime = (globalTime: number): number => globalTime - stageStartedAt - activeStage.ignitionDelayS;
  const stageBurnoutTime = (): number => stageStartedAt + activeStage.ignitionDelayS + activeStage.motor.burnTime;
  const stageHandoffTime = (): number => stageBurnoutTime() + activeStage.separationDelayS + (activeStage.handoffRunoutS ?? 0);
  // Time-tabulated thrust breakpoints in the global clock. The stage-local
  // curve is validated (strictly increasing, endpoints at 0/burnTime); the
  // offset preserves order and the sort/dedup makes the cut list exact and
  // deterministic for the active stage. State-tabulated Mach/atmosphere/wind
  // breakpoints are not time-schedulable and are not cut here.
  const cutKnotsForStage = (): number[] => {
    const offset = stageStartedAt + activeStage.ignitionDelayS;
    const knots = activeStage.motor.thrustCurve
      .map((p) => p.time)
      .concat(activeStage.motor.burnTime)
      .filter((t) => Number.isFinite(t))
      .map((t) => offset + t)
      .sort((a, b) => a - b);
    return knots.filter((t, i) => i === 0 || t !== knots[i - 1]);
  };
  // Fail-closed entry validation (audit §6.3/Round-17): every discrete
  // simulation input is validated BEFORE any fallback or clamp. The rail
  // elevation domain [70°, 90°] is declared — out-of-domain values throw
  // rather than clamping silently (infinite elevation previously became 90°).
  for (const stage of stages) validateMotorSpec(stage.motor);
  const finiteOpt = (v: number | undefined, fallback: number, name: string): number => {
    const out = v ?? fallback;
    if (!Number.isFinite(out)) throw new Error(`simulate6DofFlight: option ${name} must be finite (got ${v})`);
    return out;
  };
  const railLength = finiteOpt(options.railLength, 3.0, 'railLength');
  if (!(railLength > 0)) throw new Error(`simulate6DofFlight: railLength must be positive (got ${railLength})`);
  const railElevationDeg = finiteOpt(options.railElevationDeg, 85.0, 'railElevationDeg');
  if (railElevationDeg < RAIL_ELEVATION_MIN_DEG || railElevationDeg > RAIL_ELEVATION_MAX_DEG) {
    throw new Error(`simulate6DofFlight: railElevationDeg ${railElevationDeg}° is outside the declared launch-rail domain [70°, 90°]`);
  }
  const railAzimuthDeg = finiteOpt(options.railAzimuthDeg, 0.0, 'railAzimuthDeg');
  // The optional flight-physics inputs are implemented only by the shipped
  // WebAssembly engine (crates/astraea-core). The oracle must fail closed
  // instead of silently ignoring an option a caller believed it had set.
  for (const key of ['launchSiteTemperatureC', 'nozzleExitDiameter', 'flightDragSource'] as const) {
    if (options[key] !== undefined) {
      throw new Error(
        `simulate6DofFlight: ${key} is not implemented by the TypeScript oracle; ` +
          'the shipped WebAssembly engine is the only flight path',
      );
    }
  }
  const launchAltitudeASL = finiteOpt(options.launchAltitudeASL, 0.0, 'launchAltitudeASL');
  const windSpeedSurface = finiteOpt(options.windSpeedSurface, 3.0, 'windSpeedSurface');
  if (!(windSpeedSurface >= 0)) throw new Error(`simulate6DofFlight: windSpeedSurface must be nonnegative (got ${windSpeedSurface})`);
  const windAzimuthDeg = finiteOpt(options.windAzimuthDeg, 90.0, 'windAzimuthDeg');
  const mainDeployAlt = finiteOpt(options.mainDeployAltitudeAGL, 250.0, 'mainDeployAltitudeAGL');
  if (!(mainDeployAlt > 0)) throw new Error(`simulate6DofFlight: mainDeployAltitudeAGL must be positive (got ${mainDeployAlt})`);
  const dt = finiteOpt(options.timeStep, 0.01, 'timeStep');
  // Documented resolution floor (audit §3.4): sub-microsecond macro steps
  // cannot bracket-resolve, so they throw at entry instead of skipping spans
  // with stale checkpoints.
  if (!(dt >= 1e-6)) throw new Error(`simulate6DofFlight: timeStep must be at least 1e-6 s (got ${dt})`);
  const finCantRad = (finiteOpt(options.finCantAngleDeg, 0.0, 'finCantAngleDeg') * Math.PI) / 180;
  // Field calibration for the airframe axial drag (default: unchanged curves).
  const dragCdScale = options.dragCdScale === undefined ? 1.0 : options.dragCdScale;
  if (!Number.isFinite(dragCdScale) || !(dragCdScale > 0)) {
    throw new Error(`simulate6DofFlight: dragCdScale must be a positive finite number (got ${options.dragCdScale})`);
  }
  // Mass & Geometry: exact dry mass (audit §5.5 — the 0.01 kg floor made
  // terminal telemetry mass disagree with landingMass for light vehicles).
  // aggregateVehicleMass and prepareVehicle throw on invalid geometry.
  let massRollup = aggregateVehicleMass(vehicle);
  if (!(massRollup.totalMass > 0)) {
    throw new Error(`simulate6DofFlight: vehicle dry mass must be positive (got ${massRollup.totalMass})`);
  }
  let vehicleDryMass = massRollup.totalMass;

  // Production loads assembly (NORMATIVE, Gate 1r): the inline duplicate was
  // moved to src/dynamics/loads.ts. prepareVehicle caches geometry; the loads
  // assembly below (loadsAtStage) delegates to the production computeFlightLoads.
  let pv = prepareVehicle(vehicle, motor);

  // 1. Initial State along Launch Rail
  // Rail unit vector in world coordinates (ENU with Up = +Z: East = +X, North = +Y)
  const elRad = (railElevationDeg * Math.PI) / 180;
  const azRad = (railAzimuthDeg * Math.PI) / 180;

  // ENU rail vector: x=East, y=North, z=Up
  const railVector: Vector3D = {
    x: Math.cos(elRad) * Math.sin(azRad),
    y: Math.cos(elRad) * Math.cos(azRad),
    z: Math.sin(elRad),
  };

  // Initial quaternion: align rocket longitudinal axis (+Y_body) with rail vector
  // Using rotation from [0, 1, 0] to railVector
  const dotY = railVector.y; // dot with [0, 1, 0]
  let initialQ: Quaternion = { w: 1, x: 0, y: 0, z: 0 };

  if (dotY < 0.9999) {
    // Rotation axis = [0, 1, 0] x railVector = [railVector.z, 0, -railVector.x]
    const rotAxis = { x: railVector.z, y: 0, z: -railVector.x };
    const axisLen = Math.sqrt(rotAxis.x * rotAxis.x + rotAxis.z * rotAxis.z);
    if (axisLen > 1e-6) {
      const angle = Math.acos(Math.max(-1, Math.min(1, dotY)));
      const sinHalf = Math.sin(angle / 2);
      initialQ = {
        w: Math.cos(angle / 2),
        x: (rotAxis.x / axisLen) * sinHalf,
        y: 0,
        z: (rotAxis.z / axisLen) * sinHalf,
      };
    }
  }

  // State Variables
  let t = 0;
  let pos: Vector3D = { x: 0, y: 0, z: 0 };
  let vel: Vector3D = { x: 0, y: 0, z: 0 }; // world frame
  let q: Quaternion = normalizeQuaternion(initialQ);
  let omega = { p: 0, q: 0, r: 0 }; // body frame angular velocity (rad/s)

  // Tracking metrics
  let maxAltitude = 0;
  let maxSpeed = 0;
  let maxMach = 0;
  let maxAlphaDeg = 0;
  let maxAccel = 0;
  let apogeeTime = 0;
  let apogeePos: Vector3D = { x: 0, y: 0, z: 0 };

  let railExitVel = 0;
  let hasLeftRail = false;
  let weathercockAngleDeg = 0;

  let burnoutAlt = 0;
  let burnoutVel = 0;

  let isApogeeReached = false;
  let isDrogueDeployed = false;
  let isMainDeployed = false;
  let eventState: EventState = { ...NEWTON_EVENT_STATE };
  // Previous-tick kinematic sample for root-localized crossing detection
  let prevSample = {
    t: 0,
    altitudeAlongRail: 0,
    verticalVelocity: 0,
    altitude: 0,
  };
  // FULL rigid-state checkpoint at prevSample.t (round-13 audit 3.7): the
  // restart engine re-integrates from this state to reconstruct the root
  // state at a localized crossing, so a transition (rail off, recovery
  // deployed, touchdown) is applied AT its crossing rather than one step late.
  let prevFullState: RigidState = {
    r: { x: 0, y: 0, z: 0 },
    v: { x: 0, y: 0, z: 0 },
    q: { ...initialQ },
    w: { x: 0, y: 0, z: 0 },
  };
  // FSM state at the bracket base (before the current bracket's transitions).
  let prevEventState: EventState = { ...NEWTON_EVENT_STATE };

  const telemetry: SixDofTelemetryPoint[] = [];
  const events: SixDofEvent[] = [];

  events.push({
    time: 0,
    name: 'Ignition & Rail Guidance',
    altitude: 0,
    velocity: 0,
    description: `Motor ${motor.designation} ignited at ${(railElevationDeg).toFixed(1)}° rail elevation. Liftoff mass: ${(vehicleDryMass + motor.totalMass).toFixed(2)} kg.`,
  });

  const maxSimTime = 3600.0; // 1 h max (mirrors the engine; was 300 s)

  // Shared loads configuration (macro evaluations and the stage RHS).
  let flightCfg = {
    vehicle,
    motor,
    launchAltitudeASL,
    windSpeedSurface,
    windAzimuthDeg,
    finCantRad,
    dragCdScale,
  };

  // Committed-segment validity (Round-17 transactional protocol, audit §7.2):
  // the kernel reports worst validity per ACCEPTED step; the driver folds
  // those reports — plus committed point evaluations (macro, touchdown,
  // rail-exit) — into these flags. Rejected trials, speculative
  // reconstructions, and superseded bracket suffixes never touch them: a
  // transition at τ rolls flags back to the bracket-base snapshot and
  // re-records exactly the committed [bT, τ] prefix.
  let sawUnsupportedLoad = false;
  let sawExtrapolatedLoad = false;
  const recordCommitted = (vs: readonly StageValidity[]): void => {
    for (const v of vs) {
      if (v === 'UNSUPPORTED') sawUnsupportedLoad = true;
      else if (v === 'EXTRAPOLATED') sawExtrapolatedLoad = true;
    }
  };
  const recordSingle = (v: StageValidity): void => {
    if (v === 'UNSUPPORTED') sawUnsupportedLoad = true;
    else if (v === 'EXTRAPOLATED') sawExtrapolatedLoad = true;
  };
  /**
   * Fold exactly the committed [bT, τ] prefix of a probe's accepted-step
   * trace (audit Round-18 §6.1/§6.3). Conservative straddler policy: the
   * accepted step containing τ started pre-transition, so it is included;
   * steps starting at/after τ are superseded and excluded. State and validity
   * bind to the same probe path — no re-integration, no rollback snapshots.
   */
  const foldCommittedPrefix = (
    probe: { dense: readonly AdaptiveDenseStep[]; committedValidity: readonly StageValidity[] },
    tau: number
  ): void => {
    for (let i = 0; i < probe.dense.length; i++) {
      if (probe.dense[i].t0 >= tau) break;
      recordSingle(probe.committedValidity[i]);
    }
  };

  // Adaptive stage-RHS: recompute full loads at every Dormand-Prince stage
  // from that stage's state and time. Reads the LIVE event/recovery flags, so
  // a restart integrates the remainder under post-transition dynamics. Before
  // rail exit the rail constraint is a UNILATERAL base contact: thrust minus
  // gravity and drag is projected SIGNED along the rail, so the vehicle may
  // decelerate while sliding, and only the pad contact holds the state.
  // Rail-bound stages scope incidence out of validity (contact dynamics carry
  // transverse loads) but report every other classification. Reports are
  // per-call data folded ONLY for committed spans (see recordCommitted) —
  // this callback never mutates driver flags itself.
  const loadsAtStage: LoadsAt = (tStage, stStage) => {
    const railBound = !eventState.hasLeftRail;
    const flags = { drogueDeployed: isDrogueDeployed, mainDeployed: isMainDeployed };
    const L: FlightLoadsDetail = computeFlightLoads(stageMotorTime(tStage), stStage as StageKinematicState, flags, { ...flightCfg, railBound }, pv);
    if (!eventState.hasLeftRail) {
      const railUnit: Vec3 = { x: railVector.x, y: railVector.y, z: railVector.z };
      const sAlong = stStage.r.x * railUnit.x + stStage.r.y * railUnit.y + stStage.r.z * railUnit.z;
      const vAlong = stStage.v.x * railUnit.x + stStage.v.y * railUnit.y + stStage.v.z * railUnit.z;
      const fdot = L.forceN.x * railUnit.x + L.forceN.y * railUnit.y + L.forceN.z * railUnit.z;
      if (sAlong <= 0 && vAlong <= 0 && fdot <= 0) {
        // Seated against the launch stop with inward velocity and inward
        // force: contact reaction cancels the net force; body moments stay
        // locked. Positive thrust (or outward velocity) releases the vehicle.
        // The active-model report (validity, inertia derivative) is preserved
        // — the kernel must see rail-stage classifications, never a default.
        return {
          forceN: { x: 0, y: 0, z: 0 },
          momentB: { x: 0, y: 0, z: 0 },
          inertiaB: L.inertiaB,
          inertiaDotB: L.inertiaDotB,
          mass: L.mass,
          loadValidity: L.loadValidity,
        };
      }
      return {
        forceN: { x: fdot * railUnit.x, y: fdot * railUnit.y, z: fdot * railUnit.z },
        momentB: { x: 0, y: 0, z: 0 },
        inertiaB: L.inertiaB,
        inertiaDotB: L.inertiaDotB,
        mass: L.mass,
        loadValidity: L.loadValidity,
      };
    }
    return L;
  };

  const adaptiveTolerances = {
    r: 1e-3,
    v: 1e-2,
    q: 1e-5,
    w: 1e-3,
  } as const;

  // Normative production advance: adaptive DP5(4), with dense output for
  // event localization. Fixed RK4 remains only as a benchmark oracle.
  // Every advance folds its ACCEPTED-step validity trace (transactional
  // protocol): the caller decides commitment — speculative reconstructions
  // either fold (committed spans) or drop the trace (refinement duplicates).
  const integrateState = (s: RigidState, t0: number, h: number) =>
    integrateRigidAdaptive(
      s,
      loadsAtStage,
      t0,
      t0 + h,
      adaptiveTolerances,
      Math.min(0.05, h),
      Math.min(0.005, h),
      cutKnotsForStage()
    );
  // No folding helpers live here: the endpoint probe returns its trace, the
  // event-free branch folds it whole, and transitions fold the committed
  // prefix via foldCommittedPrefix. Nothing folds speculatively.

  // Sim-state parts -> kernel rigid state (component conversion, no copies).
  const toKernel = (p: Vector3D, v: Vector3D, qq: Quaternion, om: { p: number; q: number; r: number }): RigidState => ({
    r: { x: p.x, y: p.y, z: p.z },
    v: { x: v.x, y: v.y, z: v.z },
    q: { w: qq.w, x: qq.x, y: qq.y, z: qq.z },
    w: simOmegaToKernel(om),
  });

  // Refine a crossing against the SAME accepted adaptive trajectory. Dense
  // output avoids repeated sub-integrations and preserves pre-transition
  // dynamics exactly until the localized root. The reconstruction is
  // speculative by construction: its accepted-step trace is dropped, never
  // folded (transactional protocol). Reports the bracket MIDPOINT (honest
  // estimator, width 1e-7 s) and separately returns the crossed endpoint so
  // simultaneous-tie checks keep their predicate-consistent semantics.
  const refineCrossing = (
    base: RigidState,
    t0: number,
    t1: number,
    crossed: (s: RigidState) => boolean
  ): { time: number; state: RigidState; crossedState: RigidState } => {
    const tol = 1e-7;
    if (crossed(base)) {
      throw new Error('restart engine: crossing already satisfied at the bracket base');
    }
    const path = integrateState(base, t0, t1 - t0);
    if (!crossed(path.state)) {
      throw new Error('restart engine: crossing not bracketed by the segment end — detector mismatch');
    }
    let a = t0;
    let b = t1;
    while (b - a > tol) {
      const mid = (a + b) / 2;
      if (crossed(denseOutputAt(path.dense, mid))) b = mid;
      else a = mid;
    }
    const mid = (a + b) / 2;
    return {
      time: mid,
      state: denseOutputAt(path.dense, mid),
      crossedState: denseOutputAt(path.dense, b),
    };
  };

  // Crossing predicates per event, evaluated on reconstructed trajectory
  // states (shared by root refinement, root-order competition, and
  // committed-root tie evaluation).
  const crossedFor = (name: AstraeaEvent) =>
    (s: RigidState): boolean => eventCrossedAtRoot(name, s, railVector, railLength, mainDeployAlt);

  // Single FSM transition (one-shot): the driving engine applies events one
  // at a time at their resolved roots, keeping the FSM state in lockstep.
  // The stashed pre-burnout apogee root (pendingApogee*) is the EARLIEST
  // known root across the bracket: a later detection result must never clear
  // a pending root that belongs to an event not yet applied (audit §6.1), and
  // applying APOGEE consumes it. Remainder re-detection repopulates roots
  // discovered later in the bracket. A transition applied at `appliedAt`
  // additionally invalidates carried pending roots in its future (audit
  // §6.3): they were localized under superseded pre-transition dynamics.
  const applyFsmTransition = (prev: EventState, name: AstraeaEvent, fsm: EventState, appliedAt: number): EventState => {
    const keepPrevPending = prev.pendingApogeeTime !== undefined &&
      (fsm.pendingApogeeTime === undefined || prev.pendingApogeeTime <= fsm.pendingApogeeTime);
    const pendingTime = keepPrevPending ? prev.pendingApogeeTime : fsm.pendingApogeeTime;
    const pendingAlt = keepPrevPending ? prev.pendingApogeeAlt : fsm.pendingApogeeAlt;
    const pendingSurvives = pendingTime !== undefined && pendingTime <= appliedAt + 1e-12;
    const s: EventState = {
      ...prev,
      pendingApogeeTime: pendingSurvives ? pendingTime : undefined,
      pendingApogeeAlt: pendingSurvives ? pendingAlt : undefined,
    };
    switch (name) {
      case 'RAIL_EXIT': s.hasLeftRail = true; break;
      case 'MOTOR_BURNOUT': s.hasBurnedOut = true; break;
      case 'APOGEE_DROGUE':
        s.isApogeeReached = true;
        s.pendingApogeeTime = undefined;
        s.pendingApogeeAlt = undefined;
        break;
      case 'MAIN_DEPLOY': s.isMainDeployed = true; break;
      case 'TOUCHDOWN': s.touchedDown = true; break;
      default: break;
    }
    return s;
  };

  // Event side-effects at the RECONSTRUCTED root state (round-13 audit 3.7):
  // metrics (velocity/altitude at the crossing) and recovery flags are taken
  // from the root state — never from a tick that arrived one step late, and
  // never carrying a post-crossing overshoot.
  const applyEvent = (name: AstraeaEvent, timeOf: number, root: RigidState, peak?: { time: number; alt: number; pos: { x: number; y: number; z: number } } | null, freshPeak?: boolean): void => {
    switch (name) {
      case 'RAIL_EXIT': {
        hasLeftRail = true;
        const scalarSpeed = Math.sqrt(root.v.x * root.v.x + root.v.y * root.v.y + root.v.z * root.v.z);
        railExitVel = scalarSpeed;
        // Initial crosswind weathercocking: production TOTAL incidence at
        // the reconstructed crossing state (rail-aligned body, wind
        // impinging). Crosswind at rail exit lies in the yaw plane, so the
        // pitch-only alphaDeg would miss it — total incidence covers any plane.
        // Departure-instant classification is free-flight (audit §6.2): the
        // rail constraint ends at the root, so incidence is live here.
        const exitLoads = computeFlightLoads(stageMotorTime(timeOf), root as StageKinematicState, { drogueDeployed: isDrogueDeployed, mainDeployed: isMainDeployed }, { ...flightCfg, railBound: false }, pv);
        recordSingle(exitLoads.loadValidity);
        weathercockAngleDeg = exitLoads.kinematics.alphaTotalDeg;
        events.push({
          time: timeOf,
          name: 'Launch Rail Departure',
          altitude: root.r.z,
          velocity: scalarSpeed,
          description: `Exited ${railLength.toFixed(1)}m launch rail at ${scalarSpeed.toFixed(1)} m/s (safe threshold >= 15 m/s). Total air-relative incidence at rail exit: ${weathercockAngleDeg.toFixed(1)}°.`,
        });
        break;
      }
      case 'MOTOR_BURNOUT': {
        burnoutAlt = root.r.z;
        burnoutVel = Math.sqrt(root.v.x * root.v.x + root.v.y * root.v.y + root.v.z * root.v.z);
        const atmo = flightAtmosphere(flightCfg, root.r.z);
        events.push({
          time: timeOf,
          name: 'Motor Burnout',
          altitude: root.r.z,
          velocity: burnoutVel,
          description: `Motor burnout at ${root.r.z.toFixed(0)}m AGL. Burnout velocity: ${burnoutVel.toFixed(0)} m/s (Mach ${(burnoutVel / atmo.speedOfSound).toFixed(2)}). Transitioning to unpowered coast.`,
        });
        break;
      }
      case 'APOGEE_DROGUE': {
        isApogeeReached = true;
        // Canonical peak record (audit §7.3/§10): the caller passes the
        // argmax triple for stashed activations (committed samples and fresh
        // roots only — never chord mixing, never activation coordinates) or
        // the physical root triple for fresh ones. Stashed activations update
        // NOTHING: recovery flags change, metrics stand on the argmax triple.
        // The event record labels peak and activation separately.
        if (freshPeak && peak && peak.pos) {
          maxAltitude = peak.alt;
          apogeeTime = peak.time;
          apogeePos = { x: peak.pos.x, y: peak.pos.y, z: peak.pos.z };
        }
        const showAlt = peak?.alt ?? root.r.z;
        const showTime = peak?.time ?? timeOf;
        isDrogueDeployed = true;
        // No rate reset: the drogue's drag acts through the loads assembly
        // at the next stage-RHS evaluation (momentum-conserving; the
        // parachute drag decelerates/rotates the vehicle physically).
        // Deployment event TEXT is gated on an actual drogue canopy
        // (Round-19): a chuteless vehicle still passes apogee and the FSM
        // still transitions, but no event may name a parachute that does not
        // exist on the vehicle. Physics is unchanged — loads.ts already gates
        // recovery drag on hardware (pv.drogue !== undefined).
        if (pv.drogue !== undefined) {
          events.push({
            time: timeOf,
            name: 'Apogee & Drogue Deployment',
            altitude: root.r.z,
            velocity: Math.sqrt(root.v.x * root.v.x + root.v.y * root.v.y + root.v.z * root.v.z),
            description: `Physical peak ${showAlt.toFixed(0)}m (${(showAlt * 3.28084).toFixed(0)} ft) AGL at ${showTime.toFixed(2)}s; recovery activated at ${timeOf.toFixed(2)}s (alt ${root.r.z.toFixed(0)}m). High-speed drogue parachute ejected.`,
          });
        }
        break;
      }
      case 'MAIN_DEPLOY': {
        isMainDeployed = true;
        if (pv.mainChute !== undefined) {
          events.push({
            time: timeOf,
            name: 'Main Parachute Deployment',
            altitude: root.r.z,
            velocity: Math.abs(root.v.z),
            description: `Main parachute opened at ${root.r.z.toFixed(0)}m AGL. Decelerating descent for safe landing.`,
          });
        }
        break;
      }
      case 'TOUCHDOWN': {
        const finalImpactSpeed = Math.sqrt(root.v.x * root.v.x + root.v.y * root.v.y + root.v.z * root.v.z);
        const lateralDrift = Math.sqrt(root.r.x * root.r.x + root.r.y * root.r.y);
        events.push({
          time: timeOf,
          name: 'Ground Touchdown',
          altitude: 0,
          velocity: finalImpactSpeed,
          description: `Touchdown at ${finalImpactSpeed.toFixed(1)} m/s. Total lateral wind drift: ${lateralDrift.toFixed(0)}m from pad.`,
        });
        break;
      }
      default:
        break;
    }
  };

  // Touchdown root time and sequencing: set once when the terminal transition
  // resolves. touchdownNominal is false for abnormal impact without apogee.
  let touchdownTau: number | null = null;
  let touchdownNominal = false;
  // Most recent endpoint probe (for the timeout path: the final partial span
  // is committed trajectory and folds on non-termination).
  let lastProbe: AdaptiveResult | null = null;
  // Macro-iteration runaway guard (audit §10): the horizon is finite, so the
  // bracket count is bounded. With the 1e-6 s step floor, 5M brackets cover
  // every resolvable run with wide margin.
  let macroIterations = 0;
  const MAX_MACRO_ITERATIONS = 5_000_000;
  while (t < maxSimTime) {
    // =====================================================================
    // EVENT RESTART ENGINE (round-13 audit 3.7/4, Round-16 causality repair)
    // Crossings inside the bracket (prevSample.t, t] are detected by the
    // FSM, refined to roots on the pre-transition trajectory, and applied
    // EXPLICITLY in refined chronological order: the selected event applies
    // at its own root, and FSM-simultaneous ties apply only when their own
    // crossing predicate holds at the committed root state. The remainder of
    // the bracket integrates under POST-transition dynamics, then
    // re-detects. A bracket is fully resolved before any macro-step
    // integration, so the rail constraint, recovery drag, and touchdown
    // velocity cannot lag one step past their crossing.
    // =====================================================================
    let bT = prevSample.t;
    let bSample: EventSamplePair = { ...prevSample };
    let bState: RigidState = { ...prevFullState };
    let bEvent: EventState = { ...prevEventState };
    let eState: RigidState = bState;
    let earlyTerminated = false;
    let transitionsInBracket = 0;
    while (bT < t) {
      // Endpoint probe on the CURRENT (pre-this-transition) trajectory: the
      // FSM brackets [bT, t] between the checkpoint and this endpoint. The
      // probe folds NOTHING (audit Round-18 §6.1): its accepted-step trace is
      // committed explicitly — in full when the bracket resolves event-free,
      // or filtered to the committed prefix when a transition supersedes the
      // suffix. State and validity always bind to this same path.
      const probe = integrateState(bState, bT, t - bT);
      eState = probe.state;
      lastProbe = probe;
      const det = detectEvents(bEvent, bSample, {
        t,
        altitudeAlongRail: eState.r.x * railVector.x + eState.r.y * railVector.y + eState.r.z * railVector.z,
        railLength,
        burnTime: stageBurnoutTime(),
        verticalVelocity: eState.v.z,
        altitude: eState.r.z,
        mainDeployAlt,
      });
      // Stashed pre-transition peak (audit §7.3): the latched pending root
      // lives in the CARRIED detector state, not in the fresh result whose
      // pending fields the FSM clears on apogee emission.
      const stashedPeakTime = bEvent.pendingApogeeTime;
      const abnormalContact =
        !bEvent.touchedDown && bState.r.z > 0 && eState.r.z <= 0 &&
        !det.events.some((e) => e.name === 'TOUCHDOWN');
      // Abnormal touchdown applies through explicit service with the same
      // transactional validity handling as selected events.
      const serveAbnormal = (): void => {
        const ref = refineCrossing(bState, bT, t, crossedFor('TOUCHDOWN'));
        // Transactional fold: only the committed [bT, τ] prefix of THIS probe
        // path is recorded; the superseded suffix is discarded with the probe.
        foldCommittedPrefix(probe, ref.time);
        eState = { ...ref.state, r: { x: ref.state.r.x, y: ref.state.r.y, z: 0 } };
        applyEvent('TOUCHDOWN', ref.time, eState);
        bEvent = applyFsmTransition(bEvent, 'TOUCHDOWN', det.state, ref.time);
        touchdownNominal = bEvent.isApogeeReached;
        eventState = { ...bEvent };
        touchdownTau = ref.time;
        earlyTerminated = true;
      };
      if (det.events.length === 0) {
        // Commit detector bookkeeping through the resolved time even when no
        // event fires: a pre-gate apogee root stashed in det.state must
        // survive event-free brackets, or burnout-time recovery has no
        // crossing to recover.
        bEvent = { ...det.state };
        eventState = { ...det.state }; // LIVE for the remainder's stage-RHS
        if (abnormalContact) {
          serveAbnormal();
        } else {
          // Event-free bracket: the whole probe span is committed trajectory.
          recordCommitted(probe.committedValidity);
        }
        break;
      }
      // --- resolve every candidate root on the pre-transition path ---
      // Roots are computed ONCE and reused for selection AND service: service
      // never re-refines (audit §7.5 — a satisfied-at-base predicate must not
      // reach an unconditional bisection that throws).
      type Root = { time: number; state: RigidState; crossedState: RigidState };
      const candidates: { name: AstraeaEvent; time: number; abnormal?: boolean }[] =
        det.events.map((e) => ({ name: e.name, time: e.time }));
      if (abnormalContact) {
        const frac = (0 - bState.r.z) / (eState.r.z - bState.r.z);
        candidates.push({ name: 'TOUCHDOWN', time: bT + frac * (t - bT), abnormal: true });
      }
      const isFreeEvent = (n: AstraeaEvent): boolean => n === 'RAIL_EXIT' || n === 'MOTOR_BURNOUT';
      const roots: Root[] = candidates.map((evt) => {
        if (evt.name === 'MOTOR_BURNOUT') {
          // Time-based transition: the crossing time IS the burn boundary.
          const burnout = stageBurnoutTime();
          const st = integrateState(bState, bT, burnout - bT).state;
          return { time: burnout, state: st, crossedState: st };
        }
        if (evt.time <= bT || crossedFor(evt.name)(bState)) {
          // Degenerate or already-satisfied at the bracket base: service at
          // the base time with the base state (audit §7.2 — never associate
          // the base state with a later timestamp).
          return { time: bT, state: bState, crossedState: bState };
        }
        return refineCrossing(bState, bT, t, crossedFor(evt.name));
      });
      // Selection keys (audit §7.6): satisfied-at-base dependents define no
      // root, so they wait at +∞ for chord ties served at a committed root;
      // fresh dependents wait for max(refined, chord); degenerate roots and
      // free events compete by their resolved times.
      const selTimes = candidates.map((evt, i) => {
        if (isFreeEvent(evt.name)) return roots[i].time;
        if (evt.time <= bT) return bT;
        if (crossedFor(evt.name)(bState)) return Number.POSITIVE_INFINITY;
        return Math.max(roots[i].time, evt.time);
      });
      const serveIdx = selectNextCandidate(
        candidates.map((e) => e.name),
        selTimes
      );
      const cand = candidates[serveIdx];
      const tau = roots[serveIdx].time;
      const root = roots[serveIdx].state;
      // Reported service state is the midpoint; the simultaneous-tie predicate
      // is evaluated at the selected event's crossed endpoint.
      const selectedCrossed = roots[serveIdx].crossedState;

      // --- apply events EXPLICITLY at consistent service points ---
      // Selection time and service time coincide by construction (audit
      // Round-18 §7.2): free events serve at their refined root; dependents
      // serve at max(root, chord) with the state read from THIS probe's dense
      // output — state and validity bind to one numerical trajectory, never a
      // re-integration. Selected-event prerequisites are checked explicitly;
      // an unmet prerequisite defers to re-detection (never blind application).
      const serve = (
        evt: { name: AstraeaEvent; time: number; abnormal?: boolean },
        atTau: number,
        atRoot: RigidState,
        physTau: number,
        physRoot: RigidState
      ): void => {
        transitionsInBracket++;
        if (transitionsInBracket > 64) {
          throw new Error('restart engine: transition cap exceeded in one macro bracket — re-detection is not converging');
        }
        if (!evt.abnormal && !selectedPrereqsMet(evt.name, bEvent)) return;
        // Service point: dependents wait for max(root, chord) so the served
        // time is never earlier than the selected effective time.
        const free = evt.abnormal || evt.name === 'RAIL_EXIT' || evt.name === 'MOTOR_BURNOUT';
        const serveAt = free ? atTau : Math.max(atTau, evt.time);
        const serveRoot = serveAt > atTau ? denseOutputAt(probe.dense, serveAt) : atRoot;
        // Transactional fold: exactly the committed [bT, serveAt] prefix of
        // this probe path is recorded; the superseded suffix is discarded.
        foldCommittedPrefix(probe, serveAt);
        // Stashed pre-burnout roots precede the bracket base (evt.time <=
        // bT): the EVENT time is the FSM's localized root while the state is
        // the bracket base (documented approximation, audit 3.7 path).
        const evTime = evt.time <= bT ? evt.time : serveAt;
        if (evt.name === 'APOGEE_DROGUE') {
          // Canonical peak record (audit §7.3/§10): a latched pending root at
          // or behind the base reports the argmax triple (committed samples
          // and fresh roots only — never chord mixing, never activation
          // coordinates); otherwise the physical root is the peak.
          // Stashed activations never move the argmax triple.
          const stashed = stashedPeakTime !== undefined && stashedPeakTime <= bT;
          const peak = stashed
            ? { time: apogeeTime, alt: maxAltitude, pos: { x: apogeePos.x, y: apogeePos.y, z: apogeePos.z } }
            : { time: physTau, alt: physRoot.r.z, pos: { x: physRoot.r.x, y: physRoot.r.y, z: physRoot.r.z } };
          applyEvent(evt.name, evTime, serveRoot, peak, !stashed);
        } else {
          applyEvent(evt.name, evTime, serveRoot);
        }
        bEvent = applyFsmTransition(bEvent, evt.name, det.state, serveAt);
      };
      serve(cand, tau, root, tau, root);
      // --- FSM-simultaneous ties reevaluated at the COMMITTED root ---
      // Chord equality is not physical simultaneity: each tied candidate
      // applies only if its own crossing predicate holds at the committed
      // root AND its FSM prerequisites are met there (burnout: root at/after
      // boundary; touchdown: apogee sequenced).
      for (let i = 0; i < candidates.length; i++) {
        if (i === serveIdx) continue;
        const evt = candidates[i];
        if (Math.abs(evt.time - cand.time) > 1e-12) continue; // FSM-simultaneous only
        if (evt.name === 'MAIN_DEPLOY' && !bEvent.isApogeeReached) continue;
        if (evt.name === 'APOGEE_DROGUE' && !(bEvent.hasLeftRail && bEvent.hasBurnedOut)) continue;
        if (evt.name === 'TOUCHDOWN' && !bEvent.isApogeeReached) continue;
        const holds =
          evt.name === 'MOTOR_BURNOUT'
            ? tau >= stageBurnoutTime() - 1e-12
            : eventCrossedAtRoot(evt.name, selectedCrossed, railVector, railLength, mainDeployAlt);
        if (holds) serve(evt, tau, root, tau, root);
      }
      eventState = { ...bEvent }; // LIVE for the remainder's stage-RHS
      if (bEvent.touchedDown) {
        // Reconstructed ground state: altitude AT the crossing, no overshoot.
        // Touchdown time, final state, landing mass, telemetry, and flight
        // duration align EXACTLY at the touchdown root: the macro endpoint
        // time must never stand in for the localized root.
        eState = { ...root, r: { x: root.r.x, y: root.r.y, z: 0 } };
        touchdownTau = tau;
        touchdownNominal = bEvent.isApogeeReached;
        earlyTerminated = true;
        break;
      }

      // Next bracket: from the transition root, re-resolve the remainder.
      bT = tau;
      bState = root;
      bSample = {
        t: tau,
        altitudeAlongRail: root.r.x * railVector.x + root.r.y * railVector.y + root.r.z * railVector.z,
        verticalVelocity: root.v.z,
        altitude: root.r.z,
      };
    }

    // Commit the resolved bracket-end state.
    pos.x = eState.r.x; pos.y = eState.r.y; pos.z = eState.r.z;
    vel.x = eState.v.x; vel.y = eState.v.y; vel.z = eState.v.z;
    q.w = eState.q.w; q.x = eState.q.x; q.y = eState.q.y; q.z = eState.q.z;
    const eo = kernelOmegaToSim(eState.w);
    omega.p = eo.p; omega.q = eo.q; omega.r = eo.r;

    if (earlyTerminated) break;

    // Projected base contact (audit §6.5): the stage RHS cancels inward
    // force, but committed position/velocity must not penetrate the stop.
    if (!eventState.hasLeftRail) {
      clampRailBaseContact(pos, vel, railVector);
    }
    // Physical-apogee argmax backstop (audit §6.3): committed samples only
    // climb toward the maximum; event-assigned peaks are never lowered here.
    if (!isApogeeReached && pos.z > maxAltitude) {
      maxAltitude = pos.z;
      apogeeTime = t;
      apogeePos = { x: pos.x, y: pos.y, z: pos.z };
    }

    // Production loads at the macro-step state (NORMATIVE): single source for
    // thrust/aero/moments/mass. Derives both the kernel display loads AND the
    // telemetry kinematics — no inline duplicate of the load assembly.
    const macroState: StageKinematicState = {
      r: { x: pos.x, y: pos.y, z: pos.z },
      v: { x: vel.x, y: vel.y, z: vel.z },
      q: { w: q.w, x: q.x, y: q.y, z: q.z },
      w: { x: omega.q, y: omega.p, z: omega.r }, // {pitch, roll, yaw}
    };
    const macroDetail = computeFlightLoads(stageMotorTime(t), macroState, {
      drogueDeployed: isDrogueDeployed,
      mainDeployed: isMainDeployed,
    }, { ...flightCfg, railBound: !eventState.hasLeftRail }, pv);
    recordSingle(macroDetail.loadValidity);

    const airspeed = macroDetail.kinematics.airspeed;
    const mach = macroDetail.kinematics.mach;
    const qInf = macroDetail.kinematics.qInf;
    const totalAlphaDeg = macroDetail.kinematics.alphaTotalDeg;
    const dragAxial = macroDetail.kinematics.dragAxial;
    const thrustScalar = macroDetail.kinematics.thrust;
    const totalForceWorld: Vector3D = {
      x: macroDetail.forceN.x,
      y: macroDetail.forceN.y,
      z: macroDetail.forceN.z,
    };
    const totalMass = macroDetail.mass;
    if (mach > maxMach) maxMach = mach;
    if (airspeed > maxSpeed) maxSpeed = airspeed;
    // Free-flight envelope only (matches the stage-RHS validity scope):
    // rail-sit crosswind incidence is contact-dynamics regime, not aero, and
    // incidence at negligible aero force (near-apogee pitch-over) is not counted.
    const envelopeAlphaDeg = macroDetail.kinematics.envelopeAlphaDeg;
    if (eventState.hasLeftRail && !isDrogueDeployed && !isMainDeployed && envelopeAlphaDeg > maxAlphaDeg) maxAlphaDeg = envelopeAlphaDeg;

    // Linear Acceleration in World Frame
    let accelWorld: Vector3D = {
      x: totalForceWorld.x / totalMass,
      y: totalForceWorld.y / totalMass,
      z: totalForceWorld.z / totalMass,
    };

    // Launch Rail Constraint (display kinematics while the FSM's RAIL_EXIT
    // has not fired): signed displacement along the rail axis, projected
    // from the rail base (pad at origin): s = dot(r - r_rail0, u_rail).
    const distanceAlongRail =
      pos.x * railVector.x + pos.y * railVector.y + pos.z * railVector.z;

    if (!eventState.hasLeftRail) {
      if (distanceAlongRail < railLength) {
        // Signed along-rail acceleration (audit §6.4): the vehicle may
        // decelerate while sliding; only the pad contact holds it.
        const forwardForce =
          totalForceWorld.x * railVector.x +
          totalForceWorld.y * railVector.y +
          totalForceWorld.z * railVector.z;
        const forwardVel =
          vel.x * railVector.x + vel.y * railVector.y + vel.z * railVector.z;
        let forwardAccel = forwardForce / totalMass;
        if (distanceAlongRail <= 0 && forwardVel <= 0 && forwardAccel <= 0) {
          forwardAccel = 0; // unilateral base contact (matches the stage RHS)
        }
        accelWorld = {
          x: forwardAccel * railVector.x,
          y: forwardAccel * railVector.y,
          z: forwardAccel * railVector.z,
        };

        // Suppress rotations on rail (display + next-step basis)
        omega = { p: 0, q: 0, r: 0 };
        q = normalizeQuaternion(initialQ);
      }
    }

    const scalarAccel = Math.sqrt(accelWorld.x * accelWorld.x + accelWorld.y * accelWorld.y + accelWorld.z * accelWorld.z);
    if (scalarAccel > maxAccel) maxAccel = scalarAccel;

    // Single-stage UI runs sample every 0.05s. Staged validation retains
    // every macro step so the stage handoff can be compared to engine dumps.
    if (stages.length > 1 || Math.round(t / dt) % 5 === 0 || isApogeeReached || !hasLeftRail) {
      const euler = quaternionToEulerDeg(q);
      telemetry.push({
        time: parseFloat(t.toFixed(3)),
        ...(stages.length > 1 ? { stage: activeStage.stage } : {}),
        ...(stages.length > 1 ? {
          stageTime: parseFloat((t - stageStartedAt).toFixed(5)),
          motorTime: parseFloat(stageMotorTime(t).toFixed(5)),
        } : {}),
        position: { x: parseFloat(pos.x.toFixed(1)), y: parseFloat(pos.y.toFixed(1)), z: parseFloat(pos.z.toFixed(1)) },
        velocity: { x: parseFloat(vel.x.toFixed(1)), y: parseFloat(vel.y.toFixed(1)), z: parseFloat(vel.z.toFixed(1)) },
        speed: parseFloat(airspeed.toFixed(1)),
        mach: parseFloat(mach.toFixed(3)),
        acceleration: parseFloat(scalarAccel.toFixed(1)),
        angularVelocity: { p: parseFloat(omega.p.toFixed(2)), q: parseFloat(omega.q.toFixed(2)), r: parseFloat(omega.r.toFixed(2)) },
        angleOfAttackDeg: parseFloat(totalAlphaDeg.toFixed(2)),
        q: { w: q.w, x: q.x, y: q.y, z: q.z },
        altitude: parseFloat(pos.z.toFixed(1)),
        pitchDeg: parseFloat(euler.pitchDeg.toFixed(1)),
        rollDeg: parseFloat(euler.rollDeg.toFixed(1)),
        yawDeg: parseFloat(euler.yawDeg.toFixed(1)),
        drag: parseFloat(dragAxial.toFixed(1)),
        thrust: parseFloat(thrustScalar.toFixed(1)),
        mass: parseFloat(totalMass.toFixed(3)),
        dynamicPressure: parseFloat(qInf.toFixed(0)),
      });
    }

    // Checkpoint the resolved state at t as the NEXT bracket's base.
    prevSample = {
      t,
      altitudeAlongRail: distanceAlongRail,
      verticalVelocity: vel.z,
      altitude: pos.z,
    };
    prevFullState = toKernel(pos, vel, q, omega);
    prevEventState = { ...eventState };

    // The engine runs the outgoing stage through its terminal row, then loads
    // the next stage at the following macro step. Preserve the complete state
    // and global time; only stage-local motor time, mass model, and aero change.
    if (
      stageIndex + 1 < stages.length &&
      eventState.hasBurnedOut &&
      t + 1e-12 >= stageHandoffTime()
    ) {
      const outgoing = activeStage;
      stageIndex++;
      activeStage = stages[stageIndex];
      stageStartedAt = t;
      vehicle = activeStage.vehicle;
      motor = activeStage.motor;
      massRollup = aggregateVehicleMass(vehicle);
      if (!(massRollup.totalMass > 0)) {
        throw new Error(`simulate6DofStages: stage ${activeStage.stage} dry mass must be positive (got ${massRollup.totalMass})`);
      }
      vehicleDryMass = massRollup.totalMass;
      pv = prepareVehicle(vehicle, motor);
      flightCfg = { ...flightCfg, vehicle, motor };
      // Rail-exit/apogee/recovery history survives staging. Motor-burnout is
      // stage-local and must be re-armed for the next motor.
      eventState = { ...eventState, hasBurnedOut: false };
      prevEventState = { ...eventState };
      events.push({
        time: t,
        name: 'Stage Separation',
        altitude: pos.z,
        velocity: Math.hypot(vel.x, vel.y, vel.z),
        description: `Stage ${outgoing.stage} separated at ${t.toFixed(3)}s; stage ${activeStage.stage} continues with carried position, velocity, and attitude.`,
      });
    }

    // No speculative macro advance lives here (audit Round-18 §6.1). The next
    // bracket's endpoint probe integrates [t, t+dt] from the checkpoint above
    // and folds validity only when that span commits: a pre-resolved advance
    // would duplicate the work and commit validity for transitions still
    // unknown. Roll integrates purely through the coupled stage-RHS (fin-cant
    // torque, dimensionally-correct pd/(2V) damping); the round-13 §4
    // post-step roll limiter stays REMOVED.
    const nextMacroTime = t + dt;
    if (stageIndex + 1 < stages.length) {
      // Make burnout-plus-separation an exact bracket boundary. The restart
      // engine can then commit the outgoing stage through the transition
      // instant and start the incoming motor clock there, without shifting an
      // off-grid separation by as much as one macro step.
      t = Math.min(nextMacroTime, stageHandoffTime());
    } else {
      t = nextMacroTime;
    }
    macroIterations++;
    if (macroIterations > MAX_MACRO_ITERATIONS) {
      throw new Error('simulate6DofFlight: macro-iteration cap exceeded — time step cannot resolve the horizon');
    }
  }
  // Timeout path (audit §10): the final partial span is committed trajectory
  // even without termination — fold the last probe so model-domain excursions
  // in the closing segment still propagate (unsupported precedence applies).
  if (touchdownTau === null && lastProbe !== null) {
    recordCommitted(lastProbe.committedValidity);
  }
  // mass, telemetry, and flightDuration coincide EXACTLY at the touchdown
  // root — never at the later macro-bracket endpoint. The terminal telemetry
  // point is canonical FULL-PRECISION state (audit §6.4): display rounding
  // applies to presentation only. Ground z = 0 is the declared contact-state
  // projection of the dense root, not an unchanged interpolant.
  if (touchdownTau !== null) {
    t = touchdownTau;
    // Abnormal rail-return contact (never left the rail) classifies
    // rail-scoped; nominal touchdown classifies free-flight (audit §6.2).
    const touchdownLoads = computeFlightLoads(stageMotorTime(t), {
      r: { x: pos.x, y: pos.y, z: pos.z },
      v: { x: vel.x, y: vel.y, z: vel.z },
      q: { w: q.w, x: q.x, y: q.y, z: q.z },
      w: { x: omega.q, y: omega.p, z: omega.r },
    }, { drogueDeployed: isDrogueDeployed, mainDeployed: isMainDeployed }, { ...flightCfg, railBound: !eventState.hasLeftRail }, pv);
    recordSingle(touchdownLoads.loadValidity);
    const euler = quaternionToEulerDeg(q);
    const touchdownAccel = Math.sqrt(
      touchdownLoads.forceN.x * touchdownLoads.forceN.x +
      touchdownLoads.forceN.y * touchdownLoads.forceN.y +
      touchdownLoads.forceN.z * touchdownLoads.forceN.z) / touchdownLoads.mass;
    telemetry.push({
      time: t,
      ...(stages.length > 1 ? { stage: activeStage.stage } : {}),
      ...(stages.length > 1 ? {
        stageTime: parseFloat((t - stageStartedAt).toFixed(5)),
        motorTime: parseFloat(stageMotorTime(t).toFixed(5)),
      } : {}),
      position: { x: pos.x, y: pos.y, z: 0 },
      velocity: { x: vel.x, y: vel.y, z: vel.z },
      speed: touchdownLoads.kinematics.airspeed,
      mach: touchdownLoads.kinematics.mach,
      altitude: 0,
      acceleration: touchdownAccel,
      angularVelocity: { p: omega.p, q: omega.q, r: omega.r },
      angleOfAttackDeg: touchdownLoads.kinematics.alphaTotalDeg,
      q: { w: q.w, x: q.x, y: q.y, z: q.z },
      pitchDeg: euler.pitchDeg,
      rollDeg: euler.rollDeg,
      yawDeg: euler.yawDeg,
      drag: touchdownLoads.kinematics.dragAxial,
      thrust: touchdownLoads.kinematics.thrust,
      mass: touchdownLoads.mass,
      dynamicPressure: touchdownLoads.kinematics.qInf,
    });
  }
  // Landing metrics: use ACTUAL retained mass at touchdown (dry vehicle +
  // remaining motor hardware), not the liftoff dry mass. Only meaningful
  // when the simulation actually terminated via touchdown (not timeout).
  const landingSpeed = Math.sqrt(vel.x * vel.x + vel.y * vel.y + vel.z * vel.z);
  const landingDescentRate = Math.max(0, -vel.z);
  const motorStateAtLanding = getMotorMassAt(motor, stageMotorTime(t));
  const landingMass = vehicleDryMass + motorStateAtLanding.currentMass;
  const landingKineticEnergy = 0.5 * landingMass * Math.pow(landingSpeed, 2);
  const lateralLandingDrift = Math.sqrt(pos.x * pos.x + pos.y * pos.y);
  const terminated = eventState.touchedDown;
  // Contract §8: continuous validated envelope M ∈ [0,4], α_total ≤ 30°.
  // Contract §7: exclusive {PASS, FAIL, UNKNOWN, NOT_APPLICABLE}.
  // Validity consumes the ACTIVE-model load validity from committed
  // trajectory segments (audit §5.3/§7): an UNSUPPORTED excursion takes
  // precedence even without termination; abnormal impact (touchdown without
  // apogee sequencing) is UNKNOWN; a supported-but-extrapolated excursion
  // (15-30° incidence, Mach 4-6) is UNKNOWN, never nominal PASS; an
  // UNSUPPORTED excursion forces every safety output closed.
  const enveloped = maxMach <= 4.0 && maxAlphaDeg <= 30.0;
  const finiteLanding = Number.isFinite(landingKineticEnergy) && Number.isFinite(landingSpeed);
  const offNominalExcursion = sawUnsupportedLoad || sawExtrapolatedLoad;
  const validity: FlightValidity =
    sawUnsupportedLoad ? 'UNKNOWN' :
    !terminated || !finiteLanding ? 'FAIL' :
    !touchdownNominal ? 'UNKNOWN' :
    offNominalExcursion || !enveloped ? 'UNKNOWN' :
    'PASS';
  const certified = validity === 'PASS';
  return {
    apogeeAltitude: maxAltitude,
    apogeeTime,
    apogeePosition: apogeePos,
    maxVelocity: maxSpeed,
    maxMach,
    maxAccelerationG: maxAccel / 9.80665,
    burnoutAltitude: burnoutAlt,
    burnoutVelocity: burnoutVel,
    burnoutTime: stageBurnoutTime(),
    railExitVelocity: railExitVel,
    isRailExitSafe: certified && railExitVel >= 15.0,
    weathercockAngleDeg,
    landingPosition: pos,
    landingDistance: lateralLandingDrift,
    landingVelocity: landingSpeed,
    landingDescentRate,
    landingKineticEnergy,
    isLandingSafe: certified && terminated && landingKineticEnergy <= 20.0,
    isLandingVelocitySafe: certified && terminated && landingDescentRate <= 6.0,
    terminated,
    terminationReason: terminated ? 'touchdown' : 'timeout',
    touchdownNominal: terminated ? touchdownNominal : false,
    unsupportedHandling: 'continue-and-mark-UNKNOWN',
    runManifest: {
      frames: 'ENU x-East y-North z-Up; body origin at instantaneous combined CG; body +Y_B along vehicle axis',
      ground: 'flat z=0 AGL touchdown plane',
      atmosphere: 'ISA-1976 via getAtmosphereAt; power-law surface wind shear',
      depletion: 'impulse-proportional on thrust-curve integral (validateMotorSpec entry gate)',
      railContact: 'projected unilateral base contact with signed along-rail sliding; moments locked on rail',
      recovery: 'canopy drag with declared empirical constant CD; zero airframe-CP static moment; inflation/shock absent',
      unsupportedHandling: 'continue-and-mark-UNKNOWN: classified out-of-domain loads continue with validity UNKNOWN and safety outputs closed; undefined normal-force CP (nonfinite, C < 1e-4, or C <= 64*epsilon*sumAbs) fails the command before arm use',
      unsupportedScope: [
        'multi-stage separation and staging events',
        'rail tip-off dynamics and rail friction',
        'canopy inflation, attachment, and opening-shock loads',
        'non-flat terrain and terrain-relative deployment',
        'ensemble, uncertainty, and containment analysis',
        'sensor, interoperability, and competition-rule engines',
      ],
    },
    landingMass,
    flightDuration: t,
    validity,
    enveloped,
    offNominalExcursion,
    events,
    telemetry,
  };
}
