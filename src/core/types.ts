/**
 * Astraea Core Vehicle Specification Types
 * Normalized Axial Component Tree (Single Source of Truth)
 */

export type NoseconeShape =
  | 'conical'
  | 'ogive'
  | 'parabolic'
  | 'vonkarman'
  | 'elliptical'
  | 'lvhaack'
  | 'powerlaw'
  | 'secantogive';

export type FinCrossSection = 'square' | 'rounded' | 'double_wedge' | 'airfoil';

export interface Material {
  id: string;
  name: string;
  density: number; // kg/m^3
  // Optional structural properties. Structural calculations fail closed when a
  // material lacks the value they need (see src/aero/finStructure.ts).
  youngsModulusGPa?: number; // Young's (elastic) modulus; flexural modulus for laminates
  yieldStrengthMPa?: number; // yield strength; flexural strength used as the failure proxy for brittle materials
}

export const STANDARD_MATERIALS: Record<string, Material> = {
  // Structural values from published datasheets:
  //   cardboard   – kraft liner / corrugated board structural proxy
  //   fiberglass  – NEMA G10/FR-4 flexural LW: 2.7 Msi, 55 kpsi
  //   carbonfiber – quasi-isotropic 0/90/+-45 laminate, 60% Vf (flexural modulus 50-75 GPa, strength 500-900 MPa)
  //   balsa       – USDA Wood Handbook @ 0.16 specific gravity (0.55 Msi MOE, 2.3 ksi MOR)
  //   plywood     – aircraft-grade birch, parallel to face grain (1.6 Msi, 10 ksi)
  //   aluminum    – 6061-T6 wrought (ASM/MatWeb)
  //   pla/abs/petg – bulk resin datasheet values; printed parts may run lower interlayer strength
  cardboard: { id: 'cardboard', name: 'Kraft Cardboard', density: 680, youngsModulusGPa: 5.0, yieldStrengthMPa: 8.0 },
  fiberglass: { id: 'fiberglass', name: 'G10 Fiberglass', density: 1850, youngsModulusGPa: 18.6, yieldStrengthMPa: 380 },
  carbonfiber: { id: 'carbonfiber', name: 'Carbon Fiber', density: 1550, youngsModulusGPa: 55.0, yieldStrengthMPa: 700 },
  balsa: { id: 'balsa', name: 'Balsa Wood', density: 160, youngsModulusGPa: 3.8, yieldStrengthMPa: 15.9 },
  plywood: { id: 'plywood', name: 'Aircraft Plywood', density: 680, youngsModulusGPa: 11.0, yieldStrengthMPa: 69 },
  aluminum: { id: 'aluminum', name: '6061-T6 Aluminum', density: 2700, youngsModulusGPa: 68.9, yieldStrengthMPa: 276 },
  pla_3dprint: { id: 'pla_3dprint', name: 'PLA 3D Print', density: 1250, youngsModulusGPa: 3.5, yieldStrengthMPa: 60 },
  abs_3dprint: { id: 'abs_3dprint', name: 'ABS 3D Print', density: 1040, youngsModulusGPa: 2.3, yieldStrengthMPa: 40 },
  petg_3dprint: { id: 'petg_3dprint', name: 'PETG 3D Print', density: 1270, youngsModulusGPa: 2.1, yieldStrengthMPa: 50 },
};

export type ComponentType =
  | 'nosecone'
  | 'bodytube'
  | 'transition'
  | 'trapezoidfinset'
  | 'ellipticalfinset'
  | 'freeformfinset'
  | 'masscomponent'
  | 'parachute'
  | 'internal';

export interface BaseComponent {
  id: string;
  name: string;
  type: ComponentType;
  materialId: string;
  massOverride?: number; // In kg, if specified overrides calculated material mass
  /** `file-density`: computed from an imported material density, not weighed. */
  massOverrideSource?: 'file-density';
  cgOverride?: number;   // In meters relative to component front
  /** `geometry`: the part's own centroid, kept beside a mass override; not measured. */
  cgOverrideSource?: 'geometry';
  color?: string;
  comment?: string;
}

export interface NoseconeComponent extends BaseComponent {
  type: 'nosecone';
  shape: NoseconeShape;
  length: number;          // meters
  baseDiameter: number;    // meters
  wallThickness: number;   // meters
  isHollow: boolean;
  /**
   * Power Law exponent `n` in `[0, 1]` (default `0.5`). Used when `shape === 'powerlaw'`.
   */
  shapeParameter?: number;
  /**
   * Secant Ogive radius ratio `k = rho / rho_tan >= 1.0` (default `1.5`, where
   * `k = 1.0` equals tangent ogive and `k -> infinity` approaches conical).
   * Used when `shape === 'secantogive'`.
   */
  ogiveRadiusRatio?: number;
  /**
   * Blunt tip radius, meters. Absent is a sharp tip. Used by the built-up
   * method's wave-drag term above about Mach 0.9; it changes neither the drawn
   * nose, the mass nor the legacy model.
   */
  tipRadius?: number;
}

export interface BodyTubeComponent extends BaseComponent {
  type: 'bodytube';
  length: number;          // meters
  outerDiameter: number;   // meters
  innerDiameter: number;   // meters
  isMotorMount?: boolean;
  /** Normalized id of the motor seated at this tube's aft (RockSim motor reference). */
  assignedMotorId?: string;
  /** Rail-guide button diameter, meters; absent = no rail guide. */
  railGuideDiameter?: number;
  /** Rail-guide button height above the tube surface, meters. */
  railGuideHeight?: number;
  /** Launch-lug inner diameter, meters; absent = no launch lug. */
  launchLugDiameter?: number;
  /** Launch-shoe frontal area, square meters; absent = no launch shoe. */
  launchShoeArea?: number;
}

export type TransitionShape = 'conical' | 'ogive' | 'parabolic' | 'haack' | 'elliptical';

export interface TransitionComponent extends BaseComponent {
  type: 'transition';
  length: number;          // meters
  foreDiameter: number;    // meters
  aftDiameter: number;     // meters
  wallThickness: number;   // meters
  isHollow: boolean;
  /** Optional profile shape; absent defaults to 'conical'. Curved shapes route into smooth boattail drag. */
  shape?: TransitionShape;
}

/**
 * Fin airfoil sections the calibrated drag method defines. A section name is
 * independent of `crossSection` (the planform/thickness family) and overrides
 * the section the method would otherwise derive from it.
 */
export const AIRFOIL_SECTION_NAMES = [
  'Double Wedge',
  'Hexagonal',
  'Single Wedge',
  'Hexagonal Blunt Base',
  'Biconvex',
  'Subsonic NACA',
  'Rounded',
  'Square',
] as const;

export interface TrapezoidFinSetComponent extends BaseComponent {
  type: 'trapezoidfinset';
  finCount: number;        // e.g. 3 or 4
  rootChord: number;       // meters along body tube
  tipChord: number;        // meters
  span: number;            // meters (height perpendicular to body)
  sweepLength: number;     // meters (axial distance from root leading edge to tip leading edge)
  thickness: number;       // meters
  crossSection: FinCrossSection;
  axialOffset: number;     // meters from parent body tube front (usually placed near aft)
  /** Calibrated section name (see AIRFOIL_SECTION_NAMES); absent = derived from crossSection. */
  airfoilSection?: string;
  /** Leading-edge bevel depth, meters (the method's fx1); absent = 0. */
  leadingEdgeBevel?: number;
  /** Trailing-edge bevel depth, meters (the method's fx3, applied above Mach 1); absent = 0. */
  trailingEdgeBevel?: number;
  /** Leading-edge rounding radius, meters; absent = 0. */
  leadingEdgeRadius?: number;
}

export interface EllipticalFinSetComponent extends BaseComponent {
  type: 'ellipticalfinset';
  finCount: number;
  rootChord: number;       // meters
  span: number;            // meters
  thickness: number;       // meters
  axialOffset: number;     // meters from parent body tube front
}

/** One vertex of a freeform fin planform, meters (see FreeformFinSetComponent). */
export interface FinPoint {
  x: number;
  y: number;
}

/**
 * Fin set with an arbitrary planform (OpenRocket `freeformfinset`). `points`
 * is the planform of one fin as a polygon in the fin plane: x aft along the
 * body axis from the root leading edge, y outward from the body surface. The
 * first point is the root leading edge (0, 0), the last the root trailing edge
 * (rootChord, 0); every point between lies strictly outboard (y > 0) and the
 * polygon is simple with one material interval at every span station
 * (validated in `src/aero/finPlanform.ts`).
 */
export interface FreeformFinSetComponent extends BaseComponent {
  type: 'freeformfinset';
  finCount: number;
  points: FinPoint[];
  thickness: number;       // meters
  crossSection: FinCrossSection;
  axialOffset: number;     // meters from parent body tube front (root leading edge)
}

export interface MassComponent extends BaseComponent {
  type: 'masscomponent';
  mass: number;            // kg
  length: number;          // meters
  axialOffset: number;     // meters from parent body tube front
  /**
   * Bounding cross-section of an avionics sled or other carried load (Q3):
   * user-entered, meters. Absent = unknown (drawn schematically, never
   * guessed). v1: not carried by .ork/.rkt round-trips.
   */
  widthM?: number;
  /** Bounding cross-section height, meters (see widthM). */
  heightM?: number;
}

export interface ParachuteComponent extends BaseComponent {
  type: 'parachute';
  diameter: number;        // meters
  cd: number;              // drag coefficient, typically 0.8 - 1.5
  mass: number;            // kg
  axialOffset: number;     // meters from parent body tube front
  /**
   * User-entered packed envelope of the folded chute (Q2), meters. Absent =
   * missing: the chute is listed but excluded from clearance math and drawn
   * schematically, never sized by a physics-free heuristic. v1: not carried
   * by .ork/.rkt round-trips.
   */
  packedLengthM?: number;
  /** Packed envelope diameter, meters (see packedLengthM). */
  packedDiameterM?: number;
  /**
   * Which deployment event opens this chute: the drogue opens at apogee, the
   * main at the workspace main-deploy altitude. Absent = automatic, today's
   * rule by list order (first chute = drogue, second = main, a single chute
   * serves as both; `sim/parachuteRoles.ts`), so files written before this
   * field fly exactly as they did. A set role wins over position, so reordering
   * parts cannot swap the drogue and the main.
   */
  deployRole?: ParachuteDeployRole;
  /**
   * Optional altitude-triggered deployment height (meters AGL) imported from
   * or exported to OpenRocket (`<deployevent>altitude</deployevent>` +
   * `<deployaltitude>`). Retained on import so callers and `.ork` round-trips
   * preserve the design's deployment altitude instead of silently defaulting
   * to 250 m.
   */
  deployAltitudeM?: number;
}

/** Internal structural parts (OpenRocket inner components). */
export const INTERNAL_PART_KINDS = ['innertube', 'tubecoupler', 'centeringring', 'bulkhead', 'engineblock', 'shockcord', 'streamer'] as const;
export type InternalPartKind = (typeof INTERNAL_PART_KINDS)[number];

/** Plain names for the internal part kinds. */
export const INTERNAL_PART_LABELS: Readonly<Record<InternalPartKind, string>> = {
  innertube: 'Inner tube',
  tubecoupler: 'Tube coupler',
  centeringring: 'Centering ring',
  bulkhead: 'Bulkhead',
  engineblock: 'Engine block',
  shockcord: 'Shock cord',
  streamer: 'Streamer',
};

/**
 * An internal structural part: mass and position only, never aerodynamics.
 * Annular parts (inner tube, coupler, centering ring, bulkhead, engine block)
 * get their mass from the material and the annulus `outerDiameter`,
 * `innerDiameter`, `length` in the engine; shock cords and streamers carry a
 * declared `mass`. Placed like mass components: `axialOffset` from the front
 * of the last body tube before it.
 */
export interface InternalComponent extends BaseComponent {
  type: 'internal';
  part: InternalPartKind;
  length: number;          // meters (cord/streamer: packed length)
  outerDiameter?: number;  // meters (annular parts)
  innerDiameter?: number;  // meters (annular parts; bulkhead 0)
  mass?: number;           // kg (shock cord, streamer)
  axialOffset: number;     // meters from parent body tube front
  /** The OpenRocket motor mount flag on an inner tube: its bore limits the motor diameter. */
  isMotorMount?: boolean;
  /** Streamer drag coefficient and strip size, kept from the file for reference. */
  stripLengthM?: number;
  stripWidthM?: number;
}

/** Deployment event a parachute is bound to (see ParachuteComponent.deployRole). */
export type ParachuteDeployRole = 'drogue' | 'main';

export type RocketComponent =
  | NoseconeComponent
  | BodyTubeComponent
  | TransitionComponent
  | TrapezoidFinSetComponent
  | EllipticalFinSetComponent
  | FreeformFinSetComponent
  | MassComponent
  | ParachuteComponent
  | InternalComponent;

/**
 * Surface finishes the calibrated drag method knows, from smoothest to
 * roughest. Stored by name so a project stays readable without the engine's
 * roughness table.
 */
export const SURFACE_FINISH_NAMES = [
  'Smooth (Zero Roughness)',
  'Polished',
  'Sheet Metal',
  'Smooth Paint',
  'Camouflage Paint',
  'Rough Camouflage Paint',
  'Galvanized Metal',
  'Cast Iron (Very Rough)',
] as const;

/**
 * Transonic drag-rise & supersonic boattail pressure-drag formulation for the
 * calibrated built-up method:
 * - `'rans_matrix_a'`: Astraea 1.1 Matrix A RANS-calibrated C¹ monotonic
 *   transonic S-curve (M 0.80–1.05) + juncture-aware Ackeret boattail law.
 * - `'classic_oracle'`: Classic Rogers/RASAero parity ramp (M 0.90–1.05) +
 *   legacy boattail correlation.
 * Both are bit-for-bit identical for all subsonic Mach <= 0.80.
 */
export const TRANSONIC_BOATTAIL_MODELS = ['rans_matrix_a', 'classic_oracle'] as const;
export type TransonicBoattailModel = (typeof TRANSONIC_BOATTAIL_MODELS)[number];

export interface RocketVehicle {
  id: string;
  name: string;
  version: string;
  author: string;
  notes?: string;
  components: RocketComponent[];
  /** Launch site the vehicle flies from. Absent = sea level, standard day. */
  launchSite?: LaunchSite;
  /** Surface finish name (see SURFACE_FINISH_NAMES); absent = smooth/zero roughness. */
  surfaceFinish?: string;
  /** Force turbulent boundary-layer flow; absent = the method's laminar default. */
  forceTurbulentFlow?: boolean;
  /** Nozzle exit diameter, meters; absent = no sustainer nozzle. */
  nozzleExitDiameter?: number;
  /** Transonic & supersonic boattail drag model; absent = method default. */
  transonicBoattailModel?: TransonicBoattailModel;
  /** Air brakes (coverage-10pct R10); absent = none. */
  airbrakes?: Airbrakes;
  /** Serial stages (coverage-10pct R8); absent = a single-stage vehicle. */
  staging?: VehicleStaging;
  /**
   * Measured mass and CG (collegiate 1.0): a weighed and balanced rocket, or
   * one section of it, replaces the estimated mass properties of the parts it
   * covers, lighter or heavier. Absent = estimated mass properties only. See
   * MeasuredMassGroup and crates/astraea-core/src/measured_mass.rs.
   */
  measuredMass?: MeasuredMassGroup[];
  /**
   * Use the declared nozzle exit diameter for the in-flight back-pressure
   * thrust term. `true` = on, for every drag choice. Absent = the drag choice
   * decides: under the built-up default (no `flightDragSource`) a declared nozzle
   * exit inside the engine's flight domain is carried automatically (spec
   * Amendment 4); under an explicit drag choice the flight never reads the aero
   * nozzle. `false` = the explicit "off", written only to turn that automatic
   * default off; it is the one value an older build refuses (see RESULT.md).
   */
  nozzleBackPressureThrust?: boolean;
  /**
   * Fly this rocket's axial drag with the built-up method (beta) instead of the
   * legacy 25-station build-up tables. Absent = the legacy tables, exactly as
   * before. `'calibrated'` is only usable together with a built-up aero-model
   * selection. `'legacy'` is the explicit choice of the legacy tables; it flies
   * exactly like an absent field today and keeps meaning legacy if the default
   * for an absent field ever changes. Read it only through
   * `effectiveFlightDragSource` (application/caseResolver).
   */
  flightDragSource?: 'calibrated' | 'legacy';
}

/**
 * Launch-site conditions. Altitude is the pad elevation ASL and feeds every
 * flight as the atmosphere's base altitude.
 */
/**
 * Air brakes: extra axial drag CD(level, Mach) × refAreaM2 while deployed
 * (never under a parachute). Exactly one of `schedule` (time since launch s,
 * level 0..1; closed outside it) or `targetApogeeM` (deploys after burnout in
 * proportion to the predicted closed-brake overshoot, full open at `bandM`,
 * default 5 % of the target).
 */
export interface Airbrakes {
  refAreaM2: number;
  /** Deployment levels of the CD rows, rising from 0 to 1. */
  levels: number[];
  /** Mach values of the CD columns, rising. */
  machs: number[];
  /** cd[i][j] at levels[i], machs[j]. */
  cd: number[][];
  schedule?: [number, number][];
  targetApogeeM?: number;
  bandM?: number;
  /** When deployed, the table CD replaces the airframe drag (whole-vehicle table). */
  overrideAirframeDrag?: boolean;
}

/**
 * Serial stages of a vehicle, top (sustainer) first. The motor chosen for the
 * vehicle flies the bottom stage; every upper stage carries its own motor
 * record so the project stays self-contained. Flight stage j flies stages
 * 0..N−1−j (see `application/staging.ts`).
 */
/**
 * One measurement. `componentIds` absent or empty = the whole vehicle without
 * its motor. A measured mass scales the covered parts' estimated masses (their
 * CG unchanged); a measured CG shifts their mass stations together (their mass
 * unchanged). Groups apply in order, inner first.
 */
export interface MeasuredMassGroup {
  name: string;
  componentIds?: string[];
  /** Measured total mass of the group, kg (motor excluded). */
  massKg?: number;
  /** Measured CG, metres from the group's front station (the nose tip for the whole vehicle). */
  cgFromFrontM?: number;
  /** Where the numbers came from: typed in by the team, or an OpenRocket override. */
  source: 'measured' | 'openrocket';
}

export interface VehicleStaging {
  stages: VehicleStage[];
}

export interface VehicleStage {
  name: string;
  /** Component ids of this stage, in vehicle order. */
  componentIds: string[];
  /** Upper stages only: the motor this stage flies (the bottom stage uses the vehicle's motor). */
  motor?: import('../propulsion/motorDatabase').MotorSpec;
  /** From the stage below separating to this stage's ignition, s. */
  ignitionDelayS: number;
  /** From this stage's burnout to its separation from the stage above, s (bottom-most first). */
  separationDelayS: number;
  /** Opt-in upper-stage ignition tilt lockout (zenith angle from vertical, degrees). Absent = no lockout. */
  maxIgnitionTiltDeg?: number;
}

export interface LaunchSite {
  /** meters above sea level */
  altitudeM: number;
  /**
   * Pad air temperature, °C. Absent = the product standard atmosphere (ISA-1976).
   * The engine owns the supported domain and refuses an out-of-domain value
   * with its own text; this value is never clamped.
   */
  temperatureC?: number;
}

export interface ComponentContribution {
  id: string;
  name: string;
  type: ComponentType;
  mass: number;          // kg
  cg: number;            // meters from nose tip
  cp?: number;           // meters from nose tip
  cna?: number;          // normal force derivative per radian
  axialStart: number;    // meters from nose tip
  axialEnd: number;      // meters from nose tip
}

export interface StabilityAnalysis {
  totalLength: number;            // meters
  maxDiameter: number;            // meters
  referenceDiameter: number;      // meters (typically body tube diameter)
  totalMass: number;              // kg
  cg: number;                     // meters from nose tip
  cp: number;                     // meters from nose tip
  staticMarginCalibers: number;   // (cp - cg) / refDiameter
  totalCNa: number;               // normal force derivative
  isStable: boolean;              // margin >= 1.0 caliber
  isOverStable: boolean;          // margin > 3.0 calibers (windcocking risk)
  contributions: ComponentContribution[];
  /** Set when the slope is unsupported: cp/margin are NaN and no verdict holds. */
  cpUnavailable?: string;
  /** Present only when the built-up provider produced the totals. */
  modelId?: string;
  modelVersion?: string;
  /** True when the totals have no labelled component breakdown under this model. */
  breakdownUnavailable?: boolean;
}
