import { describe, expect, it } from 'vitest';
import {
  STRUCTURAL_SCREENING_DISCLAIMER,
  evaluateMaxQStructuralScreening,
} from './structuralLoads';
import type { RocketVehicle } from '../core/types';

const SAMPLE_VEHICLE: RocketVehicle = {
  id: 'struct-test',
  name: 'High-Q Test Rocket',
  version: '1.0',
  author: 'test',
  components: [
    {
      id: 'nc',
      name: 'Nose',
      type: 'nosecone',
      shape: 'vonkarman',
      length: 0.45,
      baseDiameter: 0.102,
      wallThickness: 0.0025,
      isHollow: true,
      materialId: 'fiberglass',
    },
    {
      id: 'bt-upper',
      name: 'Payload Tube',
      type: 'bodytube',
      length: 0.70,
      outerDiameter: 0.102,
      innerDiameter: 0.098,
      materialId: 'fiberglass',
    },
    {
      id: 'bt-booster',
      name: 'Booster Tube',
      type: 'bodytube',
      length: 0.90,
      outerDiameter: 0.102,
      innerDiameter: 0.098,
      materialId: 'cardboard',
    },
  ],
};

describe('Max-Q structural bending & NASA SP-8007 buckling screening', () => {
  it('computes finite bending moments, NASA SP-8007 buckling stress, and ranks thinner/weaker tubes worse', () => {
    const res = evaluateMaxQStructuralScreening({
      vehicle: SAMPLE_VEHICLE,
      maxDynamicPressurePa: 85_000, // ~M 1.1 sea-level high-Q
      cnAlphaPerRad: 12.0,
      cpFromNoseM: 1.55,
      referenceDiameterM: 0.102,
      gustAlphaDeg: 5.0,
    });

    expect(res.provenanceTier).toBe('engineering-model');
    expect(res.disclaimer).toBe(STRUCTURAL_SCREENING_DISCLAIMER);
    expect(res.rows).toHaveLength(2);
    expect(res.normalForceN).toBeGreaterThan(500);
    // Cardboard booster has much lower E and allowable stress than fiberglass payload tube
    const payload = res.rows.find((r) => r.componentId === 'bt-upper')!;
    const booster = res.rows.find((r) => r.componentId === 'bt-booster')!;
    expect(payload.nasaSp8007BucklingStressPa).toBeGreaterThan(booster.nasaSp8007BucklingStressPa * 5);
    expect(res.worstSafetyFactor).toBeGreaterThan(0);
    expect(Number.isFinite(res.worstSafetyFactor!)).toBe(true);
  });

  it('flags caution when high dynamic pressure drives safety factor below 2.0', () => {
    const extreme = evaluateMaxQStructuralScreening({
      vehicle: SAMPLE_VEHICLE,
      maxDynamicPressurePa: 450_000, // extreme supersonic low-altitude Q
      cnAlphaPerRad: 14.0,
      cpFromNoseM: 1.65,
      referenceDiameterM: 0.102,
      gustAlphaDeg: 10.0,
    });
    expect(extreme.caution).toBe(true);
    expect(extreme.worstSafetyFactor!).toBeLessThan(2.0);
  });

  it('fails closed on non-positive dynamic pressure or out-of-range gust AoA', () => {
    expect(() =>
      evaluateMaxQStructuralScreening({
        vehicle: SAMPLE_VEHICLE,
        maxDynamicPressurePa: 0,
        cnAlphaPerRad: 10,
        cpFromNoseM: 1.2,
        referenceDiameterM: 0.1,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMaxQStructuralScreening({
        vehicle: SAMPLE_VEHICLE,
        maxDynamicPressurePa: 25_000,
        cnAlphaPerRad: 10,
        cpFromNoseM: 1.2,
        referenceDiameterM: 0.1,
        gustAlphaDeg: 45,
      }),
    ).toThrow(RangeError);
  });
});
