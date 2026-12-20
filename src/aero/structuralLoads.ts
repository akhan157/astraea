/**
 * Airframe Max-Q Aerodynamic Bending & Thin-Shell Buckling Screening (Engineering Model).
 *
 * Clean-room open-literature structural screening:
 * - Aerodynamic normal load at max-Q under a declared gust angle of attack:
 *     `F_N = q_max * A_ref * CN_alpha * sin(alpha)`
 * - Conservative cantilever bending moment at each body-tube station:
 *     `M_b = F_N * |x_CP - x_station|`
 * - Hollow circular cylinder bending fiber stress:
 *     `sigma_b = M_b * R_o / I`,  `I = (pi / 64) * (OD^4 - ID^4)`
 * - NASA SP-8007 (Buckling of Thin-Walled Circular Cylinders, 1968, eq. 25)
 *   knockdown critical bending-buckling stress:
 *     `phi = (1 / 16) * sqrt(R_mean / t)`
 *     `gamma_k = 1 - 0.731 * (1 - exp(-phi))`
 *     `sigma_cr = gamma_k * E * (t / R_mean) / sqrt(3 * (1 - nu^2))`
 *
 * Scientific honesty:
 * - Explicitly labeled `engineering-model` screening estimate ONLY — neglects
 *   dynamic aeroelastic coupling, coupler-joint stress concentrations, ply
 *   anisotropy, and thermal softening. Never constitutes structural flight qualification.
 */

import type { BodyTubeComponent, RocketVehicle } from '../core/types';

export const STRUCTURAL_SCREENING_DISCLAIMER =
  'Engineering model — preliminary thin-shell max-Q bending and NASA SP-8007 buckling screening only (isotropic wall assumption; neglects coupler stress concentrations, composite layup anisotropy, and thermal softening). Perform physical bend/crush testing or FEA before high-Q flight.';

export interface AirframeMaterialMechanics {
  /** Young's modulus E (Pa). */
  youngsModulusPa: number;
  /** Poisson's ratio nu (dimensionless). */
  poissonsRatio: number;
  /** Indicative allowable bending/compressive stress (Pa). */
  allowableStressPa: number;
  label: string;
}

const MATERIAL_MECHANICS: Record<string, AirframeMaterialMechanics> = {
  cardboard: { youngsModulusPa: 2.5e9, poissonsRatio: 0.30, allowableStressPa: 25e6, label: 'Kraft / cardboard' },
  phenolic: { youngsModulusPa: 6.5e9, poissonsRatio: 0.32, allowableStressPa: 75e6, label: 'Phenolic' },
  blue_tube: { youngsModulusPa: 5.5e9, poissonsRatio: 0.32, allowableStressPa: 65e6, label: 'Vulcanized fiber / Blue Tube' },
  fiberglass: { youngsModulusPa: 18e9, poissonsRatio: 0.28, allowableStressPa: 220e6, label: 'Filament-wound fiberglass' },
  carbon_fiber: { youngsModulusPa: 65e9, poissonsRatio: 0.25, allowableStressPa: 450e6, label: 'Carbon fiber composite' },
  aluminum: { youngsModulusPa: 69e9, poissonsRatio: 0.33, allowableStressPa: 275e6, label: 'Aluminum 6061-T6' },
  plywood: { youngsModulusPa: 8.5e9, poissonsRatio: 0.30, allowableStressPa: 45e6, label: 'Birch plywood' },
};

const DEFAULT_MECHANICS: AirframeMaterialMechanics = MATERIAL_MECHANICS.cardboard;

export interface MaterialMechanicsLookup {
  mechanics: AirframeMaterialMechanics;
  isFallback: boolean;
  rawMaterialId: string | null;
}

export function mechanicsLookupForMaterial(materialId?: string): MaterialMechanicsLookup {
  if (!materialId || materialId.trim() === '') {
    return { mechanics: DEFAULT_MECHANICS, isFallback: true, rawMaterialId: null };
  }
  const key = materialId.toLowerCase().trim();
  if (MATERIAL_MECHANICS[key]) return { mechanics: MATERIAL_MECHANICS[key], isFallback: false, rawMaterialId: materialId };
  if (key.includes('carbon')) return { mechanics: MATERIAL_MECHANICS.carbon_fiber, isFallback: false, rawMaterialId: materialId };
  if (key.includes('glass') || key.includes('g10')) return { mechanics: MATERIAL_MECHANICS.fiberglass, isFallback: false, rawMaterialId: materialId };
  if (key.includes('alum')) return { mechanics: MATERIAL_MECHANICS.aluminum, isFallback: false, rawMaterialId: materialId };
  if (key.includes('blue')) return { mechanics: MATERIAL_MECHANICS.blue_tube, isFallback: false, rawMaterialId: materialId };
  if (key.includes('phen')) return { mechanics: MATERIAL_MECHANICS.phenolic, isFallback: false, rawMaterialId: materialId };
  return { mechanics: DEFAULT_MECHANICS, isFallback: true, rawMaterialId: materialId };
}

export function mechanicsForMaterial(materialId?: string): AirframeMaterialMechanics {
  return mechanicsLookupForMaterial(materialId).mechanics;
}

export interface MaxQStructuralInput {
  vehicle: RocketVehicle;
  /** Peak dynamic pressure q_inf (Pa, positive finite). */
  maxDynamicPressurePa: number;
  /** Vehicle aerodynamic normal-force slope CN_alpha (per radian, positive finite). */
  cnAlphaPerRad: number;
  /** Vehicle center of pressure from nose tip (m, finite >= 0). */
  cpFromNoseM: number;
  /** Reference diameter (m, positive finite). */
  referenceDiameterM: number;
  /** Design gust / transverse angle of attack (deg, default 5.0 deg, strictly in (0, 30]). */
  gustAlphaDeg?: number;
}

export interface BodyTubeStructuralRow {
  componentId: string;
  name: string;
  materialLabel: string;
  usedFallbackMaterial: boolean;
  rawMaterialId: string | null;
  isSolidWall: boolean;
  stationMidM: number;
  outerDiameterM: number;
  wallThicknessM: number;
  bendingMomentNm: number;
  bendingStressPa: number;
  nasaSp8007BucklingStressPa: number;
  allowableStressPa: number;
  bucklingSafetyFactor: number;
  strengthSafetyFactor: number;
  governingSafetyFactor: number;
}

export interface MaxQStructuralResult {
  provenanceTier: 'engineering-model';
  maxDynamicPressurePa: number;
  gustAlphaDeg: number;
  normalForceN: number;
  rows: BodyTubeStructuralRow[];
  fallbackMaterialTubes: string[];
  worstSafetyFactor: number | null;
  worstTubeName: string | null;
  caution: boolean;
  disclaimer: string;
}

/**
 * Evaluate max-Q aerodynamic bending and NASA SP-8007 thin-shell buckling
 * margins across every body tube in the airframe.
 */
export function evaluateMaxQStructuralScreening(input: MaxQStructuralInput): MaxQStructuralResult {
  if (!Number.isFinite(input.maxDynamicPressurePa) || input.maxDynamicPressurePa <= 0) {
    throw new RangeError(`structuralLoads: maxDynamicPressurePa must be positive finite (got ${input.maxDynamicPressurePa})`);
  }
  if (!Number.isFinite(input.cnAlphaPerRad) || input.cnAlphaPerRad <= 0) {
    throw new RangeError(`structuralLoads: cnAlphaPerRad must be positive finite (got ${input.cnAlphaPerRad})`);
  }
  if (!Number.isFinite(input.cpFromNoseM) || input.cpFromNoseM < 0) {
    throw new RangeError(`structuralLoads: cpFromNoseM must be nonnegative finite (got ${input.cpFromNoseM})`);
  }
  if (!Number.isFinite(input.referenceDiameterM) || input.referenceDiameterM <= 0) {
    throw new RangeError(`structuralLoads: referenceDiameterM must be positive finite (got ${input.referenceDiameterM})`);
  }
  const gustAlphaDeg = input.gustAlphaDeg ?? 5.0;
  if (!Number.isFinite(gustAlphaDeg) || gustAlphaDeg <= 0 || gustAlphaDeg > 30) {
    throw new RangeError(`structuralLoads: gustAlphaDeg must be in (0, 30] (got ${gustAlphaDeg})`);
  }

  const refAreaM2 = 0.25 * Math.PI * input.referenceDiameterM * input.referenceDiameterM;
  const normalForceN =
    input.maxDynamicPressurePa * refAreaM2 * input.cnAlphaPerRad * Math.sin((gustAlphaDeg * Math.PI) / 180);

  let xCursor = 0;
  const rows: BodyTubeStructuralRow[] = [];

  for (const comp of input.vehicle.components) {
    if (comp.type === 'nosecone' || comp.type === 'transition') {
      xCursor += Math.max(0, comp.length);
      continue;
    }
    if (comp.type !== 'bodytube') continue;
    const bt: BodyTubeComponent = comp;
    const xStart = xCursor;
    const xMid = xStart + 0.5 * bt.length;
    xCursor += Math.max(0, bt.length);

    const od = bt.outerDiameter;
    if (!Number.isFinite(od) || od <= 0 || !Number.isFinite(bt.length) || bt.length <= 0) {
      throw new RangeError(`structuralLoads: body tube '${bt.name}' has non-positive diameter or length`);
    }
    if (!Number.isFinite(bt.innerDiameter) || bt.innerDiameter < 0 || bt.innerDiameter >= od) {
      throw new RangeError(
        `structuralLoads: body tube '${bt.name}' innerDiameter (${bt.innerDiameter} m) must be in [0, outerDiameter ${od} m)`,
      );
    }
    const isSolidWall = bt.innerDiameter === 0;
    const id = bt.innerDiameter;
    const t = 0.5 * (od - id);
    const rOuter = 0.5 * od;
    const rMean = Math.max(1e-4, rOuter - 0.5 * t);

    // Second moment of area of circular tube (hollow or solid)
    const inertia = (Math.PI / 64) * (od ** 4 - id ** 4);
    // Conservative lever arm: distance from CP to tube midpoint (minimum 0.1 * length to avoid 0 at CP)
    const leverArmM = Math.max(0.1 * bt.length, Math.abs(input.cpFromNoseM - xMid));
    const bendingMomentNm = normalForceN * leverArmM;
    const bendingStressPa = inertia > 0 ? (bendingMomentNm * rOuter) / inertia : Infinity;

    const lookup = mechanicsLookupForMaterial(bt.materialId);
    const mech = lookup.mechanics;
    // NASA SP-8007 eq. 25 knockdown factor for thin cylindrical shells in bending.
    // Solid rods (innerDiameter === 0) are governed by bending strength rather than thin-shell buckling.
    const phi = (1 / 16) * Math.sqrt(rMean / t);
    const gammaK = 1 - 0.731 * (1 - Math.exp(-phi));
    const bucklingStressPa = isSolidWall
      ? Infinity
      : (gammaK * mech.youngsModulusPa * (t / rMean)) / Math.sqrt(3 * (1 - mech.poissonsRatio ** 2));

    const bucklingSafetyFactor = isSolidWall
      ? Infinity
      : bendingStressPa > 0
        ? bucklingStressPa / bendingStressPa
        : Infinity;
    const strengthSafetyFactor = bendingStressPa > 0 ? mech.allowableStressPa / bendingStressPa : Infinity;
    const governingSafetyFactor = Math.min(bucklingSafetyFactor, strengthSafetyFactor);

    rows.push({
      componentId: bt.id,
      name: bt.name,
      materialLabel: lookup.isFallback ? `${mech.label} (assumed)` : mech.label,
      usedFallbackMaterial: lookup.isFallback,
      rawMaterialId: lookup.rawMaterialId,
      isSolidWall,
      stationMidM: xMid,
      outerDiameterM: od,
      wallThicknessM: t,
      bendingMomentNm,
      bendingStressPa,
      nasaSp8007BucklingStressPa: bucklingStressPa,
      allowableStressPa: mech.allowableStressPa,
      bucklingSafetyFactor,
      strengthSafetyFactor,
      governingSafetyFactor,
    });
  }

  let worstSafetyFactor: number | null = null;
  let worstTubeName: string | null = null;
  const fallbackMaterialTubes: string[] = [];
  for (const r of rows) {
    if (r.usedFallbackMaterial) fallbackMaterialTubes.push(r.name);
    if (worstSafetyFactor === null || r.governingSafetyFactor < worstSafetyFactor) {
      worstSafetyFactor = r.governingSafetyFactor;
      worstTubeName = r.name;
    }
  }

  return {
    provenanceTier: 'engineering-model',
    maxDynamicPressurePa: input.maxDynamicPressurePa,
    gustAlphaDeg,
    normalForceN,
    rows,
    fallbackMaterialTubes,
    worstSafetyFactor,
    worstTubeName,
    caution: worstSafetyFactor !== null && worstSafetyFactor < 2.0,
    disclaimer: STRUCTURAL_SCREENING_DISCLAIMER,
  };
}
