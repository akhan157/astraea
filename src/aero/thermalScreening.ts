/**
 * Wave 5 — High-Supersonic Aerodynamic Thermal Screening (M 0.0–6.0, Engineering Model).
 *
 * Clean-room open-literature screening model (NASA TR R-376 / standard compressible
 * boundary-layer recovery theory):
 * - Stagnation temperature:       `T_0 = T_inf * (1 + ((gamma - 1) / 2) * M^2)`
 * - Adiabatic-wall recovery temp: `T_aw = T_inf * (1 + r * ((gamma - 1) / 2) * M^2)`
 *   with laminar `r = sqrt(Pr)` and turbulent `r = Pr^(1/3)` (`Pr = 0.72` air).
 * - Sutton–Graves convective stagnation heat flux (Earth air, NASA TR R-376, 1971):
 *   `q_dot_s = k_SG * sqrt(rho / R_nose) * V^3` (`k_SG = 1.7415e-4 kg^(1/2)/m` in SI,
 *   yielding W/m^2 when `rho` is in kg/m^3, `R_nose` in m, and `V` in m/s).
 *   Applicability caveat: Sutton–Graves is a hypersonic detached-shock correlation
 *   (`M >= 3–4`); below that range it is reported strictly as a conservative screening
 *   proxy rather than a calibrated subsonic/low-supersonic heat-transfer coefficient.
 * - Material margins compare steady-state turbulent recovery temperature `T_aw` (body/fin
 *   surfaces) AND report `stagnationMarginK` against `T_0` (nose tip / leading edges).
 *
 * Product scope & scientific honesty invariants:
 * - Strictly enforces civil product ceiling `M <= 6.0` (refuses `M > 6.0` as out of scope).
 * - Explicitly labeled `engineering-model` screening estimate ONLY — NEVER transient
 *   conjugate thermal FEA, ablation modeling, or structural flight qualification.
 */

export const THERMAL_SCREENING_MACH_CEILING = 6.0;
export const THERMAL_WARNING_MACH_THRESHOLD = 3.5;
const AIR_GAMMA = 1.4;
const AIR_PRANDTL = 0.72;
/** Sutton–Graves Earth-air convective constant (NASA TR R-376, SI dimensions: `kg^(1/2)/m`). */
const SUTTON_GRAVES_EARTH_K = 1.7415e-4;

export interface StructuralMaterialLimit {
  id: 'g10-epoxy' | 'high-tg-carbon' | 'aluminum-6061' | 'phenolic-ablative' | 'stainless-304';
  label: string;
  /** Indicative steady-state glass-transition / service ceiling (K). */
  maxServiceTempK: number;
}

export const STRUCTURAL_MATERIAL_LIMITS: readonly StructuralMaterialLimit[] = [
  { id: 'g10-epoxy', label: 'Standard G10 / laminating epoxy', maxServiceTempK: 393.15 }, // 120 °C
  { id: 'high-tg-carbon', label: 'High-Tg carbon / epoxy', maxServiceTempK: 453.15 }, // 180 °C
  { id: 'aluminum-6061', label: 'Aluminum 6061-T6', maxServiceTempK: 523.15 }, // 250 °C
  { id: 'phenolic-ablative', label: 'Phenolic / thermal-barrier composite', maxServiceTempK: 573.15 }, // 300 °C
  { id: 'stainless-304', label: 'Stainless steel 304', maxServiceTempK: 1073.15 }, // 800 °C
];

export interface AeroThermalInput {
  /** Peak or local Mach number (strictly finite in `[0, 6.0]`). */
  mach: number;
  /** Ambient static air temperature (K, positive finite). */
  ambientTempK: number;
  /** Ambient air density (kg/m^3, positive finite). */
  ambientDensityKgM3: number;
  /** Ambient speed of sound (m/s, positive finite). */
  speedOfSoundMps: number;
  /** Optional nose tip radius (m, default `0.005 m` = 5 mm screening tip radius) for Sutton–Graves heat flux. */
  noseTipRadiusM?: number;
}

export interface MaterialThermalAssessment {
  materialId: StructuralMaterialLimit['id'];
  label: string;
  maxServiceTempK: number;
  exceedsTurbulentRecoveryTemp: boolean;
  /** Surface margin `maxServiceTempK - turbulentRecoveryTempK` (body/fin walls). */
  marginK: number;
  exceedsStagnationTemp: boolean;
  /** Nose-tip / leading-edge stagnation margin `maxServiceTempK - stagnationTempK`. */
  stagnationMarginK: number;
}

export interface AeroThermalScreeningResult {
  provenanceTier: 'engineering-model';
  mach: number;
  airspeedMps: number;
  stagnationTempK: number;
  laminarRecoveryTempK: number;
  turbulentRecoveryTempK: number;
  /** Sutton–Graves convective stagnation heat flux (W/m^2). */
  stagnationHeatFluxWm2: number;
  noseTipRadiusM: number;
  /** True when Mach >= 3.5 or turbulent adiabatic-wall temp exceeds standard G10/epoxy (393.15 K). */
  highThermalWarning: boolean;
  materialAssessments: MaterialThermalAssessment[];
  disclaimer: string;
}

export const AERO_THERMAL_DISCLAIMER =
  'Engineering model — steady-state stagnation/adiabatic-wall recovery screening estimate only (not transient conjugate thermal FEA). Sutton–Graves (NASA TR R-376) is a hypersonic detached-shock correlation and serves only as a screening proxy at lower Mach; actual wall temperatures depend on flight duration, thermal mass, radiation, and real-gas effects.';

/**
 * Evaluate aerodynamic heating screening temperatures, Sutton–Graves stagnation heat flux,
 * and structural material service-temperature margins across the civil `M 0.0–6.0` envelope.
 */
export function evaluateAeroThermalScreening(input: AeroThermalInput): AeroThermalScreeningResult {
  if (!Number.isFinite(input.mach) || input.mach < 0) {
    throw new RangeError(`mach must be finite >= 0 (got ${input.mach}).`);
  }
  if (input.mach > THERMAL_SCREENING_MACH_CEILING) {
    throw new RangeError(
      `Mach ${input.mach.toFixed(2)} exceeds Astraea's civil aerodynamic scope ceiling (M <= ${THERMAL_SCREENING_MACH_CEILING.toFixed(1)}). Hypersonic heating (M > 6) is out of product scope.`,
    );
  }
  if (!Number.isFinite(input.ambientTempK) || input.ambientTempK <= 0) {
    throw new RangeError(`ambientTempK must be positive finite (got ${input.ambientTempK}).`);
  }
  if (!Number.isFinite(input.ambientDensityKgM3) || input.ambientDensityKgM3 <= 0) {
    throw new RangeError(`ambientDensityKgM3 must be positive finite (got ${input.ambientDensityKgM3}).`);
  }
  if (!Number.isFinite(input.speedOfSoundMps) || input.speedOfSoundMps <= 0) {
    throw new RangeError(`speedOfSoundMps must be positive finite (got ${input.speedOfSoundMps}).`);
  }
  const noseTipRadiusM = input.noseTipRadiusM ?? 0.005;
  if (!Number.isFinite(noseTipRadiusM) || noseTipRadiusM <= 0) {
    throw new RangeError(`noseTipRadiusM must be positive finite (got ${noseTipRadiusM}).`);
  }

  const m2 = input.mach * input.mach;
  const halfGm1 = 0.5 * (AIR_GAMMA - 1);
  const rLam = Math.sqrt(AIR_PRANDTL);
  const rTurb = Math.cbrt(AIR_PRANDTL);

  const stagnationTempK = input.ambientTempK * (1 + halfGm1 * m2);
  const laminarRecoveryTempK = input.ambientTempK * (1 + rLam * halfGm1 * m2);
  const turbulentRecoveryTempK = input.ambientTempK * (1 + rTurb * halfGm1 * m2);

  const airspeedMps = input.mach * input.speedOfSoundMps;
  const densityOverRadius = input.ambientDensityKgM3 / noseTipRadiusM;
  if (!Number.isFinite(densityOverRadius)) {
    throw new RangeError(
      `ambientDensityKgM3 / noseTipRadiusM overflowed (density=${input.ambientDensityKgM3}, noseTipRadiusM=${noseTipRadiusM}).`,
    );
  }
  const stagnationHeatFluxWm2 =
    airspeedMps === 0
      ? 0
      : SUTTON_GRAVES_EARTH_K *
        Math.sqrt(densityOverRadius) *
        airspeedMps *
        airspeedMps *
        airspeedMps;
  if (!Number.isFinite(stagnationHeatFluxWm2) || !Number.isFinite(stagnationTempK)) {
    throw new RangeError('Computed aerothermal screening outputs must be finite.');
  }

  const materialAssessments: MaterialThermalAssessment[] = STRUCTURAL_MATERIAL_LIMITS.map((mat) => ({
    materialId: mat.id,
    label: mat.label,
    maxServiceTempK: mat.maxServiceTempK,
    exceedsTurbulentRecoveryTemp: turbulentRecoveryTempK > mat.maxServiceTempK,
    marginK: mat.maxServiceTempK - turbulentRecoveryTempK,
    exceedsStagnationTemp: stagnationTempK > mat.maxServiceTempK,
    stagnationMarginK: mat.maxServiceTempK - stagnationTempK,
  }));

  const highThermalWarning =
    input.mach >= THERMAL_WARNING_MACH_THRESHOLD ||
    turbulentRecoveryTempK > STRUCTURAL_MATERIAL_LIMITS[0].maxServiceTempK;

  return {
    provenanceTier: 'engineering-model',
    mach: input.mach,
    airspeedMps,
    stagnationTempK,
    laminarRecoveryTempK,
    turbulentRecoveryTempK,
    stagnationHeatFluxWm2,
    noseTipRadiusM,
    highThermalWarning,
    materialAssessments,
    disclaimer: AERO_THERMAL_DISCLAIMER,
  };
}
