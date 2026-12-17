import { describe, expect, it } from 'vitest';
import {
  AERO_THERMAL_DISCLAIMER,
  evaluateAeroThermalScreening,
  THERMAL_SCREENING_MACH_CEILING,
} from './thermalScreening';

describe('Wave 5 — High-Supersonic Aerodynamic Thermal Screening (M 0.0–6.0)', () => {
  it('computes compressible stagnation, laminar/turbulent recovery temps & Sutton-Graves heat flux accurately', () => {
    // Sea-level ISA at Mach 2.0: T_0 = 288.15 * (1 + 0.2 * 4) = 518.67 K
    const m2 = evaluateAeroThermalScreening({
      mach: 2.0,
      ambientTempK: 288.15,
      ambientDensityKgM3: 1.225,
      speedOfSoundMps: 340.294,
      noseTipRadiusM: 0.005,
    });
    expect(m2.provenanceTier).toBe('engineering-model');
    expect(m2.disclaimer).toBe(AERO_THERMAL_DISCLAIMER);
    expect(m2.stagnationTempK).toBeCloseTo(518.67, 2);
    expect(m2.turbulentRecoveryTempK).toBeCloseTo(494.7607, 3);
    expect(m2.laminarRecoveryTempK).toBeLessThan(m2.turbulentRecoveryTempK);
    expect(m2.turbulentRecoveryTempK).toBeLessThan(m2.stagnationTempK);
    expect(m2.stagnationHeatFluxWm2).toBeCloseTo(859328.83, 0);
    // At Mach 2 sea level, T_aw_turb ≈ 494.76 K > 393.15 K (G10/epoxy) -> flags thermal warning!
    expect(m2.highThermalWarning).toBe(true);
    expect(m2.materialAssessments.find((a) => a.materialId === 'g10-epoxy')?.exceedsTurbulentRecoveryTemp).toBe(true);
    expect(m2.materialAssessments.find((a) => a.materialId === 'g10-epoxy')?.exceedsStagnationTemp).toBe(true);
    expect(m2.materialAssessments.find((a) => a.materialId === 'stainless-304')?.exceedsTurbulentRecoveryTemp).toBe(false);

    // Exact civil Mach ceiling M = 6.0 succeeds
    const m6 = evaluateAeroThermalScreening({
      mach: THERMAL_SCREENING_MACH_CEILING,
      ambientTempK: 216.65,
      ambientDensityKgM3: 0.088,
      speedOfSoundMps: 295.07,
    });
    expect(m6.mach).toBe(6.0);
    expect(m6.highThermalWarning).toBe(true);
    expect(Number.isFinite(m6.stagnationHeatFluxWm2)).toBe(true);

    // Exact M = 0 produces 0 heat flux and T_0 == T_aw == T_inf
    const m0 = evaluateAeroThermalScreening({
      mach: 0,
      ambientTempK: 288.15,
      ambientDensityKgM3: 1.225,
      speedOfSoundMps: 340.294,
    });
    expect(m0.stagnationHeatFluxWm2).toBe(0);
    expect(m0.stagnationTempK).toBeCloseTo(288.15, 6);

    // Subsonic M = 0.6 at 5 km should NOT trigger high thermal warning
    const m06 = evaluateAeroThermalScreening({
      mach: 0.6,
      ambientTempK: 255.65,
      ambientDensityKgM3: 0.736,
      speedOfSoundMps: 320.5,
    });
    expect(m06.highThermalWarning).toBe(false);
    expect(m06.materialAssessments.every((a) => !a.exceedsTurbulentRecoveryTemp)).toBe(true);

    // High-supersonic Mach 5.0 at 20 km (T_inf = 216.65 K): T_0 = 216.65 * (1 + 0.2 * 25) = 1299.9 K
    const m5 = evaluateAeroThermalScreening({
      mach: 5.0,
      ambientTempK: 216.65,
      ambientDensityKgM3: 0.088,
      speedOfSoundMps: 295.07,
    });
    expect(m5.stagnationTempK).toBeCloseTo(1299.9, 1);
    expect(m5.highThermalWarning).toBe(true);
    expect(m5.materialAssessments.find((a) => a.materialId === 'stainless-304')?.exceedsTurbulentRecoveryTemp).toBe(true);
  });

  it('strictly refuses hypersonic Mach > 6.0, non-finite inputs, and overflowed nose-radius ratios', () => {
    const valid = {
      mach: 2.0,
      ambientTempK: 288.15,
      ambientDensityKgM3: 1.225,
      speedOfSoundMps: 340.3,
    };
    expect(() =>
      evaluateAeroThermalScreening({ ...valid, mach: THERMAL_SCREENING_MACH_CEILING + 0.0001 }),
    ).toThrow(/civil aerodynamic scope ceiling/i);
    expect(() => evaluateAeroThermalScreening({ ...valid, mach: -0.5 })).toThrow(RangeError);
    expect(() => evaluateAeroThermalScreening({ ...valid, mach: Number.NaN })).toThrow(RangeError);
    expect(() => evaluateAeroThermalScreening({ ...valid, ambientTempK: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => evaluateAeroThermalScreening({ ...valid, ambientDensityKgM3: 0 })).toThrow(RangeError);
    expect(() => evaluateAeroThermalScreening({ ...valid, speedOfSoundMps: Number.NaN })).toThrow(RangeError);
    expect(() => evaluateAeroThermalScreening({ ...valid, noseTipRadiusM: 0 })).toThrow(RangeError);
    expect(() => evaluateAeroThermalScreening({ ...valid, noseTipRadiusM: -0.01 })).toThrow(RangeError);
    // Overflow guard: Number.MIN_VALUE nose radius overflows density / R_n to Infinity
    expect(() =>
      evaluateAeroThermalScreening({ ...valid, mach: 0, noseTipRadiusM: Number.MIN_VALUE }),
    ).toThrow(RangeError);
  });
});
