import { describe, expect, it } from 'vitest';
import {
  CANOPY_PRESETS,
  CANOPY_PRESET_LIST,
  USLI_MAX_SECTION_KE_J,
  estimateKnackeFillingTimeS,
  estimateKnackeOpeningShockN,
  evaluateSectionLandingSafety,
  resolveCanopyDragArea,
} from './canopyPresets';

describe('Wave 1 canopyPresets, diameter-basis conversion & competition KE safety', () => {
  it('exposes all five open-literature Knacke canopy presets with positive ratios', () => {
    expect(CANOPY_PRESET_LIST.length).toBe(5);
    for (const preset of CANOPY_PRESET_LIST) {
      expect(preset.nominalCd).toBeGreaterThan(0);
      expect(preset.projectedCd).toBeGreaterThan(0);
      expect(preset.projectedDiameterRatio).toBeGreaterThan(0.5);
      expect(preset.projectedDiameterRatio).toBeLessThanOrEqual(1.0);
      expect(preset.openingShockCx).toBeGreaterThanOrEqual(1.0);
    }
  });

  it('keeps Cd*A invariant between nominal-flat and projected-inflated diameter bases', () => {
    const iris = CANOPY_PRESETS['toroidal-iris'];
    const d0 = 1.524; // 60 in nominal laid-flat diameter
    const dp = d0 * iris.projectedDiameterRatio;

    const fromNominal = resolveCanopyDragArea(d0, iris.nominalCd, 'nominal-flat', 'toroidal-iris');
    const fromProjected = resolveCanopyDragArea(dp, iris.projectedCd, 'projected-inflated', 'toroidal-iris');

    // nominalCd (0.97) vs projectedCd (2.2) * 0.66^2 (= 0.9583) agree within ~1.2%
    expect(fromNominal.projectedDiameterM).toBeCloseTo(dp, 6);
    expect(fromProjected.equivalentNominalDiameterM).toBeCloseTo(d0, 6);
    expect(Math.abs(fromNominal.dragAreaM2 - fromProjected.dragAreaM2) / fromNominal.dragAreaM2).toBeLessThan(0.02);

    // Exact round-trip using equivalentNominalCd
    const roundTrip = resolveCanopyDragArea(
      fromProjected.equivalentNominalDiameterM,
      fromProjected.equivalentNominalCd,
      'nominal-flat',
      'toroidal-iris',
    );
    expect(roundTrip.dragAreaM2).toBeCloseTo(fromProjected.dragAreaM2, 10);
  });

  it('computes Knacke filling time clamp and screening opening shock force', () => {
    // 1.5 m canopy at 25 m/s: 4 * 1.5 / 25 = 0.24 -> clamped to 0.4 s
    expect(estimateKnackeFillingTimeS(1.5, 25)).toBe(0.4);
    // 2.0 m canopy at 10 m/s: 4 * 2 / 10 = 0.8 s
    expect(estimateKnackeFillingTimeS(2.0, 10)).toBeCloseTo(0.8, 10);
    // Very slow speed uses unified 5 m/s floor (matching Rust six_dof.rs::knacke_filling_time_s):
    // 4 * 5.0 / 5.0 = 4.0 -> clamped to 3.5 s; 4 * 2.0 / 5.0 = 1.6 s
    expect(estimateKnackeFillingTimeS(2.0, 1.0)).toBeCloseTo(1.6, 10);
    expect(estimateKnackeFillingTimeS(5.0, 1.0)).toBe(3.5);

    const shock = estimateKnackeOpeningShockN(1.225, 22.0, 1.5, 1.2);
    expect(shock).toBeCloseTo(0.5 * 1.225 * 484 * 1.5 * 1.2, 8);
  });

  it('evaluates per-section 2027 USLI 75 ft-lbf and 2027 IREC DTEG REV P1 gates accurately', () => {
    const sections = [
      { id: 'booster', name: 'Booster + Motor Case', massKg: 4.5 },
      { id: 'payload', name: 'Payload Bay', massKg: 2.8 },
      { id: 'nose', name: 'Nosecone + Avionics', massKg: 1.9 },
    ];
    // At 6.0 m/s: booster KE = 0.5 * 4.5 * 36 = 81.0 J (< 101.69 J = 75 ft-lbf) -> PASS
    const safe = evaluateSectionLandingSafety(sections, 6.0, 22.0, 305.0);
    expect(safe.passesUsliAllSections).toBe(true);
    expect(safe.passesIrecMainSpeed).toBe(true);
    expect(safe.passesIrecDrogueWindow).toBe(true);
    expect(safe.passesIrecMainDeployAlt).toBe(true);
    expect(safe.maxSectionKineticEnergyJ).toBeCloseTo(81.0, 6);
    expect(safe.maxSectionKineticEnergyJ).toBeLessThan(USLI_MAX_SECTION_KE_J);

    // At 7.2 m/s: passes IREC landing (< 11 m/s), but booster KE = 116.64 J > 101.69 J -> FAILS USLI!
    const heavyBooster = evaluateSectionLandingSafety(sections, 7.2, 22.0, 500.0);
    expect(heavyBooster.passesIrecMainSpeed).toBe(true);
    expect(heavyBooster.passesIrecMainDeployAlt).toBe(false);
    expect(heavyBooster.passesUsliAllSections).toBe(false);
    expect(heavyBooster.sections[0].passesUsli75FtLbf).toBe(false);
    expect(heavyBooster.sections[1].passesUsli75FtLbf).toBe(true);

    // Single-deploy with 11.5 m/s fails IREC landing speed (< 11 m/s) and has null drogue window
    const single = evaluateSectionLandingSafety(sections, 11.5, null, null);
    expect(single.passesIrecMainSpeed).toBe(false);
    expect(single.passesIrecDrogueWindow).toBeNull();
    expect(single.passesIrecMainDeployAlt).toBeNull();

    // Fail-closed validation on empty sections, negative mass, or negative deploy altitude
    expect(() => evaluateSectionLandingSafety([], 5.0)).toThrow(RangeError);
    expect(() => evaluateSectionLandingSafety([{ id: 'bad', name: 'Bad', massKg: -1 }], 5.0)).toThrow(RangeError);
    expect(() => evaluateSectionLandingSafety(sections, 5.0, 20.0, -10)).toThrow(RangeError);
    expect(() => evaluateSectionLandingSafety(sections, Number.NaN)).toThrow(RangeError);
  });
});
