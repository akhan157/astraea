/**
 * Astraea Mass & Center of Gravity Aggregator
 * Computes component volumes, material masses, and whole-vehicle CG & MOI.
 */

import {
  RocketVehicle,
  STANDARD_MATERIALS,
  NoseconeComponent,
  BodyTubeComponent,
  TransitionComponent,
  TrapezoidFinSetComponent,
  EllipticalFinSetComponent,
  FreeformFinSetComponent,
  MeasuredMassGroup,
} from './types';
import { analyzeFreeformPlanform } from '../aero/finPlanform';
import {
  lvHaackVolumeAndCgFrac,
  powerLawVolumeAndCgFrac,
  resolveOgiveRadiusRatio,
  resolvePowerLawExponent,
  secantOgiveProperties,
} from './noseGeometry';

export interface ComponentMassResult {
  id: string;
  mass: number;         // kg
  localCG: number;      // meters from component front
  globalCG: number;     // meters from nose tip
  axialStart: number;   // meters from nose tip
  axialEnd: number;     // meters from nose tip
  length: number;       // meters
}

export interface VehicleMassRollup {
  totalMass: number;    // kg
  cg: number;           // meters from nose tip
  totalLength: number;  // meters
  maxDiameter: number;  // meters
  referenceDiameter: number; // meters (typically body tube diameter)
  components: ComponentMassResult[];
}

/**
 * Fail-closed geometry: nonfinite or nonpositive structural dimensions throw
 * rather than clamping into a silently nominal mass model (audit §4.3).
 */
function requireFinitePositive(value: number, what: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`vehicle geometry: ${what} must be finite and positive (got ${value})`);
  }
}

function requireFiniteNonNegative(value: number, what: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`vehicle geometry: ${what} must be finite and non-negative (got ${value})`);
  }
}

/**
 * Axial offset that fails closed on NaN (audit §5.4): `?? 0` keeps the
 * absent-offset default, but a present nonfinite offset throws instead of
 * hiding behind `|| 0`.
 */
function axialOffsetOf(comp: { axialOffset?: unknown }, id: string): number {
  const v = comp.axialOffset ?? 0;
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new Error(`vehicle geometry: component '${id}' axialOffset must be finite (got ${String(comp.axialOffset)})`);
  }
  return v;
}
/**
 * Calculates mass and CG for a nosecone
 */
function computeNoseconeMass(comp: NoseconeComponent, materialDensity: number): { mass: number; localCG: number } {
  // Geometry validates BEFORE any override branch (audit §5.4/Round-18): an
  // override replaces mass, never structural integrity for the axial chain.
  // A present-but-invalid override (NaN/±Inf/nonpositive) throws rather than
  // falling through or returning unphysical mass.
  requireFinitePositive(comp.length, 'nosecone length');
  requireFinitePositive(comp.baseDiameter, 'nosecone baseDiameter');
  if (comp.cgOverride !== undefined && !Number.isFinite(comp.cgOverride)) {
    throw new Error(`vehicle geometry: nosecone cgOverride must be finite (got ${comp.cgOverride})`);
  }
  if (comp.massOverride !== undefined && !(comp.massOverride >= 0 && Number.isFinite(comp.massOverride))) {
    throw new Error(`vehicle geometry: nosecone massOverride must be finite and non-negative (got ${comp.massOverride})`);
  }
  if (comp.shape === 'powerlaw') {
    resolvePowerLawExponent(comp.shapeParameter);
  }
  if (comp.shape === 'secantogive') {
    resolveOgiveRadiusRatio(comp.ogiveRadiusRatio);
  }
  if (comp.isHollow) {
    const wall = comp.wallThickness;
    if (!Number.isFinite(wall) || !(wall > 0) || !(wall < comp.baseDiameter / 2)) {
      throw new Error(`vehicle geometry: hollow nosecone needs 0 < wallThickness < radius (got ${wall})`);
    }
  }
  if (comp.massOverride !== undefined) {
    const cg = comp.cgOverride !== undefined ? comp.cgOverride : comp.length * 0.55;
    return { mass: comp.massOverride, localCG: cg };
  }

  const r = comp.baseDiameter / 2;
  const l = comp.length;
  // (3L/4); paraboloid volume ½πR²L is exact with centroid 2L/3 from the tip
  // (∫x·x dx/∫x dx over the solid of y² ∝ x). Ogive/von Kármán/elliptical
  // fractions below are documented engineering approximations for those
  // profiles — not exact centroids — and are excluded from certified
  // mass-property claims (see runManifest.unsupportedScope).
  let volume: number;
  let centroidFrac: number;

  switch (comp.shape) {
    case 'conical':
      volume = (1 / 3) * Math.PI * r * r * l;
      centroidFrac = 0.75;
      break;
    case 'ogive': {
      // Exact tangent-ogive solid of revolution (secant ogive with k = 1.0).
      const props = secantOgiveProperties(l, r, 1.0);
      volume = props.volume;
      centroidFrac = props.solidCgFrac;
      break;
    }
    case 'parabolic':
      volume = 0.5 * Math.PI * r * r * l;
      centroidFrac = 2 / 3;
      break;
    case 'vonkarman':
      // Exact Haack C = 0 solid of revolution: V = (1/2) pi r^2 L, CG = (11/16) L.
      volume = 0.5 * Math.PI * r * r * l;
      centroidFrac = 11 / 16;
      break;
    case 'elliptical':
      // Exact prolate half-ellipsoid: V = (2/3) pi r^2 L, CG = (5/8) L.
      volume = (2 / 3) * Math.PI * r * r * l;
      centroidFrac = 5 / 8;
      break;
    case 'lvhaack': {
      const { volFrac, cgFrac } = lvHaackVolumeAndCgFrac();
      volume = volFrac * Math.PI * r * r * l;
      centroidFrac = cgFrac;
      break;
    }
    case 'powerlaw': {
      const n = resolvePowerLawExponent(comp.shapeParameter);
      const { volFrac, cgFrac } = powerLawVolumeAndCgFrac(n);
      volume = volFrac * Math.PI * r * r * l;
      centroidFrac = cgFrac;
      break;
    }
    case 'secantogive': {
      const k = resolveOgiveRadiusRatio(comp.ogiveRadiusRatio);
      const props = secantOgiveProperties(l, r, k);
      volume = props.volume;
      centroidFrac = props.solidCgFrac;
      break;
    }
    default:
      volume = 0.55 * Math.PI * r * r * l;
      centroidFrac = 0.5;
      break;
  }
  let localCG = centroidFrac * l;

  if (comp.isHollow) {
    // Invalid hollow walls fail closed (audit §5.4): a nonpositive,
    // nonfinite, or through-wall thickness must never silently select solid
    // geometry. The thin-wall model needs 0 < wall < r (which also bounds
    // wall < l for slender cones).
    const wall = comp.wallThickness;
    if (!Number.isFinite(wall) || !(wall > 0) || !(wall < r)) {
      throw new Error(`vehicle geometry: hollow nosecone needs 0 < wallThickness < radius (got ${wall} vs r=${r})`);
    }
    const rInner = r - wall;
    const lInner = l - wall;
    if (!(lInner > 0)) {
      throw new Error('vehicle geometry: hollow nosecone wall leaves no cavity length');
    }
    const innerVolume = volume * Math.pow(rInner / r, 2) * (lInner / l);
    const cavityCG = (l - lInner) + centroidFrac * lInner;
    const shellVolume = volume - innerVolume;
    if (!(shellVolume > 0)) {
      throw new Error('vehicle geometry: hollow nosecone shell has no volume');
    }
    localCG = (volume * localCG - innerVolume * cavityCG) / shellVolume;
    volume = shellVolume;
  }

  const mass = volume * materialDensity;
  return { mass, localCG: comp.cgOverride !== undefined ? comp.cgOverride : localCG };
}

/**
 * Calculates mass and CG for a hollow body tube
 */
function computeBodyTubeMass(comp: BodyTubeComponent, materialDensity: number): { mass: number; localCG: number } {
  requireFinitePositive(comp.length, 'bodytube length');
  requireFinitePositive(comp.outerDiameter, 'bodytube outerDiameter');
  if (comp.cgOverride !== undefined && !Number.isFinite(comp.cgOverride)) {
    throw new Error(`vehicle geometry: bodytube cgOverride must be finite (got ${comp.cgOverride})`);
  }
  if (comp.massOverride !== undefined && !(comp.massOverride >= 0 && Number.isFinite(comp.massOverride))) {
    throw new Error(`vehicle geometry: bodytube massOverride must be finite and non-negative (got ${comp.massOverride})`);
  }
  const rOuter = comp.outerDiameter / 2;
  // An absent inner diameter selects the default thin wall; a PRESENT one
  // must be finite and nonnegative (audit §5.4) — NaN/negative values must
  // never silently become a default wall. Zero/negative wall always throws,
  // even under a mass override (audit Round-18 §10).
  let rInner: number;
  if (comp.innerDiameter === undefined || comp.innerDiameter === null) {
    rInner = Math.max(0, rOuter - 0.0015);
  } else {
    if (!Number.isFinite(comp.innerDiameter) || comp.innerDiameter < 0) {
      throw new Error(`vehicle geometry: bodytube innerDiameter must be finite and nonnegative (got ${comp.innerDiameter})`);
    }
    rInner = comp.innerDiameter / 2;
  }
  if (!(rInner < rOuter)) {
    throw new Error(`vehicle geometry: bodytube innerDiameter must leave positive wall (got ${comp.innerDiameter} vs outer ${comp.outerDiameter})`);
  }
  if (comp.massOverride !== undefined) {
    return { mass: comp.massOverride, localCG: comp.cgOverride !== undefined ? comp.cgOverride : comp.length / 2 };
  }
  const crossSectionArea = Math.PI * (rOuter * rOuter - rInner * rInner);
  const volume = crossSectionArea * comp.length;
  const tubeMass = volume * materialDensity;

  return { mass: tubeMass, localCG: comp.cgOverride !== undefined ? comp.cgOverride : comp.length / 2 };
}

/**
 * Calculates mass and CG for a conical transition (shoulder/boattail)
 */
function computeTransitionMass(comp: TransitionComponent, materialDensity: number): { mass: number; localCG: number } {
  requireFinitePositive(comp.length, 'transition length');
  if (!Number.isFinite(comp.foreDiameter) || comp.foreDiameter < 0) {
    throw new Error(`vehicle geometry: transition foreDiameter must be finite and nonnegative (got ${comp.foreDiameter})`);
  }
  if (!Number.isFinite(comp.aftDiameter) || comp.aftDiameter < 0) {
    throw new Error(`vehicle geometry: transition aftDiameter must be finite and nonnegative (got ${comp.aftDiameter})`);
  }
  if (!(comp.foreDiameter > 0 || comp.aftDiameter > 0)) {
    throw new Error('vehicle geometry: transition needs a positive diameter');
  }
  if (comp.cgOverride !== undefined && !Number.isFinite(comp.cgOverride)) {
    throw new Error(`vehicle geometry: transition cgOverride must be finite (got ${comp.cgOverride})`);
  }
  if (comp.massOverride !== undefined && !(comp.massOverride >= 0 && Number.isFinite(comp.massOverride))) {
    throw new Error(`vehicle geometry: transition massOverride must be finite and non-negative (got ${comp.massOverride})`);
  }
  if (comp.massOverride !== undefined) {
    return { mass: comp.massOverride, localCG: comp.cgOverride !== undefined ? comp.cgOverride : comp.length / 2 };
  }
  const r1 = comp.foreDiameter / 2;
  const r2 = comp.aftDiameter / 2;
  const l = comp.length;
  // Frustum solid volume
  const solidVol = (1 / 3) * Math.PI * l * (r1 * r1 + r1 * r2 + r2 * r2);
  let volume = solidVol;
  // Frustum CG from the fore face (audit: l/4 for a cone tapering aft,
  // l/2 for a cylinder — datum matches the axial chain).
  const denom = r1 * r1 + r1 * r2 + r2 * r2;
  let localCG = denom > 0 ? (l / 4) * ((r1 * r1 + 2 * r1 * r2 + 3 * r2 * r2) / denom) : l / 2;

  if (comp.isHollow) {
    // Invalid hollow walls fail closed; the cavity centroid follows the same
    // frustum fraction with inner radii (audit §5.4 — keeping the solid
    // centroid for a hollowed frustum is the same class of CG error as the
    // nosecone defect).
    const t = comp.wallThickness;
    if (!Number.isFinite(t) || !(t > 0) || !(t < Math.max(r1, r2))) {
      throw new Error(`vehicle geometry: hollow transition needs 0 < wallThickness < max radius (got ${t})`);
    }
    const ir1 = Math.max(0, r1 - t);
    const ir2 = Math.max(0, r2 - t);
    const innerVol = (1 / 3) * Math.PI * l * (ir1 * ir1 + ir1 * ir2 + ir2 * ir2);
    const shellVolume = solidVol - innerVol;
    if (!(shellVolume > 0)) {
      throw new Error('vehicle geometry: hollow transition shell has no volume');
    }
    const iDenom = ir1 * ir1 + ir1 * ir2 + ir2 * ir2;
    const cavityCG = iDenom > 0 ? (l / 4) * ((ir1 * ir1 + 2 * ir1 * ir2 + 3 * ir2 * ir2) / iDenom) : l / 2;
    localCG = (solidVol * localCG - innerVol * cavityCG) / shellVolume;
    volume = shellVolume;
  }

  return { mass: volume * materialDensity, localCG: comp.cgOverride !== undefined ? comp.cgOverride : localCG };
}

/**
 * Calculates mass and CG for trapezoidal fin set
 */
function computeTrapezoidFinMass(comp: TrapezoidFinSetComponent, materialDensity: number): { mass: number; localCG: number } {
  // Longitudinal CG of trapezoid relative to root leading edge
  const cr = comp.rootChord;
  const ct = comp.tipChord;
  const s = comp.sweepLength;
  requireFinitePositive(cr, 'fin rootChord');
  if (!Number.isFinite(ct) || ct < 0) {
    throw new Error(`vehicle geometry: fin tipChord must be finite and nonnegative (got ${ct})`);
  }
  requireFinitePositive(comp.span, 'fin span');
  requireFinitePositive(comp.thickness, 'fin thickness');
  if (!Number.isInteger(comp.finCount) || comp.finCount < 1) {
    throw new Error(`vehicle geometry: finCount must be a positive integer (got ${comp.finCount})`);
  }
  if (!Number.isFinite(s) || s < 0) {
    throw new Error(`vehicle geometry: fin sweepLength must be finite and nonnegative (got ${s})`);
  }
  if (comp.cgOverride !== undefined && !Number.isFinite(comp.cgOverride)) {
    throw new Error(`vehicle geometry: fin cgOverride must be finite (got ${comp.cgOverride})`);
  }
  if (comp.massOverride !== undefined && !(comp.massOverride >= 0 && Number.isFinite(comp.massOverride))) {
    throw new Error(`vehicle geometry: fin massOverride must be finite and non-negative (got ${comp.massOverride})`);
  }
  if (comp.massOverride !== undefined) {
    return { mass: comp.massOverride, localCG: comp.cgOverride !== undefined ? comp.cgOverride : comp.rootChord / 2 };
  }
  const finArea = 0.5 * (cr + ct) * comp.span;
  const volume = finArea * comp.thickness * comp.finCount;
  const mass = volume * materialDensity;

  const denom = 3 * (cr + ct);
  const localCG = denom > 0 ? (cr * cr + cr * ct + ct * ct + (cr + 2 * ct) * s) / denom : cr / 2;

  return { mass, localCG: comp.cgOverride !== undefined ? comp.cgOverride : localCG };
}

/**
 * Calculates mass and CG for a freeform fin set: a uniform plate over the
 * polygon, so mass = area·thickness·count·density and the CG is the polygon's
 * area centroid measured from the root leading edge.
 */
function computeFreeformFinMass(comp: FreeformFinSetComponent, materialDensity: number): { mass: number; localCG: number } {
  const planform = analyzeFreeformPlanform(comp.points);
  requireFinitePositive(comp.thickness, 'fin thickness');
  if (!Number.isInteger(comp.finCount) || comp.finCount < 1) {
    throw new Error(`vehicle geometry: finCount must be a positive integer (got ${comp.finCount})`);
  }
  if (comp.cgOverride !== undefined && !Number.isFinite(comp.cgOverride)) {
    throw new Error(`vehicle geometry: fin cgOverride must be finite (got ${comp.cgOverride})`);
  }
  if (comp.massOverride !== undefined && !(comp.massOverride >= 0 && Number.isFinite(comp.massOverride))) {
    throw new Error(`vehicle geometry: fin massOverride must be finite and non-negative (got ${comp.massOverride})`);
  }
  if (comp.massOverride !== undefined) {
    return { mass: comp.massOverride, localCG: comp.cgOverride !== undefined ? comp.cgOverride : planform.rootChord / 2 };
  }
  const volume = planform.area * comp.thickness * comp.finCount;
  return { mass: volume * materialDensity, localCG: comp.cgOverride !== undefined ? comp.cgOverride : planform.centroidX };
}

/**
 * Calculates mass and CG for elliptical fin set
 */
function computeEllipticalFinMass(comp: EllipticalFinSetComponent, materialDensity: number): { mass: number; localCG: number } {
  // Quarter ellipse area = (pi / 4) * rootChord * span
  requireFinitePositive(comp.rootChord, 'fin rootChord');
  requireFinitePositive(comp.span, 'fin span');
  requireFinitePositive(comp.thickness, 'fin thickness');
  if (!Number.isInteger(comp.finCount) || comp.finCount < 1) {
    throw new Error(`vehicle geometry: finCount must be a positive integer (got ${comp.finCount})`);
  }
  if (comp.cgOverride !== undefined && !Number.isFinite(comp.cgOverride)) {
    throw new Error(`vehicle geometry: fin cgOverride must be finite (got ${comp.cgOverride})`);
  }
  if (comp.massOverride !== undefined && !(comp.massOverride >= 0 && Number.isFinite(comp.massOverride))) {
    throw new Error(`vehicle geometry: fin massOverride must be finite and non-negative (got ${comp.massOverride})`);
  }
  if (comp.massOverride !== undefined) {
    return { mass: comp.massOverride, localCG: comp.cgOverride !== undefined ? comp.cgOverride : comp.rootChord / 2 };
  }
  const finArea = (Math.PI / 4) * comp.rootChord * comp.span;
  const volume = finArea * comp.thickness * comp.finCount;
  const mass = volume * materialDensity;
  const localCG = 0.5 * comp.rootChord;

  return { mass, localCG: comp.cgOverride !== undefined ? comp.cgOverride : localCG };
}

export type StructuralComponent =
  | NoseconeComponent | BodyTubeComponent | TransitionComponent
  | TrapezoidFinSetComponent | EllipticalFinSetComponent | FreeformFinSetComponent;

/**
 * Geometry mass and CG of a structural part at an arbitrary density (kg/m³), for
 * importers holding a density the catalog lacks. The part's own overrides still win.
 */
export function structuralMassAtDensity(comp: StructuralComponent, density: number): { mass: number; localCG: number } {
  switch (comp.type) {
    case 'nosecone': return computeNoseconeMass(comp, density);
    case 'bodytube': return computeBodyTubeMass(comp, density);
    case 'transition': return computeTransitionMass(comp, density);
    case 'trapezoidfinset': return computeTrapezoidFinMass(comp, density);
    case 'ellipticalfinset': return computeEllipticalFinMass(comp, density);
    case 'freeformfinset': return computeFreeformFinMass(comp, density);
  }
}

/**
 * Aggregates all components into an axial chain and calculates total mass and CG.
 */
export function aggregateVehicleMass(vehicle: RocketVehicle): VehicleMassRollup {
  let currentAxialX = 0;
  let lastBodyTubeStart = 0;
  let maxDiameter = 0;
  let referenceDiameter = 0.05; // default 50mm
  const results: ComponentMassResult[] = [];
  if (!vehicle || !Array.isArray(vehicle.components) || vehicle.components.length === 0) {
    throw new Error('vehicle geometry: vehicle has no components — mass rollup is undefined');
  }
  // Duplicate component identities and unknown component types fail closed
  // (audit Round-18 §10): silent zero-mass fallthrough is not a rollup.
  const seenIds = new Set<string>();
  for (const comp of vehicle.components) {
    if (seenIds.has(comp.id)) {
      throw new Error(`vehicle geometry: duplicate component id '${comp.id}'`);
    }
    seenIds.add(comp.id);
  }
  for (const comp of vehicle.components) {
    const material = STANDARD_MATERIALS[comp.materialId];
    if (!material) {
      throw new Error(
        `vehicle geometry: unknown materialId '${comp.materialId}' (known: ${Object.keys(STANDARD_MATERIALS).join(', ')})`
      );
    }
    if (!Number.isFinite(material.density) || material.density <= 0) {
      throw new Error(`vehicle geometry: material '${comp.materialId}' has nonpositive density`);
    }
    let mass = 0;
    let localCG = 0;
    let axialStart = currentAxialX;
    let length = 0;
    // Runtime probes for the unknown-component default arm below.
    const rawKind: unknown = typeof comp === 'object' && comp !== null && 'type' in comp ? comp.type : undefined;
    const rawId: unknown = typeof comp === 'object' && comp !== null && 'id' in comp ? comp.id : undefined;

    switch (comp.type) {
      case 'nosecone': {
        const res = computeNoseconeMass(comp, material.density);
        mass = res.mass;
        localCG = res.localCG;
        length = comp.length;
        axialStart = currentAxialX;
        currentAxialX += comp.length;
        if (comp.baseDiameter > maxDiameter) maxDiameter = comp.baseDiameter;
        referenceDiameter = comp.baseDiameter;
        break;
      }

      case 'bodytube': {
        const res = computeBodyTubeMass(comp, material.density);
        mass = res.mass;
        localCG = res.localCG;
        length = comp.length;
        axialStart = currentAxialX;
        lastBodyTubeStart = currentAxialX;
        currentAxialX += comp.length;
        if (comp.outerDiameter > maxDiameter) maxDiameter = comp.outerDiameter;
        referenceDiameter = comp.outerDiameter;
        break;
      }

      case 'transition': {
        const res = computeTransitionMass(comp, material.density);
        mass = res.mass;
        localCG = res.localCG;
        length = comp.length;
        axialStart = currentAxialX;
        currentAxialX += comp.length;
        const compMaxD = Math.max(comp.foreDiameter, comp.aftDiameter);
        if (compMaxD > maxDiameter) maxDiameter = compMaxD;
        break;
      }

      case 'trapezoidfinset': {
        const res = computeTrapezoidFinMass(comp, material.density);
        mass = res.mass;
        localCG = res.localCG;
        length = comp.rootChord;
        axialStart = lastBodyTubeStart + axialOffsetOf(comp, comp.id);
        break;
      }

      case 'ellipticalfinset': {
        const res = computeEllipticalFinMass(comp, material.density);
        mass = res.mass;
        localCG = res.localCG;
        length = comp.rootChord;
        axialStart = lastBodyTubeStart + axialOffsetOf(comp, comp.id);
        break;
      }

      case 'freeformfinset': {
        const res = computeFreeformFinMass(comp, material.density);
        mass = res.mass;
        localCG = res.localCG;
        length = analyzeFreeformPlanform(comp.points).rootChord;
        axialStart = lastBodyTubeStart + axialOffsetOf(comp, comp.id);
        break;
      }

      case 'masscomponent': {
        requireFiniteNonNegative(comp.mass, `masscomponent '${comp.id}' mass`);
        const compLength = comp.length ?? 0.05;
        requireFinitePositive(compLength, `masscomponent '${comp.id}' length`);
        mass = comp.mass;
        length = compLength;
        localCG = length / 2;
        axialStart = lastBodyTubeStart + axialOffsetOf(comp, comp.id);
        break;
      }

      case 'parachute': {
        requireFiniteNonNegative(comp.mass, `parachute '${comp.id}' mass`);
        requireFinitePositive(comp.diameter, `parachute '${comp.id}' diameter`);
        requireFinitePositive(comp.cd, `parachute '${comp.id}' cd`);
        mass = comp.mass;
        length = 0.05;
        localCG = length / 2;
        axialStart = lastBodyTubeStart + axialOffsetOf(comp, comp.id);
        break;
      }

      case 'internal': {
        // Oracle of the engine's internal_part_mass: annular parts from the material, cord/streamer declared.
        length = comp.length;
        requireFinitePositive(length, `internal part '${comp.id}' length`);
        if (comp.massOverride !== undefined) mass = comp.massOverride;
        else if (comp.part === 'shockcord' || comp.part === 'streamer') mass = comp.mass ?? NaN;
        else {
          const od = comp.outerDiameter ?? NaN;
          const id = comp.part === 'bulkhead' ? (comp.innerDiameter ?? 0) : (comp.innerDiameter ?? NaN);
          if (!(od > 0 && id >= 0 && id < od)) throw new Error(`vehicle geometry: internal part '${comp.id}' needs 0 <= innerDiameter < outerDiameter`);
          mass = material.density * Math.PI / 4 * (od * od - id * id) * length;
        }
        requireFiniteNonNegative(mass, `internal part '${comp.id}' mass`);
        localCG = length / 2;
        axialStart = lastBodyTubeStart + axialOffsetOf(comp, comp.id);
        break;
      }

      default: {
        throw new Error(`vehicle geometry: unknown component type '${String(rawKind)}' (id '${String(rawId)}')`);
      }
    }

    const globalCG = axialStart + localCG;

    results.push({
      id: comp.id,
      mass,
      localCG,
      globalCG,
      axialStart,
      axialEnd: axialStart + length,
      length,
    });
  }

  applyMeasuredMass(vehicle.measuredMass ?? [], results);
  const totalMass = results.reduce((sum, r) => sum + r.mass, 0);
  const totalMoment = results.reduce((sum, r) => sum + r.mass * r.globalCG, 0);
  // Every component mass is validated positive above: a nonpositive total is
  // unreachable through valid inputs, and falls closed instead of halving
  // the vehicle length as a nominal CG.
  if (!(totalMass > 0)) {
    throw new Error('vehicle geometry: total mass must be positive');
  }
  const vehicleCG = totalMoment / totalMass;

  return {
    totalMass,
    cg: vehicleCG,
    totalLength: currentAxialX,
    maxDiameter: maxDiameter || referenceDiameter,
    referenceDiameter: referenceDiameter || 0.05,
    components: results,
  };
}

/**
 * Measured mass/CG groups (mirror of crates/astraea-core/src/measured_mass.rs;
 * the engine is the runtime authority, this is its oracle and the importer's
 * helper). Mutates the per-component records in place; fails closed.
 */
export function applyMeasuredMass(groups: readonly MeasuredMassGroup[], results: ComponentMassResult[]): void {
  for (const g of groups) {
    const label = g.name || 'measured mass';
    let members: number[];
    if (!g.componentIds || g.componentIds.length === 0) {
      members = results.map((_, i) => i);
    } else {
      members = [];
      for (const want of g.componentIds) {
        const i = results.findIndex((r) => r.id === want);
        if (i < 0) throw new Error(`vehicle geometry: measured group '${label}' names component '${want}', which is not in the vehicle`);
        if (!members.includes(i)) members.push(i);
      }
    }
    if (members.length === 0) throw new Error(`vehicle geometry: measured group '${label}' covers no components`);
    if (g.massKg === undefined && g.cgFromFrontM === undefined) throw new Error(`vehicle geometry: measured group '${label}' gives neither a mass nor a CG`);
    const m0 = members.reduce((a, i) => a + results[i].mass, 0);
    if (!(m0 > 0) || !Number.isFinite(m0)) throw new Error(`vehicle geometry: measured group '${label}' has no estimated mass to replace`);
    if (g.massKg !== undefined) {
      if (!(Number.isFinite(g.massKg) && g.massKg > 0)) throw new Error(`vehicle geometry: measured group '${label}' mass must be finite and positive (got ${g.massKg})`);
      const k = g.massKg / m0;
      for (const i of members) results[i].mass *= k;
    }
    if (g.cgFromFrontM !== undefined) {
      const cg = g.cgFromFrontM;
      if (!Number.isFinite(cg)) throw new Error(`vehicle geometry: measured group '${label}' CG must be finite (got ${cg})`);
      const front = Math.min(...members.map((i) => results[i].axialStart));
      const back = Math.max(...members.map((i) => results[i].axialEnd));
      const target = front + cg;
      if (target < front - 1e-9 || target > back + 1e-9) {
        throw new Error(`vehicle geometry: measured group '${label}' CG ${cg} m from its front lies outside its parts (0 to ${(back - front).toFixed(4)} m)`);
      }
      const m = members.reduce((a, i) => a + results[i].mass, 0);
      const x0 = members.reduce((a, i) => a + results[i].mass * results[i].globalCG, 0) / m;
      const shift = target - x0;
      for (const i of members) { results[i].globalCG += shift; results[i].localCG = results[i].globalCG - results[i].axialStart; }
    }
  }
}
