import { describe, expect, it } from 'vitest';
import { COUPLED_BATES_PRESETS, saintRobertSiFromMmPerSecMpaN, simulateCoupledBates } from './grainRegression';
import { buildSradMotorSpec, exportSradRaspEng, impulseClassFromNs, sradMotorNote, SRAD_UNVALIDATED_NOTE } from './sradBridge';
import { parseRaspEng } from '../formats/engParser';

describe('SRAD grain ballistics -> 6-DOF MotorSpec & RASP .eng bridge', () => {
  const sim = simulateCoupledBates({
    grain: {
      outerDiameter: 0.054,
      coreDiameter: 0.018,
      length: 0.1,
      inhibitedEnds: false,
    },
    grainCount: 3,
    throatDiameter: 0.0135,
    expansionRatio: 8,
    burnRateCoeffSi: saintRobertSiFromMmPerSecMpaN(
      COUPLED_BATES_PRESETS.apcp_standard.burnRateCoeffMmMpa,
      COUPLED_BATES_PRESETS.apcp_standard.burnRateExponent,
    ),
    burnRateExponent: COUPLED_BATES_PRESETS.apcp_standard.burnRateExponent,
    cstar: COUPLED_BATES_PRESETS.apcp_standard.cstar,
    gamma: COUPLED_BATES_PRESETS.apcp_standard.gamma,
    propDensity: COUPLED_BATES_PRESETS.apcp_standard.propDensity,
    webStep: 0.0005,
  });

  it('builds a valid monotonic MotorSpec and classifies impulse class accurately', () => {
    expect(impulseClassFromNs(150)).toBe('G');
    expect(impulseClassFromNs(1200)).toBe('J');
    const motor = buildSradMotorSpec(sim, {
      designation: '54mm-3G-APCP-SRAD',
      outerDiameterM: 0.054,
      totalLengthM: 0.34,
      dryCasingMassKg: 0.42,
    });
    expect(motor.manufacturer).toBe('SRAD (Labs)');
    expect(motor.diameter).toBeCloseTo(0.054, 4);
    expect(motor.length).toBeCloseTo(0.34, 4);
    expect(motor.dryMass).toBeCloseTo(0.42, 4);
    expect(motor.totalMass).toBeCloseTo(0.42 + sim.propellantMassKg, 3);
    expect(motor.thrustCurve.length).toBeGreaterThanOrEqual(5);
    expect(motor.thrustCurve[motor.thrustCurve.length - 1].thrust).toBe(0);
    for (let i = 1; i < motor.thrustCurve.length; i++) {
      expect(motor.thrustCurve[i].time).toBeGreaterThan(motor.thrustCurve[i - 1].time);
    }
  });

  it('exports a standard RASP .eng file that round-trips cleanly through parseRaspEng', () => {
    const motor = buildSradMotorSpec(sim, {
      designation: 'K500-SRAD',
      outerDiameterM: 0.054,
      totalLengthM: 0.34,
      dryCasingMassKg: 0.4,
    });
    const eng = exportSradRaspEng(motor);
    expect(eng).toContain(SRAD_UNVALIDATED_NOTE);
    const parsed = parseRaspEng(eng);
    expect(parsed.designation).toBe('K500-SRAD');
    expect(parsed.diameter).toBeCloseTo(0.054, 4);
    expect(parsed.propellantMass).toBeCloseTo(motor.propellantMass, 3);
    expect(parsed.thrustCurve.length).toBeGreaterThanOrEqual(4);
  });

  it('discloses an assumed casing mass in the note and the exported file', () => {
    const motor = buildSradMotorSpec(sim, { designation: 'K500', outerDiameterM: 0.054, totalLengthM: 0.34 });
    const eng = exportSradRaspEng(motor, sradMotorNote(motor, false));
    expect(eng).toContain(`Dry casing mass ASSUMED ${(motor.dryMass * 1000).toFixed(0)} g`);
    expect(() => parseRaspEng(eng)).not.toThrow();
    expect(sradMotorNote(motor, true)).toBe(SRAD_UNVALIDATED_NOTE);
  });

  it('fails closed on invalid physical dimensions or dry casing mass', () => {
    expect(() =>
      buildSradMotorSpec(sim, { designation: 'Bad', outerDiameterM: 0, totalLengthM: 0.3 }),
    ).toThrow(RangeError);
    expect(() =>
      buildSradMotorSpec(sim, { designation: 'Bad', outerDiameterM: 0.054, totalLengthM: 0.3, dryCasingMassKg: -0.1 }),
    ).toThrow(RangeError);
  });

  it('preserves strict monotonicity on sub-millisecond curves and exact rounded mass sum', () => {
    const fastSim = {
      ...sim,
      timeS: [0, 0.00002, 0.00004, 0.0001, 0.00018, 0.01],
      thrustN: [120, 125, 130, 140, 135, 0],
      propellantMassKg: 0.12344,
    };
    const motor = buildSradMotorSpec(fastSim, {
      designation: 'Fast-SRAD',
      outerDiameterM: 0.054,
      totalLengthM: 0.34,
      dryCasingMassKg: 0.12344,
    });
    expect(motor.thrustCurve[0]).toEqual({ time: 0, thrust: 0 });
    for (let i = 1; i < motor.thrustCurve.length; i++) {
      expect(motor.thrustCurve[i].time).toBeGreaterThan(motor.thrustCurve[i - 1].time);
    }
    expect(Number((motor.dryMass + motor.propellantMass).toFixed(4))).toBe(motor.totalMass);
  });
});
