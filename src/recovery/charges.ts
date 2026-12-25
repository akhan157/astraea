/**
 * Black-powder separation charge sizing: target ejection pressure from shear
 * pin ratings, and charge mass from ideal-gas expansion.
 *
 * UNITS: pressures in Pa, forces in N, diameters/lengths in m, volumes in
 * m^3, temperatures in K, masses in grams.
 *
 * Target pressure model:
 *   The bay separates when the ejection pressure acting on the bulkhead
 *   cross-section exceeds the combined shear resistance of the pins. A 2x
 *   safety factor (SHEAR_SAFETY_FACTOR) is applied so the design pressure
 *   exceeds the pin-break pressure with margin (covers pin tolerance spread
 *   and pressure losses during the initial pressure rise).
 *     F_total = 2 * pinCount * pinShearForceN
 *     A       = pi * (bulkheadDiameter / 2)^2
 *     P_target = F_total / A                       [Pa]
 *
 * Charge mass model:
 *   Ideal-gas expansion of 4F black-powder combustion products into the bay
 *   volume, m = P*V / (R_eff * T), using standard empirical rocketry constants
 *   for 4F black powder: R_eff = 119.2 J/(kg*K) (22.16 ft*lbf/(lbm*degR)) and
 *   T = 1837 K (3307 degR). Because black powder leaves ~55-57% solid residue
 *   by mass, R_eff is much smaller than pure air (287 J/(kg*K)). A +20% margin
 *   (CHARGE_MASS_MARGIN) covers real losses: seal leakage, incomplete burn,
 *   and heat transfer to the bay walls before full expansion.
 *     m_kg    = P * V / (R_eff * T)
 *     m_grams = m_kg * 1000 * CHARGE_MASS_MARGIN
 */

/** Effective specific gas constant (J/(kg*K)) for 4F black-powder products (~22.16 ft*lbf/(lbm*degR)). */
export const BP_4F_GAS_CONSTANT = 119.2;

/** Effective combustion temperature (K) for 4F black powder (~3307 degR). */
export const BP_4F_COMBUSTION_TEMP_K = 1837;

/** Mass margin over the ideal-gas estimate to cover real expansion losses. */
export const CHARGE_MASS_MARGIN = 1.20;

/**
 * Highest bay pressure a charge is sized for here (Pa, about 30 psi). Hobby
 * bays usually separate at roughly 55 to 140 kPa (8 to 20 psi); a result far
 * above that means the pins are too strong for the tube, not that it needs
 * more powder.
 */
export const MAX_SIZED_PRESSURE_PA = 207_000;

/** 2x safety factor on shear-pin break force for the target pressure. */
export const SHEAR_SAFETY_FACTOR = 2.0;

export interface ShearPinPreset {
  /**
   * Nominal single-pin shear force in Newtons. These are published/typical
   * estimates, NOT certified data - validate by ground shear test before
   * relying on them for flight hardware.
   */
  shearForceN: number;
  /** Provenance / validation caveat for the estimate. */
  note: string;
}

/** 2-56 nylon shear pin: nominal ~44 N single-pin shear (documented estimate). */
export const PIN_2_56: ShearPinPreset = Object.freeze({
  shearForceN: 44,
  note: '2-56 nylon shear pin, nominal estimate; validate by shear test.',
});

/** 4-40 nylon shear pin: nominal ~110 N single-pin shear (documented estimate). */
export const PIN_4_40: ShearPinPreset = Object.freeze({
  shearForceN: 110,
  note: '4-40 nylon shear pin, nominal estimate; validate by shear test.',
});

function assertPositive(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`recovery: ${label} must be finite, got ${value}`);
  }
  if (value <= 0) {
    throw new Error(`recovery: ${label} must be > 0, got ${value}`);
  }
}

function assertPositiveInteger(value: number, label: string): void {
  assertPositive(value, label);
  if (!Number.isInteger(value)) {
    throw new Error(`recovery: ${label} must be a whole number, got ${value}`);
  }
}

/**
 * Target bay pressure (Pa) to shear `shearPinCount` pins over a bulkhead of
 * the given diameter: P = 2 * N * F_shear / (pi * (d/2)^2).
 */
export function targetPressure(
  shearPinCount: number,
  pinShearForceN: number,
  bulkheadDiameterM: number,
): number {
  assertPositiveInteger(shearPinCount, 'shearPinCount');
  assertPositive(pinShearForceN, 'pinShearForceN');
  assertPositive(bulkheadDiameterM, 'bulkheadDiameterM');
  const area = Math.PI * Math.pow(bulkheadDiameterM / 2, 2);
  return (SHEAR_SAFETY_FACTOR * shearPinCount * pinShearForceN) / area;
}

/**
 * 4F black-powder charge mass (grams) for a target bay pressure:
 * m = 1.2 * (P * V / (BP_4F_GAS_CONSTANT * T_combustion)) * 1000.
 * Default combustion temperature 1837 K (BP_4F_COMBUSTION_TEMP_K).
 */
export function bpMass(
  targetPressurePa: number,
  bayVolumeM3: number,
  combustionTK: number = BP_4F_COMBUSTION_TEMP_K,
): number {
  assertPositive(targetPressurePa, 'targetPressurePa');
  assertPositive(bayVolumeM3, 'bayVolumeM3');
  assertPositive(combustionTK, 'combustionTK');
  const massKg = (targetPressurePa * bayVolumeM3) / (BP_4F_GAS_CONSTANT * combustionTK);
  return massKg * 1000 * CHARGE_MASS_MARGIN;
}