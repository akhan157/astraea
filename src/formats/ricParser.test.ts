import { describe, expect, it } from 'vitest';
import { InvalidRicFileError, MAX_RIC_BYTES, parseOpenMotorRic } from './ricParser';
import { MAX_WEB_SAMPLES, regressBates, simulateCoupledBates, simulateCoupledGrainStack } from '../propulsion/grainRegression';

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

  it('fails closed on empty files, missing grains, unsupported geometry, malformed YAML, duplicate fields, and oversized files', () => {
    expect(() => parseOpenMotorRic('')).toThrow(InvalidRicFileError);
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('type: BATES', 'type: CustomDXF'))).toThrow(/unsupported grain geometry/i);

    // Malformed YAML: tab indentation
    expect(() => parseOpenMotorRic('data:\n\tgrains:\n')).toThrow(/tab indentation/i);

    // Malformed YAML: unclosed quote
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('Cherry APCP', '"Cherry APCP'))).toThrow(/unclosed string quote/i);

    // Malformed YAML: garbage non-key-value line in section
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('throat: 0.025', 'not a valid yaml line'))).toThrow(/malformed YAML/i);

    // Duplicate field in nozzle or grain properties (including empty-then-valued duplicates)
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('throat: 0.025', 'throat: 0.025\n    throat: 0.030'))).toThrow(/duplicate field 'throat'/i);
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('throat: 0.025', 'throat:\n    throat: 0.025'))).toThrow(/duplicate field 'throat'/i);
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('length: 0.150', 'length: 0.150\n      length: 0.200'))).toThrow(/duplicate field 'length'/i);

    // Malformed YAML indentation: grain property dedented to or above `properties:` level
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('      length: 0.150', '    length: 0.150'))).toThrow(/malformed YAML indentation/i);

    // Nested field under an unrelated empty sub-mapping must NOT be flattened into nozzle
    expect(() => parseOpenMotorRic(SAMPLE_MIXED_BATES_RIC.replace('    throat: 0.025', '    extra:\n      throat: 0.025'))).toThrow(/missing required field 'throat'/i);

    // Duplicate `properties:` container in the same grain must fail closed instead of merging
    expect(() => parseOpenMotorRic(
      SAMPLE_MIXED_BATES_RIC.replace(
        '      length: 0.150\n    type: BATES',
        '      length: 0.150\n    properties:\n      diameter: 0.098\n    type: BATES',
      ),
    )).toThrow(/duplicate field 'properties'/i);

    // Nested grain-shaped YAML sequence under an empty property mapping must NOT spawn extra grains
    const nestedGrainSeq = `data:
  config:
    ambPressure: 101325.0
  grains:
  - properties:
      coreDiameter: 0.030
      diameter: 0.098
      extra:
      - properties:
          coreDiameter: 0.036
          diameter: 0.098
          length: 0.150
        type: BATES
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
`;
    const parsedNested = parseOpenMotorRic(nestedGrainSeq);
    expect(parsedNested.spec.segments).toHaveLength(1);
    expect(parsedNested.grainSummary).toBe('1× bates');

    // Oversized file exceeds MAX_RIC_BYTES
    const oversized = SAMPLE_MIXED_BATES_RIC + '#'.repeat(MAX_RIC_BYTES + 10);
    expect(() => parseOpenMotorRic(oversized)).toThrow(/exceeds 2 MB cap/i);
  });

  it('computes ideal c* from OpenMotor (t, m, k) gas properties when cstar is omitted', () => {
    const openMotorNative = SAMPLE_MIXED_BATES_RIC.replace(
      '      cstar: 1510.0',
      '      m: 23.67\n      t: 3500.0',
    );
    const parsed = parseOpenMotorRic(openMotorNative);
    // Ideal c* = sqrt((8314.462618 / 23.67) * 3500) / Gamma(1.21) ≈ 1704 m/s
    expect(parsed.spec.cstar).toBeGreaterThan(1690);
    expect(parsed.spec.cstar).toBeLessThan(1720);
    expect(parsed.warnings.some((w) => /computed ideal c\*.*from OpenMotor gas properties/i.test(w))).toBe(true);
  });

  it('emits explicit warnings for multi-pressure-regime tabs and ignored/approximated fields', () => {
    const multiRegime = SAMPLE_MIXED_BATES_RIC.replace(
      '      n: 0.35',
      '      n: 0.35\n    - a: 0.0000510\n      cstar: 1510.0\n      k: 1.21\n      n: 0.42',
    ).replace('inhibitedEnds: Neither', 'inhibitedEnds: Top');
    const parsed = parseOpenMotorRic(multiRegime);
    expect(parsed.warnings.some((w) => /2 pressure-regime burn-rate tabs/i.test(w))).toBe(true);
    expect(parsed.warnings.some((w) => /inhibitedEnds='Top'/i.test(w))).toBe(true);
  });

  it('enforces hard webSamples cap on tiny webStep in grainRegression (20,000 samples exact ceiling)', () => {
    // Web thickness = (0.1 - 0.02) / 2 = 0.04 m -> 19,999 intervals = 20,000 samples (allowed)
    const atCap = regressBates(
      { outerDiameter: 0.1, coreDiameter: 0.02, length: 0.2, inhibitedEnds: true },
      0.04 / (MAX_WEB_SAMPLES - 1),
      0.01,
    );
    expect(atCap.webBurned.length).toBeLessThanOrEqual(MAX_WEB_SAMPLES);

    // 20,000 intervals = 20,001 samples -> rejected
    expect(() =>
      regressBates(
        { outerDiameter: 0.1, coreDiameter: 0.02, length: 0.2, inhibitedEnds: true },
        0.04 / MAX_WEB_SAMPLES,
        0.01,
      ),
    ).toThrow(new RegExp(`exceeds cap of ${MAX_WEB_SAMPLES}`));

    expect(() =>
      regressBates(
        { outerDiameter: 0.1, coreDiameter: 0.02, length: 0.2, inhibitedEnds: true },
        1e-9,
        0.01,
      ),
    ).toThrow(new RegExp(`exceeds cap of ${MAX_WEB_SAMPLES}`));
  });
});
