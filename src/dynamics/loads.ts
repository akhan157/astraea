/**
 * Astraea Production Loads Assembly (NORMATIVE, Gate 1r)
 *
 * The SINGLE authoritative aerodynamic/thrust/moment assembly used by
 * sixDofSimulator.ts. Both the flight simulator and verification benchmark
 * VV-004 consume this module — there is no test-local load assembly.
 *
 * Operates in the canonical right-handed ENU navigation frame {x: East,
 * y: North, z: Up} (normative contract §1.1b; gravity acts along -z).
 * Body frame: +Y_B longitudinal noseward, +X_B pitch, +Z_B yaw. Returns
 * kernel-form Loads (inertiaB = {pitch, roll, yaw}).
 *
 * Round-13 audit §3.5/§3.6 repair scope:
 *  - mass properties referenced to the INSTANTANEOUS combined CG x_c(t),
 *    with both component inertias parallel-axis translated to it;
 *  - d(I)/dt differentiated from the SAME linear depletion law used for I(t),
 *    including the moving-reference d(x_c)/dt terms (no factor-of-two);
 *  - complete wind-axis drag vector F_D,B = -D v_air,B/|v_air,B| on every
 *    channel (free flight AND parachute path), alongside the body-normal force;
 *  - signed paired incidence alpha = atan2(v_B,z, v_B,y), beta per contract
 *    §6 — never folded; vehicle + Mach dependent normal slope (no cna = 12);
 *  - load-level validity classification at aero-table Mach clamps;
 *  - damping moments vanish at zero airspeed (no Math.max(1, V) floor).
 */

import { recoveryChutes } from '../sim/parachuteRoles';
import { RocketVehicle, ParachuteComponent, BodyTubeComponent } from '../core/types';
import { MotorSpec, getMotorThrustAt, getMotorMassAt, getMotorMassFlowAt } from '../propulsion/motorDatabase';
import { computeAerodynamicCurves, finNormalPlanform, type AeroCurveResult } from '../aero/transonicAero';
import {
  publishedNormalGroupsAt,
  type PublishedFinSet,
  type PublishedNormalParams,
} from './publishedNormal';
import { computeRocketStability } from '../aero/barrowman';
import { getAtmosphereAt } from '../sim/flightSimulator';
import { aggregateVehicleMass } from '../core/mass';
import {
  Vec3,
  Loads,
  StageValidity,
  quaternionToMatrix,
  rotateBodyToWorld,
  rotateWorldToBody,
} from './rigidBody';

export interface StageKinematicState {
  r: { x: number; y: number; z: number };
  v: { x: number; y: number; z: number };
  q: { w: number; x: number; y: number; z: number };
  w: { x: number; y: number; z: number }; // {pitch, roll, yaw}
}

export interface RecoveryFlags {
  drogueDeployed: boolean;
  mainDeployed: boolean;
}

export interface LoadsAssemblyConfig {
  vehicle: RocketVehicle;
  motor: MotorSpec;
  launchAltitudeASL: number;
  windSpeedSurface: number;
  windAzimuthDeg: number;
  finCantRad: number;
  /**
   * Airframe axial-drag multiplier (1.0: model curves unchanged). Applied to
   * the airframe branch only — never to declared canopy drag constants.
   * Fail-closed when present but non-positive/non-finite.
   */
  dragCdScale?: number;
  /** Direct ENU wind override (m/s) for testability (Galilean invariance). */
  windOverride?: Vec3;
  /** Rail-constrained stage (audit §5.3): transverse loads are carried by
   *  the rail under contact dynamics, so body incidence is not a validity
   *  input. Mach clamps, finite-input checks, and drag-domain handling still
   *  apply — the exclusion is incidence-only, never whole-validity. */
  railBound?: boolean;
}

/** Ambient air at the vehicle, SI (density kg/m^3, speed of sound m/s, pressure Pa). */
export interface FlightAir {
  density: number;
  speedOfSound: number;
  pressure: number;
}

/**
 * Ambient air the vehicle flies through at an AGL altitude: the ISA-1976
 * atmosphere referenced to the pad elevation.
 */
export function flightAtmosphere(
  cfg: Pick<LoadsAssemblyConfig, 'launchAltitudeASL'>,
  altitudeAgl: number,
): FlightAir {
  return getAtmosphereAt(cfg.launchAltitudeASL + altitudeAgl);
}

/** Power-law wind shear profile: v(h) = v_surf * (h/2)^0.14. */
export function getWindVectorAt(
  altitude: number,
  speedSurface: number,
  azimuthDeg: number
): Vec3 {
  const h = Math.max(1.0, altitude);
  const speed = speedSurface * Math.pow(h / 2.0, 0.14);
  return windVectorForSpeed(speed, azimuthDeg);
}

function windVectorForSpeed(speed: number, azimuthDeg: number): Vec3 {
  const azRad = (azimuthDeg * Math.PI) / 180;
  const towards = azRad + Math.PI;
  // ENU: x=East, y=North, z=Up. Wind blows TOWARD the azimuth; the North
  // component lives in y, and there is no vertical wind (z = 0).
  return {
    x: speed * Math.sin(towards),
    y: speed * Math.cos(towards),
    z: 0,
  };
}

/**
 * Assembles FULL instantaneous loads for an arbitrary stage state/time.
 * Cached geometry from config is precomputed by the caller (vehicle dry mass,
 * reference area, dry inertias, aero curves) to keep stage cost low.
 */
export interface PreparedVehicle {
  vehicleDryMass: number;
  refDiameter: number;
  refArea: number;
  rBody: number;
  totalLength: number;
  Ixx_dry: number; // roll-axial (kg m^2)
  Iyy_dry: number; // transverse pitch
  baselineCg: number;
  /** Whole-vehicle slender-body normal-force slope CNα (Barrowman, per radian),
   *  referenced to refArea. Vehicle-dependent base that the Mach-modified
   *  normal slope used by the loads assembly is scaled from. */
  cna0: number;
  /** Fin vs non-fin normal-slope split (audit §5.2): supersonic fin
   *  effectiveness degrades while nose/body contributions are retained.
   *  Retain signed forces and nose-datum first moments without group division. */
  cnaBody: number;
  cnaFins: number;
  bodyFirstMoment: number;
  finFirstMoment: number;
  bodyAbsCna: number;
  finAbsCna: number;
  /** Motor aft-end station measured from the nose (m): the flagged mount's
   *  aft end when a motor mount is assigned, else the vehicle aft end
   *  (documented fallback). The call site seats the motor centroid half a
   *  motor length forward of this station. */
  motorAftStationFromNose: number;
  drogue: ParachuteComponent | undefined;
  mainChute: ParachuteComponent | undefined;
  aeroPowered: AeroCurveResult;
  aeroCoasting: AeroCurveResult;
  /**
   * Published supersonic normal law (P1 Option B). Subsonic M <= 0.8 keeps
   * the legacy expression exactly; above it the prepared fin planforms and
   * positive-area body group replace the fin-only 1/sqrt(M^2-1) law.
   */
  supersonicNormal: PublishedNormalParams;
}

/** Signed Barrowman force/moment superposition. Zero-force groups may carry a couple. */
export function prepareNormalContributions(contributions: ReadonlyArray<{ type: string; cna?: number; cp?: number }>) {
  let cnaBody = 0, cnaFins = 0, bodyFirstMoment = 0, finFirstMoment = 0, bodyAbsCna = 0, finAbsCna = 0;
  for (const s of contributions) {
    if (s.cna === undefined) continue;
    if (!Number.isFinite(s.cna)) throw new Error('prepareVehicle: nonfinite normal slope');
    if (s.cna === 0) continue;
    if (s.cp === undefined || !Number.isFinite(s.cp)) throw new Error('prepareVehicle: nonzero normal slope requires finite CP');
    if (['trapezoidfinset', 'ellipticalfinset', 'freeformfinset'].includes(s.type)) {
      cnaFins += s.cna; finFirstMoment += s.cna * s.cp; finAbsCna += Math.abs(s.cna);
    } else {
      cnaBody += s.cna; bodyFirstMoment += s.cna * s.cp; bodyAbsCna += Math.abs(s.cna);
    }
  }
  const sums = { cnaBody, cnaFins, bodyFirstMoment, finFirstMoment, bodyAbsCna, finAbsCna };
  if (!Object.values(sums).every(Number.isFinite)) throw new Error('prepareVehicle: nonfinite normal force/moment sum');
  return sums;
}

const FIN_TYPES = ['trapezoidfinset', 'ellipticalfinset', 'freeformfinset'];

/**
 * Published normal-law inputs (P1 Option B). Mirrors the Rust prepare step:
 * per-fin-set Barrowman slope/CP + planform, and the positive non-fin area
 * growth (nose + diameter increases) alongside the attached (legacy) group
 * that includes any boattail term. The boattail parameter defaults to
 * suppressed and is switchable for the sensitivity arm.
 */
export function prepareSupersonicNormal(
  vehicle: RocketVehicle,
  contributions: ReadonlyArray<{ id: string; type: string; cna?: number; cp?: number }>,
): PublishedNormalParams {
  const finSets: PublishedFinSet[] = [];
  let bodyPositiveCna = 0;
  let bodyPositiveMoment = 0;
  let bodyPositiveAbsCna = 0;
  let bodyAttachedCna = 0;
  let bodyAttachedMoment = 0;
  let bodyAttachedAbsCna = 0;
  for (const s of contributions) {
    if (s.cna === undefined || !Number.isFinite(s.cna) || s.cna === 0) continue;
    if (s.cp === undefined || !Number.isFinite(s.cp)) {
      throw new Error('prepareVehicle: nonzero normal slope requires finite CP');
    }
    if (FIN_TYPES.includes(s.type)) {
      const comp = vehicle.components.find((c) => c.id === s.id);
      if (!comp) throw new Error(`prepareVehicle: fin contribution '${s.id}' has no component`);
      const plan = componentFinPlanform(comp);
      finSets.push({ cna: s.cna, cp: s.cp, ...plan });
    } else {
      bodyAttachedCna += s.cna;
      bodyAttachedMoment += s.cna * s.cp;
      bodyAttachedAbsCna += Math.abs(s.cna);
      if (s.cna > 0) {
        bodyPositiveCna += s.cna;
        bodyPositiveMoment += s.cna * s.cp;
        bodyPositiveAbsCna += Math.abs(s.cna);
      }
    }
  }
  return {
    finSets,
    bodyPositiveCna,
    bodyPositiveMoment,
    bodyPositiveAbsCna,
    bodyAttachedCna,
    bodyAttachedMoment,
    bodyAttachedAbsCna,
    boattailLift: 'suppressed',
  };
}

function componentFinPlanform(
  comp: RocketVehicle['components'][number],
): { aspectRatio: number; leadingEdgeCos: number } {
  if (comp.type === 'trapezoidfinset' || comp.type === 'freeformfinset') {
    return finNormalPlanform(comp);
  }
  if (comp.type === 'ellipticalfinset') {
    const area = (Math.PI / 4) * comp.rootChord * comp.span;
    if (!(area > 0)) throw new Error(`prepareVehicle: elliptical fin '${comp.id}' has no planform area`);
    // No straight leading edge to resolve; use the unswept normal Mach.
    return { aspectRatio: (2 * comp.span * comp.span) / area, leadingEdgeCos: 1 };
  }
  throw new Error(`prepareVehicle: fin normal planform for unsupported component type '${comp.type}'`);
}

export function prepareVehicle(
  vehicle: RocketVehicle,
  motor?: MotorSpec,
): PreparedVehicle {
  const massRollup = aggregateVehicleMass(vehicle);
  const totalLength = massRollup.totalLength;
  const refDiameter = massRollup.referenceDiameter;
  const refArea = (Math.PI / 4) * Math.pow(refDiameter, 2);
  const rBody = refDiameter / 2;
  if (!(massRollup.totalMass > 0)) {
    throw new Error('prepareVehicle: vehicle dry mass must be positive');
  }
  const vehicleDryMass = massRollup.totalMass;
  const Ixx_dry = 0.5 * vehicleDryMass * rBody * rBody;
  const Iyy_dry = (vehicleDryMass * (3 * rBody * rBody + totalLength * totalLength)) / 12;
  // Same role rule as the native engine: an explicit drogue/main role wins over position.
  const chutes = recoveryChutes(vehicle.components);
  // Fin/body normal-slope split from Barrowman component contributions
  // (audit §5.2): fin effectiveness degrades supersonically while
  // nose/transition contributions are retained at full subsonic slope.
  const stability = computeRocketStability(vehicle);
  const normal = prepareNormalContributions(stability.contributions ?? []);
  return {
    vehicleDryMass,
    refDiameter,
    refArea,
    rBody,
    totalLength,
    Ixx_dry,
    Iyy_dry,
    baselineCg: massRollup.cg,
    cna0: stability.totalCNa,
    ...normal,
    motorAftStationFromNose: resolveMotorCentroid(vehicle, massRollup, motor),
    drogue: chutes.drogue ?? undefined,
    mainChute: chutes.main ?? undefined,
    aeroPowered: computeAerodynamicCurves(vehicle, true, 25),
    aeroCoasting: computeAerodynamicCurves(vehicle, false, 25),
    supersonicNormal: prepareSupersonicNormal(vehicle, stability.contributions ?? []),
  };
}

/**
 * Length available to retain a motor seated at the mount's aft end: the mount
 * plus the contiguous chain of parts directly ahead of it that the motor can
 * pass through (body tubes whose bore clears it; transitions whose narrower
 * end, less twice the wall (1.5 mm when unrecorded), clears it). A motor in a short fin can that runs
 * forward through the body tube is held by both (coverage-10pct R40 rebuild).
 * The chain stops at the first part the motor cannot pass or at a gap.
 */
function retainedLength(
  vehicle: RocketVehicle,
  massRollup: { components: { id: string; axialStart: number; length: number }[] },
  mountId: string,
  motorDiameter: number,
): number {
  const recs = massRollup.components;
  const byId = new Map(vehicle.components.map((c) => [c.id, c]));
  const i = recs.findIndex((r) => r.id === mountId);
  let start = recs[i].axialStart;
  const end = recs[i].axialStart + recs[i].length;
  for (let k = i - 1; k >= 0; k--) {
    const r = recs[k];
    const c = byId.get(r.id);
    if (!c || !(r.length > 0)) continue;
    if (c.type !== 'bodytube' && c.type !== 'transition') { if (c.type === 'nosecone') break; continue; }
    if (Math.abs(r.axialStart + r.length - start) > 1e-9) break;
    const clear = c.type === 'bodytube'
      ? (c.innerDiameter ?? Math.max(0, c.outerDiameter - 0.003))
      : Math.min(c.foreDiameter, c.aftDiameter) - 2 * (c.wallThickness ?? 0.0015);
    if (!(motorDiameter <= clear)) break;
    start = r.axialStart;
  }
  return end - start;
}

/**
 * Motor aft-end station from the nose (m) with explicit hardware assignment
 * (audit §5.5). Exactly one flagged motor-mount tube may exist: zero mounts
 * select the documented vehicle-aft-end fallback; two or more throw
 * (ambiguity). With a motor supplied, bore fit (motor diameter within mount
 * inner diameter) and retention (at least half the motor length overlaps the
 * mount) are enforced — incompatible hardware throws instead of simulating
 * an impossible placement.
 */
function resolveMotorCentroid(
  vehicle: RocketVehicle,
  massRollup: { totalLength: number; components: { id: string; axialStart: number; length: number }[] },
  motor?: MotorSpec
): number {
  const mounts = vehicle.components.filter((c): c is BodyTubeComponent => c.type === 'bodytube' && c.isMotorMount === true);
  if (mounts.length > 1) {
    throw new Error(
      `prepareVehicle: ${mounts.length} motor mounts flagged (${mounts.map((m) => m.id).join(', ')}) — assignment must be unique`
    );
  }
  const mount = mounts[0];
  if (!mount) return massRollup.totalLength; // aft-end fallback (refined at the call site)
  const rec = massRollup.components.find((r) => r.id === mount.id);
  if (!rec) throw new Error(`prepareVehicle: mount '${mount.id}' has no mass-rollup record`);
  const mountEnd = rec.axialStart + rec.length;
  if (motor) {
    // True bore (audit §4.5): a solid zero-bore tube cannot mount a motor —
    // falling back to the outer diameter would bless an impossible fit.
    const bore = mount.innerDiameter ?? Math.max(0, mount.outerDiameter - 0.003);
    if (!(bore > 0)) {
      throw new Error(`prepareVehicle: mount '${mount.id}' has no bore (solid tube cannot seat a motor)`);
    }
    if (!(motor.diameter <= bore)) {
      throw new Error(
        `prepareVehicle: motor diameter ${motor.diameter} m exceeds mount '${mount.id}' bore ${bore} m`
      );
    }
    const overlap = Math.min(motor.length, retainedLength(vehicle, massRollup, mount.id, motor.diameter));
    if (!(overlap >= 0.5 * motor.length)) {
      throw new Error(
        `prepareVehicle: motor length ${motor.length} m is not retained by mount '${mount.id}' (overlap ${overlap} m < 50%)`
      );
    }
  }
  return mountEnd; // refined with motor length at the call site
}

/**
 * Fin-specific supersonic effectiveness (audit §5.2): only the fin fraction
 * of the Barrowman slope degrades as 1/sqrt(M^2-1); nose/transition slopes
 * are retained at full subsonic value. Returns {cna, cp} with the CP
 * recomputed from the degraded force weights — never an independently
 * prescribed shift.
 */
export const NORMAL_SLOPE_SUPPORT_FLOOR = 1e-4;
export const NORMAL_CANCELLATION_ULPS = 64;

function normalSlopeAtMach(mach: number, pv: PreparedVehicle): { cna: number; cp: number } {
  if (![pv.cnaBody, pv.cnaFins, pv.bodyFirstMoment, pv.finFirstMoment, pv.bodyAbsCna, pv.finAbsCna].every(Number.isFinite)
      || pv.bodyAbsCna < 0 || pv.finAbsCna < 0) throw new Error('flight normal model: nonfinite signed force/moment sums or invalid absolute slope');
  // M <= 0.8 preserves the legacy expression exactly; above it the prepared
  // published-law groups replace the fin-only 1/sqrt(M^2-1) law.
  let total: number;
  let moment: number;
  let absSum: number;
  if (!Number.isFinite(mach) || mach <= 0.8) {
    const degrade = !Number.isFinite(mach) || mach <= 1 ? 1 : Math.min(1, 1 / Math.sqrt(mach * mach - 1));
    total = pv.cnaBody + pv.cnaFins * degrade;
    moment = pv.bodyFirstMoment + pv.finFirstMoment * degrade;
    absSum = pv.bodyAbsCna + pv.finAbsCna * Math.abs(degrade);
  } else {
    const groups = publishedNormalGroupsAt(mach, pv.supersonicNormal);
    total = groups.cna;
    moment = groups.moment;
    absSum = groups.absCna;
  }
  // Computational support policy, not measured accuracy: retain the inherited
  // absolute denominator floor; reject cancellation at/below 64 epsilon * Σ|C_i|.
  if (![total, moment, absSum].every(Number.isFinite) || total < NORMAL_SLOPE_SUPPORT_FLOOR
      || total <= NORMAL_CANCELLATION_ULPS * Number.EPSILON * absSum) {
    throw new Error('flight normal model: unsupported total CNalpha; requires C >= 1e-4 and C > 64*epsilon*sumAbs');
  }
  const cp = moment / total;
  if (!Number.isFinite(cp)) throw new Error('flight normal model: derived CP is nonfinite');
  return { cna: total, cp };
}

/** Built-in drag lookup (unchanged default path). */
function aeroAtMach(
  mach: number,
  isPowered: boolean,
  pv: PreparedVehicle
): { totalCd: number; cp: number } {
  const data = isPowered ? pv.aeroPowered : pv.aeroCoasting;
  const curves = data.dragCurves;
  if (mach <= curves[0].mach) return { totalCd: curves[0].totalCd, cp: curves[0].cp };
  if (mach >= curves[curves.length - 1].mach) {
    const last = curves[curves.length - 1];
    return { totalCd: last.totalCd, cp: last.cp };
  }
  for (let i = 0; i < curves.length - 1; i++) {
    if (mach >= curves[i].mach && mach <= curves[i + 1].mach) {
      const f = (mach - curves[i].mach) / (curves[i + 1].mach - curves[i].mach);
      return {
        totalCd: curves[i].totalCd + f * (curves[i + 1].totalCd - curves[i].totalCd),
        cp: curves[i].cp + f * (curves[i + 1].cp - curves[i].cp),
      };
    }
  }
  const last = curves[curves.length - 1];
  return { totalCd: last.totalCd, cp: last.cp };
}

/**
 * Incidence stops being a validity input once aerodynamics are negligible.
 * Near apogee the airspeed tends to zero and the flow angle swings freely,
 * but the largest possible aero force, q·S·(|CNα| + |CD|), is then a small
 * fraction of weight and cannot steer the trajectory. Below this fraction of
 * weight the incidence envelope and the tail-first check do not degrade load
 * validity. Forces and moments are computed exactly as before.
 *
 * Threshold evidence (2026-10-16, merged engine): on the standard presets the
 * pre-deployment >15° incidence points peak at 2.1-8.5% of weight (apogee
 * pitch-over at ~1 m/s), while deliberately unstable controls (Estes Alpha
 * without fins, or with 20% fin span) exceed 15° at 490-1670% of weight near
 * max-q. 10% sits at the low end of that gap; ballistic no-recovery descents
 * and the Spaceport preset coast (>150% of weight) stay classified.
 */
export const AERO_NEGLIGIBLE_WEIGHT_FRACTION = 0.1;

/** Load-level validity classification (master spec §9.3.1 flow validity).
 *  `VALID`: aero table Mach ∈ [0,4]; `EXTRAPOLATED`: 4 < M ≤ 6 (table clamped
 *  at the supersonic endpoint); `UNSUPPORTED`: M > 6. An out-of-domain load is
 *  never silently claimed nominal. This is the kernel StageValidity union:
 *  the adaptive integrator folds per-step reports transactionally. */
export type LoadValidity = StageValidity;

export interface FlightLoadsDetail extends Loads {
  /** Gate-3 variable-inertia derivative; the production assembly always
   *  returns it (differentiated from the production mass law). */
  inertiaDotB: Vec3;
  /** Instantaneous combined CG, meters from nose tip (contract §1.2 origin). */
  combinedCg: number;
  loadValidity: LoadValidity;
  kinematics: {
    airspeed: number;
    mach: number;
    qInf: number;
    /** Signed paired pitch incidence, deg: α = atan2(v_B,z, v_B,y) (contract §6). */
    alphaDeg: number;
    /** Signed paired yaw incidence, deg: β = atan2(v_B,x, hypot(v_B,y, v_B,z)). */
    betaDeg: number;
    /** Signed total incidence (unfolded), deg: atan2(latSpeed, v_B,y). */
    alphaTotalDeg: number;
    /** Incidence that counts toward the free-flight envelope, deg: 0 on the rail,
     *  under a canopy, or while aero forces are negligible (AERO_NEGLIGIBLE_WEIGHT_FRACTION). */
    envelopeAlphaDeg: number;
    latSpeed: number;
    /** Wind-axis drag magnitude D = q S_eff C_D (N). */
    dragAxial: number;
    thrust: number;
    /** Effective aero center of pressure this step (m from nose tip). */
    cp: number;
    /** Effective normal-force slope used this step (/rad); 0 under recovery. */
    cna: number;
  };
}

/** Full flight RHS: thrust + aero forces/moments + gravity + dynamic mass/inertia. */
export function computeFlightLoads(
  tStage: number,
  st: StageKinematicState,
  flags: RecoveryFlags,
  cfg: LoadsAssemblyConfig,
  pv: PreparedVehicle
): FlightLoadsDetail {
  if (!Number.isFinite(tStage)) {
    throw new Error('loads assembly: stage time must be finite');
  }
  // Discrete configuration inputs fail closed by throwing (audit §6.3): a NaN
  // fin cant would otherwise corrupt the roll moment under a VALID flag.
  // Trajectory-state inputs fail closed through the validity classifier.
  if (!Number.isFinite(cfg.finCantRad) || !Number.isFinite(cfg.windSpeedSurface) || !Number.isFinite(cfg.windAzimuthDeg)) {
    throw new Error('loads assembly: wind/cant configuration must be finite');
  }
  if (cfg.dragCdScale !== undefined && (!Number.isFinite(cfg.dragCdScale) || !(cfg.dragCdScale > 0))) {
    throw new Error(`loads assembly: dragCdScale must be a positive finite number (got ${cfg.dragCdScale})`);
  }
  const altASL = cfg.launchAltitudeASL + st.r.z;
  const atmos = flightAtmosphere(cfg, st.r.z);
  const powered = tStage >= 0 && tStage < cfg.motor.burnTime;
  const thrust = getMotorThrustAt(cfg.motor, tStage);
  const motorSt = getMotorMassAt(cfg.motor, tStage);

  // ------------------------------------------------------------------
  // Instantaneous combined CG and mass properties (audit §3.5).
  // Production mass law IS getMotorMassAt: impulse-proportional depletion
  // (m_prop(t) = m_prop,total * (1 - I(t)/I_total)) on the burn interval. The
  // body-frame origin is the instantaneous combined CG ("contract §1.2
  // body frame origin at instantaneous Center of Mass"):
  //   x_c(t) = (m_d x_d + m_m(t) x_m) / (m_d + m_m(t))
  // Both component inertias (dry body AND motor) are parallel-axis
  // translated to x_c — never to the dry baseline CG.
  // ------------------------------------------------------------------
  const mDry = pv.vehicleDryMass;
  const mMot = motorSt.currentMass;
  const mass = mDry + mMot;
  const mRad = cfg.motor.diameter / 2;
  const mLen = cfg.motor.length;
  // Motor centroid half a motor length forward of the mount/vehicle aft end.
  // The motor's forward end must lie inside the vehicle (audit §4.5): a
  // merely-nonnegative centroid can still hang the whole motor off the tail.
  const xMot = pv.motorAftStationFromNose - mLen / 2;
  if (!(xMot - mLen / 2 >= 0)) {
    throw new Error(`loads assembly: motor forward end ${xMot - mLen / 2} m lies outside the vehicle (mount station ${pv.motorAftStationFromNose} m, motor length ${mLen} m)`);
  }
  const xDry = pv.baselineCg;                            // dry vehicle CG, m from nose
  const xC = (mDry * xDry + mMot * xMot) / mass;         // instantaneous combined CG
  const dDry = xDry - xC; // signed axial offsets -> combined CG
  const dMot = xMot - xC;

  // Component inertias about their OWN centroids.
  const Ixx_mot_c = 0.5 * mMot * mRad * mRad;
  const Iyy_mot_c = (mMot * (3 * mRad * mRad + mLen * mLen)) / 12;
  // Total inertia about the instantaneous combined CG (parallel-axis on the
  // axial offset; roll-axial inertia is invariant to axial translation).
  const Ixx = pv.Ixx_dry + Ixx_mot_c;
  const Iyy = pv.Iyy_dry + mDry * dDry * dDry + Iyy_mot_c + mMot * dMot * dMot;
  const Izz = Iyy;

  // ---------------- inertiaDot from the SAME mass law -----------------
  // Differentiating the impulse-proportional depletion (master contract):
  //   dm/dt = -m_prop,total * F(t) / I_total   for 0 <= t < burnTime; 0 after
  // and, because the combined CG moves as the motor drains:
  //   d(x_c)/dt = (dm/dt) * m_d * (x_m - x_d) / (m_d + m_m)^2
  // with d_d = x_d - x_c, d_m = x_m - x_c both satisfying d(d)/dt = -d(x_c)/dt:
  //   d(m_d d_d^2)/dt = 2 m_d d_d (d_d_dot)
  //   d(m_m d_m^2)/dt = (dm/dt) d_m^2 + 2 m_m d_m (d_m_dot)
  // (the audit §3.5 factor-of-two defect came from "2 dm d^2" at CONSTANT
  //  offset — here the offset moves, so both terms of the product rule appear
  //  exactly once and the reference motion is included).
  const dmDt = getMotorMassFlowAt(cfg.motor, tStage);
  const dIyy_mot_c_dt = ((3 * mRad * mRad + mLen * mLen) / 12) * dmDt;
  const xCDot = (dmDt * mDry * (xMot - xDry)) / (mass * mass);
  const dDryDot = -xCDot;
  const dMotDot = -xCDot;
  const dIyy = dIyy_mot_c_dt + 2 * mDry * dDry * dDryDot + dmDt * dMot * dMot + 2 * mMot * dMot * dMotDot;
  const dIxx_mot_dt = 0.5 * mRad * mRad * dmDt;
  // inertias stored as {pitch, roll, yaw} in kernel convention
  const inertiaDotB = { x: dIyy, y: dIxx_mot_dt, z: dIyy };

  const R = quaternionToMatrix({ w: st.q.w, x: st.q.x, y: st.q.y, z: st.q.z });
  const wind = cfg.windOverride ?? getWindVectorAt(st.r.z, cfg.windSpeedSurface, cfg.windAzimuthDeg);
  const relWorld = { x: st.v.x - wind.x, y: st.v.y - wind.y, z: st.v.z - wind.z };
  const relBody = rotateWorldToBody(R, relWorld);
  const airspeed = Math.sqrt(relBody.x * relBody.x + relBody.y * relBody.y + relBody.z * relBody.z);
  const mach = airspeed / atmos.speedOfSound;
  const qInf = 0.5 * atmos.density * airspeed * airspeed;
  const latSpeed = Math.sqrt(relBody.x * relBody.x + relBody.z * relBody.z);
  // Certified signed PAIRED incidence (contract §6) — α about the X_B pitch
  // axis, β about the Z_B yaw axis. Never folded, never clamped.
  const alpha = Math.atan2(relBody.z, relBody.y);
  const beta = Math.atan2(relBody.x, Math.sqrt(relBody.y * relBody.y + relBody.z * relBody.z));
  const alphaTotal = Math.atan2(latSpeed, relBody.y); // unfolded incidence magnitude
  const alphaTotalDeg = (alphaTotal * 180) / Math.PI;

  // Airframe drag from the modeled transonic curves; recovery canopies
  // replace the drag exactly as before.
  let cd = aeroAtMach(mach, powered, pv).totalCd;
  let effArea = pv.refArea;
  // Recovery is LIVE only when a canopy exists AND its deployment flag is set
  // (audit §5.4): flags alone must never suppress airframe loads on a vehicle
  // with no parachute component.
  const drogueLive = flags.drogueDeployed && pv.drogue !== undefined;
  const mainLive = flags.mainDeployed && pv.mainChute !== undefined;
  if (mainLive && pv.mainChute) {
    effArea = (Math.PI / 4) * Math.pow(pv.mainChute.diameter, 2);
    cd = pv.mainChute.cd || 1.5;
  } else if (drogueLive && pv.drogue) {
    effArea = (Math.PI / 4) * Math.pow(pv.drogue.diameter, 2);
    cd = pv.drogue.cd || 0.8;
  } else if (cfg.dragCdScale !== undefined && cfg.dragCdScale !== 1) {
    // Field calibration: scale the airframe branch only. Canopy drag constants
    // are declared empirical values and are never touched.
    cd = cd * cfg.dragCdScale;
  }
  const dragAxial = qInf * effArea * cd; // wind-axis drag magnitude (N)
  // Fin/body Mach response with force-weighted CP (audit §5.2): the normal
  // slope and its moment station come from one consistent Barrowman
  // reweighting — never a whole-vehicle scale plus an independent CP shift.
  const slope = normalSlopeAtMach(mach, pv);
  // Validity belongs to the ACTIVE aerodynamic model. Free-flight slender-
  // body loads are nominal only through M=4 and 15° total incidence; the
  // transition envelope ends at M=6 or 30°. Recovery uses the canopy drag
  // model (constant canopy CD, declared empirical), so body incidence is not
  // a validity input while a chute is live — but the canopy domain itself is
  // RESTRICTED (audit §5.2): nominal only through Mach 1, extrapolated to
  // Mach 2, unsupported beyond (no inflation/shock validation exists).
  // Rail-bound stages likewise exclude incidence (contact dynamics carry
  // transverse loads) but keep every other check. The ISA atmosphere branches
  // end at 20 km: higher altitudes extrapolate, then leave the envelope.
  // Non-finite kinematics fail closed: NaN comparisons must never fall
  // through to VALID — and the classifier covers every state input, not just
  // Mach/airspeed/incidence (audit §5.3: nonfinite rates must not classify
  // VALID even when the kernel later rejects the resulting loads).
  const recovery = drogueLive || mainLive;
  const railBound = cfg.railBound === true;
  const incidenceForValidity = recovery || railBound ? 0 : alphaTotalDeg;
  const statesFinite =
    Number.isFinite(st.r.x) && Number.isFinite(st.r.y) && Number.isFinite(st.r.z) &&
    Number.isFinite(st.v.x) && Number.isFinite(st.v.y) && Number.isFinite(st.v.z) &&
    Number.isFinite(st.w.x) && Number.isFinite(st.w.y) && Number.isFinite(st.w.z) &&
    Number.isFinite(st.q.w) && Number.isFinite(st.q.x) && Number.isFinite(st.q.y) && Number.isFinite(st.q.z);
  const canopyClass: LoadValidity | null = !recovery
    ? null
    : mach > 2.0 ? 'UNSUPPORTED' : mach > 1.0 ? 'EXTRAPOLATED' : null;
  // Atmosphere domain: the ISA branches end at 20 km; higher altitudes
  // extrapolate, then leave the envelope.
  const altitudeClass: LoadValidity | null =
    altASL > 100000 ? 'UNSUPPORTED' : altASL > 20000 ? 'EXTRAPOLATED' : null;
  // Classification order: nonfinite → unsupported model domains (canopy,
  // altitude) → free-flight Mach/incidence envelope. Each domain contributes
  // its own worst case; domains never mask one another.
  const domainWorst = (a: LoadValidity | null, b: LoadValidity | null): LoadValidity | null => {
    if (a === 'UNSUPPORTED' || b === 'UNSUPPORTED') return 'UNSUPPORTED';
    if (a === 'EXTRAPOLATED' || b === 'EXTRAPOLATED') return 'EXTRAPOLATED';
    return a ?? b;
  };
  // Bound on the total aero force (normal at any incidence plus axial) vs weight.
  const aeroNegligible =
    !recovery && qInf * pv.refArea * (Math.abs(slope.cna) + Math.abs(cd)) < AERO_NEGLIGIBLE_WEIGHT_FRACTION * mass * 9.80665;
  const envelopeIncidence = aeroNegligible ? 0 : incidenceForValidity;
  const envelope: LoadValidity =
    mach > 6.0 || envelopeIncidence > 30.0
      ? 'UNSUPPORTED'
      : mach > 4.0 || envelopeIncidence > 15.0
        ? 'EXTRAPOLATED'
        : 'VALID';
  let loadValidity: LoadValidity =
    !statesFinite || !Number.isFinite(cfg.launchAltitudeASL) || !Number.isFinite(mach) || !Number.isFinite(incidenceForValidity) || !Number.isFinite(airspeed)
      ? 'UNSUPPORTED'
      : (domainWorst(domainWorst(canopyClass, altitudeClass), envelope) ?? 'VALID');
  // Wind-axis -> body transform (audit §3.6): the COMPLETE drag vector
  //   F_D,B = -D * v_air,B / |v_air,B|
  // opposes the air-relative velocity in EVERY channel (not merely the axial
  // one), in free flight and on the parachute path alike. The body-normal
  // force (transverse plane, slender-body normal slope) is added alongside —
  // never substituted for the transverse drag components.
  let aeroBody = { x: 0.0, y: 0.0, z: 0.0 };
  let cna = 0.0;
  // Model-domain handling (audit §6B): slender-body nose-first aero is
  // undefined for DOMINANT reverse axial flow — flow coming from a cone
  // within 45° of the pure aft axis. In free flight such a load fails closed
  // at the validity flag; rail-bound reverse flow is contact regime
  // (seated/tailwind), not a free-flight model violation.
  const tailFirstFreeFlight = !recovery && !railBound && relBody.y < 0.0 && -relBody.y >= latSpeed;
  if (tailFirstFreeFlight && !aeroNegligible) {
    loadValidity = 'UNSUPPORTED';
  }
  if (airspeed > 1e-6) {
    const invV = 1.0 / airspeed;
    aeroBody.x = -dragAxial * relBody.x * invV;
    aeroBody.y = -dragAxial * relBody.y * invV;
    aeroBody.z = -dragAxial * relBody.z * invV;
    // Body-normal force: transverse-plane resistance q S C_Nα sin(α_total)
    // with the vehicle AND Mach dependent slope (audit §3.6 — cna = 12 gone).
    // Free flight only, and only inside the slender-body model domain: in
    // recovery the canopy constrains the body, and in dominant reverse flow
    // the normal-force law is undefined — both suppress it (canopy-constrained
    // body / blunt-base drag only).
    if (!recovery && !tailFirstFreeFlight) {
      cna = slope.cna;
      if (latSpeed > 1e-9) {
        const normalMag = qInf * pv.refArea * cna * Math.sin(alphaTotal);
        const invLat = 1.0 / latSpeed;
        aeroBody.x += -normalMag * relBody.x * invLat;
        aeroBody.z += -normalMag * relBody.z * invLat;
      }
    }
  }

  const forceBodyN = rotateBodyToWorld(R, { x: aeroBody.x, y: aeroBody.y + thrust, z: aeroBody.z });
  forceBodyN.z -= mass * 9.80665;

  // Static aero moment arm from the INSTANTANEOUS combined CG (audit §3.5) —
  // never from the dry baseline CG. Under a live recovery canopy the drag
  // acts through the suspension lines, NOT the airframe pressure center, so
  // the cp-based static moment is zero there (audit §5.4: assigning the
  // airframe CP moment to canopy drag is unphysical); rate damping remains.
  const dStatic = recovery ? 0 : slope.cp - xC;
  const roll = st.w.y;
  const pitch = st.w.x;
  const yaw = st.w.z;
  // Damping moments scale with airspeed (q S L² ∝ V): at zero airspeed the
  // damping must vanish — no Math.max(1, airspeed) floor (audit §3.6).
  const pitchDamp = 0.5 * atmos.density * airspeed * pv.refArea * pv.totalLength * pv.totalLength * 1.5 * pitch;
  const yawDamp = 0.5 * atmos.density * airspeed * pv.refArea * pv.totalLength * pv.totalLength * 1.5 * yaw;
  // Roll damping (contract §6 convention): L_p = q S d C_lp p d / (2 V)
  // = 0.25 ρ V S d² C_lp p — V-cancelled form vanishes at V = 0.
  const clp = 4.0; // roll-damping coefficient derivative (screened empirical)
  const rollDamp = 0.25 * atmos.density * airspeed * pv.refArea * pv.rBody * pv.rBody * clp * roll;
  const rollTorque = qInf * pv.refArea * pv.rBody * Math.sin(cfg.finCantRad) * 4.0;

  const momentB = {
    x: -(dStatic * aeroBody.z) - pitchDamp,
    y: rollTorque - rollDamp,
    z: (dStatic * aeroBody.x) - yawDamp,
  };

  return {
    forceN: { x: forceBodyN.x, y: forceBodyN.y, z: forceBodyN.z },
    momentB,
    inertiaB: { x: Iyy, y: Ixx, z: Izz }, // kernel {pitch, roll, yaw}
    inertiaDotB,
    mass,
    combinedCg: xC,
    loadValidity,
    kinematics: {
      airspeed,
      mach,
      qInf,
      alphaDeg: (alpha * 180) / Math.PI,
      betaDeg: (beta * 180) / Math.PI,
      alphaTotalDeg,
      envelopeAlphaDeg: envelopeIncidence,
      latSpeed,
      dragAxial,
      thrust,
      cp: slope.cp,
      cna,
    },
  };
}
