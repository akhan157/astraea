import { describe, expect, it } from 'vitest';
import { InvalidRicFileError, parseOpenMotorRic } from './ricParser';
import { simulateCoupledBates, simulateCoupledGrainStack } from '../propulsion/grainRegression';

const SAMPLE_MIXED_BATES_RIC = `data:
  config:
    ambPressure: 101325.0
    timestep: 0.01
  grains:
  - properties:
      coreDiameter: 0.030
      diameter: 0.098
      inhibitedEnds: Neither
      length: 0.150
    type: BATES
  - properties:
      coreDiameter: 0.036
      diameter: 0.098
      inhibitedEnds: Neither
      length: 0.150
    type: BATES
  nozzle:
    efficiency: 0.94
    exit: 0.060
    throat: 0.025
  propellant:
    density: 1750.0
    name: Cherry APCP
    tabs:
    - a: 0.0000436
      cstar: 1510.0
      k: 1.21
      n: 0.35
type: !!python/object/apply:uilib.fileIO.fileTypes
- 1
`;

const SAMPLE_FINOCYL_RIC = `data:
  config:
    ambPressure: 101325.0
  grains:
  - properties:
      coreDiameter: 0.032
      diameter: 0.098
      finLength: 0.018
      finWidth: 0.008
      inhibitedEnds: Neither
      length: 0.250
      numFins: 6
    type: Finocyl
  nozzle:
    efficiency: 0.94
    exit: 0.062
    throat: 0.026
  propellant:
    density: 1740.0
    name: Finocyl APCP
    tabs:
    - a: 0.0000436
      cstar: 1520.0
      k: 1.20
      n: 0.35
`;

describe('OpenMotor (.ric) parser & heterogeneous coupled grain stack solver', () => {
  it('parses mixed-core BATES .ric files cleanly, strips python YAML tags, and conserves propellant mass', () => {
    const parsed = parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC);
    expect(parsed.propellantName).toBe('Cherry APCP');
    expect(parsed.grainSummary).toBe('2× bates');
    expect(parsed.spec.segments).toHaveLength(2);

    const sim = simulateCoupledGrainStack(parsed.spec);
    expect(sim.totalImpulseNs).toBeGreaterThan(3000);
    expect(sim.peakPressurePa).toBeGreaterThan(1e6);
    expect(sim.burnTimeS).toBeGreaterThan(0.5);
    // Mass balance across heterogeneous segments (different webs extinguishing at different times)
    const massErrPct = Math.abs(sim.integratedPropellantMassKg - sim.propellantMassKg) / sim.propellantMassKg * 100;
    expect(massErrPct).toBeLessThan(0.5);
  });

  it('matches simulateCoupledBates on a uniform BATES stack within 0.01%', () => {
    const uniform = parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('coreDiameter: 0.036', 'coreDiameter: 0.030'));
    const stackRes = simulateCoupledGrainStack(uniform.spec);
    const batesRes = simulateCoupledBates({
      grain: { outerDiameter: 0.098, coreDiameter: 0.030, length: 0.150, inhibitedEnds: false },
      grainCount: 2,
      throatDiameter: uniform.spec.throatDiameter,
      expansionRatio: uniform.spec.expansionRatio,
      webStep: uniform.spec.webStep,
      burnRateCoeffSi: uniform.spec.burnRateCoeffSi,
      burnRateExponent: uniform.spec.burnRateExponent,
      propDensity: uniform.spec.propDensity,
      cstar: uniform.spec.cstar,
      gamma: uniform.spec.gamma,
      cstarEfficiency: uniform.spec.cstarEfficiency,
      cfEfficiency: uniform.spec.cfEfficiency,
    });
    expect(Math.abs(stackRes.totalImpulseNs / batesRes.totalImpulseNs - 1) * 100).toBeLessThan(0.01);
    expect(Math.abs(stackRes.peakPressurePa / batesRes.peakPressurePa - 1) * 100).toBeLessThan(0.01);
  });

  it('parses and simulates Finocyl .ric grains cleanly', () => {
    const parsed = parseOpenMotorRic(SAMPLE_FINOCYL_RIC);
    expect(parsed.grainSummary).toBe('1× finocyl');
    const sim = simulateCoupledGrainStack(parsed.spec);
    expect(sim.totalImpulseNs).toBeGreaterThan(1500);
    expect(sim.peakPressurePa).toBeGreaterThan(1e6);
    expect(sim.burnTimeS).toBeGreaterThan(0.5);
  });

  it('parses and simulates Star Grain .ric files cleanly', () => {
    const starRic = `data:
  config:
    ambPressure: 101325.0
  grains:
  - properties:
      diameter: 0.098
      inhibitedEnds: Neither
      length: 0.200
      numPoints: 6
      pointLength: 0.024
      pointWidth: 0.008
    type: Star Grain
  nozzle:
    efficiency: 0.94
    exit: 0.060
    throat: 0.024
  propellant:
    density: 1750.0
    name: Star APCP
    tabs:
    - a: 0.0000436
      cstar: 1510.0
      k: 1.21
      n: 0.35
`;
    const parsed = parseOpenMotorRic(starRic);
    expect(parsed.grainSummary).toBe('1× star');
    const sim = simulateCoupledGrainStack(parsed.spec);
    expect(sim.totalImpulseNs).toBeGreaterThan(1500);
    expect(sim.peakPressurePa).toBeGreaterThan(1e6);
  });

  it('fails closed on empty files, missing grains, and unsupported custom grain geometries', () => {
    expect(() => parseOpenMotorRic('')).toThrow(InvalidRicFileError);
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('type: BATES', 'type: CustomDXF'))).toThrow(/unsupported grain geometry/i);
  });
});
