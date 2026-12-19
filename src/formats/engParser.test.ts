/**
 * RASP .eng and RockSim .rse motor adapter tests.
 *
 * The core contract: impulse metrics (totalImpulse, avgThrust, maxThrust,
 * burnTime) are DERIVED from the tabulated thrust curve — header/nameplate
 * numbers are ignored beyond the identifier — and the record is fail-closed
 * validated via validateMotorSpec.
 */
import { describe, it, expect } from 'vitest';
import { parseRaspEng, parseRaspEngAll, parseRseXml, exportToEng, exportToRse, InvalidRaspEngError, InvalidRseFileError } from './engParser';
import { CERTIFIED_MOTORS, normalizeMotorId, validateMotorSpec, getMotorImpulseTotal } from '../propulsion/motorDatabase';
import { deriveEditedMotor, insertPoint } from '../propulsion/curveEditing';

const SAMPLE_ENG = [
  '; Estes C6 certified thrust curve (RASP .eng layout)',
  'Estes C6 18 70 Estes 8.8 6.06 14.2 0.0125 0.0248',
  '0.00 0.0',
  '0.08 4.5',
  '0.18 14.2',
  '0.28 8.5',
  '0.50 4.8',
  '1.00 4.4',
  '1.50 4.2',
  '1.86 0.0',
  '',
].join('\n');

const SAMPLE_RSE = `<?xml version="1.0" encoding="UTF-8"?>
<rocket-engine-data>
  <motor-type>solid</motor-type>
  <manufacturer>Estes</manufacturer>
  <code>C6</code>
  <description>Estes C6-3</description>
  <diameter>18</diameter>
  <length>70</length>
  <init-weight>24.8</init-weight>
  <prop-weight>12.5</prop-weight>
  <burn-time>1.86</burn-time>
  <avg-thrust>6.06</avg-thrust>
  <peak-thrust>14.2</peak-thrust>
  <data>
    <data-point><time>0.00</time><thrust>0</thrust></data-point>
    <data-point><time>0.08</time><thrust>4.5</thrust></data-point>
    <data-point><time>0.18</time><thrust>14.2</thrust></data-point>
    <data-point><time>0.28</time><thrust>8.5</thrust></data-point>
    <data-point><time>0.50</time><thrust>4.8</thrust></data-point>
    <data-point><time>1.00</time><thrust>4.4</thrust></data-point>
    <data-point><time>1.50</time><thrust>4.2</thrust></data-point>
    <data-point><time>1.86</time><thrust>0</thrust></data-point>
  </data>
</rocket-engine-data>`;

describe('RASP .eng parser', () => {
  it('parses header geometry/mass and derives impulse metrics from the curve', () => {
    const m = parseRaspEng(SAMPLE_ENG);
    expect(m.designation).toBe('Estes C6');
    expect(m.id).toBe('estes_c6');
    expect(m.diameter).toBeCloseTo(0.018, 6);
    expect(m.length).toBeCloseTo(0.070, 6);
    expect(m.propellantMass).toBeCloseTo(0.0125, 6);
    expect(m.totalMass).toBeCloseTo(0.0248, 6);
    expect(m.dryMass).toBeCloseTo(0.0123, 6);
    expect(m.burnTime).toBeCloseTo(1.86, 3);
    expect(m.maxThrust).toBeCloseTo(14.2, 3);

    expect(m.thrustCurve.length).toBe(8);
    expect(m.thrustCurve[0].time).toBe(0);
    expect(m.thrustCurve[0].thrust).toBe(0);
    expect(m.thrustCurve[7].time).toBeCloseTo(1.86, 3);

    // Trapezoidal integral of the sample curve lands within 5% of the 8.8 N*s
    // nameplate, and every metric traces back to the curve.
    const impulse = getMotorImpulseTotal(m);
    expect(impulse).toBeGreaterThan(8.8 * 0.95);
    expect(impulse).toBeLessThan(8.8 * 1.05);
    expect(m.totalImpulse).toBe(impulse);
    expect(m.avgThrust).toBeCloseTo(impulse / m.burnTime, 9);
    expect(m.impulseClass).toBe('C');
    expect(() => validateMotorSpec(m)).not.toThrow();
  });

  it('ignores the nameplate impulse/avg/peak header columns entirely', () => {
    // Header claims an absurd 9999 N*s impulse — the curve must win.
    const text = ['Bogus Motor 18 70 Vendor 9999 9999 9999 0.0125 0.0248', '0 0', '1 5', '2 0'].join('\n');
    const m = parseRaspEng(text);
    // Trapezoid: 0.5*5*1 + 0.5*5*1 = 5 N*s.
    expect(m.totalImpulse).toBeCloseTo(5, 9);
    expect(m.maxThrust).toBe(5);
    expect(m.burnTime).toBe(2);
    expect(m.avgThrust).toBeCloseTo(2.5, 9);
  });

  it('tolerates comments, blank lines, and multiple time/thrust pairs per line', () => {
    const text = [
      '# comment one',
      '; comment two',
      '',
      '   ',
      'Estes C6 18 70 Estes 8.8 6.06 14.2 0.0125 0.0248',
      '0 0 0.08 4.5 0.18 14.2',
      '0.28 8.5',
      '1.86 0',
    ].join('\n');
    const m = parseRaspEng(text);
    expect(m.thrustCurve.length).toBe(5);
    expect(m.burnTime).toBeCloseTo(1.86, 6);
  });

  it('throws on missing or comment-only input', () => {
    expect(() => parseRaspEng('')).toThrow(InvalidRaspEngError);
    expect(() => parseRaspEng('\n; only comments\n# here\n')).toThrow(InvalidRaspEngError);
  });

  it('throws on malformed headers', () => {
    // Fewer than 4 numbers (diameter, length, propellant, total).
    expect(() => parseRaspEng('Just a name\n0 0\n1 1\n2 0')).toThrow(InvalidRaspEngError);
    // Non-positive propellant mass.
    expect(() => parseRaspEng('Motor 18 70 V 8.8 6 14 -0.5 0.1\n0 0\n1 1\n2 0')).toThrow(InvalidRaspEngError);
    // Propellant exceeding total mass.
    expect(() => parseRaspEng('Motor 18 70 V 8.8 6 14 2.0 0.1\n0 0\n1 1\n2 0')).toThrow(InvalidRaspEngError);
  });

  it('throws on malformed thrust curves', () => {
    const hdr = 'Motor 18 70 V 8.8 6 14 0.0125 0.0248\n';
    // No data lines after the header.
    expect(() => parseRaspEng(hdr)).toThrow(InvalidRaspEngError);
    // Single point.
    expect(() => parseRaspEng(hdr + '0 0')).toThrow(InvalidRaspEngError);
    // Non-numeric data line.
    expect(() => parseRaspEng(hdr + '0 0\nabc def\n1 0')).toThrow(InvalidRaspEngError);
    // Decreasing time.
    expect(() => parseRaspEng(hdr + '0 0\n1 1\n0.5 0.5\n2 0')).toThrow(InvalidRaspEngError);
    // Negative thrust.
    expect(() => parseRaspEng(hdr + '0 0\n1 -1\n2 0')).toThrow(InvalidRaspEngError);
    // Negative-time start is still rejected: anchoring covers t>0 only.
    expect(() => parseRaspEng(hdr + '-0.5 1\n1 0')).toThrow(InvalidRaspEngError);
    // t=0 with an instantaneous non-zero thrust jump stays rejected
    // (mass-flow continuity is not an anchoring case).
    expect(() => parseRaspEng(hdr + '0 5\n1 0')).toThrow(InvalidRaspEngError);
    // Nonzero endpoint thrust.
    expect(() => parseRaspEng(hdr + '0 0\n1 1\n2 0.5')).toThrow(InvalidRaspEngError);
    // Degenerate zero-impulse curve is rejected by the fail-closed validator.
    expect(() => parseRaspEng(hdr + '0 0\n2 0')).toThrow(/curve fails motor validation/);
  });

  it('anchors certified files whose first sample is after ignition', () => {
    // Real ThrustCurve certified .eng data (Estes A8 shape): the first
    // sample sits 16 ms after ignition with thrust already positive and the
    // curve ends at zero. buildMotorSpec anchors the curve to (0, 0) instead
    // of rejecting it — sampled 2026-09-27, every certified Estes file does
    // this (2 ms to 256 ms gaps).
    const text = [
      'Estes A8 18 70 3 0.00384 0.01389 Estes',
      '0.016 1.080',
      '0.036 0.293',
      '0.534 0.000',
      '',
    ].join('\n');
    const m = parseRaspEng(text);
    expect(m.thrustCurve[0]).toEqual({ time: 0, thrust: 0 });
    expect(m.thrustCurve[1]).toEqual({ time: 0.016, thrust: 1.08 });
    expect(m.thrustCurve.length).toBe(4);
    expect(m.burnTime).toBeCloseTo(0.534, 6);
    // Anchored ignition ramp contributes 0.5 * 0.016 s * 1.08 N = 0.00864 N·s
    // on top of the tabulated samples; the record stays fail-closed valid.
    expect(m.totalImpulse).toBeGreaterThan(0);
    expect(() => validateMotorSpec(m)).not.toThrow();
  });

  it('accepts ThrustCurve duplicate-timestamp burnout drop to zero', () => {
    const text = [
      'M2505 98.0 548.0 0 3.423 6.258 CTI',
      '0.12 2600.0',
      '2.70 2182.0',
      '3.00 85.0',
      '3.00 0.0',
    ].join('\n');
    const m = parseRaspEng(text);
    expect(m.burnTime).toBeCloseTo(3.0001, 6);
    expect(m.thrustCurve.at(-1)).toEqual({ time: 3.0001, thrust: 0 });
  });

  it('clamps OpenMotor negligible 0.01 N ignition floor at t=0 while rejecting real jumps', () => {
    const text = [
      'O3267 152.4 1161.4 P 16.48 32.35 JP',
      '0 0.01',
      '0.01 2765.3',
      '9.52 3018.5',
      '9.53 0.0',
    ].join('\n');
    const m = parseRaspEng(text);
    expect(m.thrustCurve[0]).toEqual({ time: 0, thrust: 0 });
    expect(m.maxThrust).toBeCloseTo(3018.5, 3);
  });
});

describe('RockSim .rse parser', () => {
  it('parses RockSim XML into the same MotorSpec contract', () => {
    const m = parseRseXml(SAMPLE_RSE);
    expect(m.designation).toBe('Estes C6');
    expect(m.manufacturer).toBe('Estes');
    expect(m.diameter).toBeCloseTo(0.018, 6);
    expect(m.length).toBeCloseTo(0.070, 6);
    expect(m.propellantMass).toBeCloseTo(0.0125, 6);
    expect(m.totalMass).toBeCloseTo(0.0248, 6);
    expect(m.dryMass).toBeCloseTo(0.0123, 6);
    expect(m.burnTime).toBeCloseTo(1.86, 3);
    expect(m.maxThrust).toBeCloseTo(14.2, 3);
    expect(m.thrustCurve.length).toBe(8);

    const impulse = getMotorImpulseTotal(m);
    expect(impulse).toBeGreaterThan(8.8 * 0.95);
    expect(impulse).toBeLessThan(8.8 * 1.05);
    expect(m.totalImpulse).toBe(impulse);
    expect(() => validateMotorSpec(m)).not.toThrow();
  });

  it('derives burnTime/impulse from the curve, ignoring nameplate fields', () => {
    // Nameplate burn-time claims 9.99 s — the curve says 1.86 s.
    const text = SAMPLE_RSE.replace('<burn-time>1.86</burn-time>', '<burn-time>9.99</burn-time>');
    const m = parseRseXml(text);
    expect(m.burnTime).toBeCloseTo(1.86, 3);
    expect(m.totalImpulse).toBe(getMotorImpulseTotal(m));
  });

  it('throws on empty input and curve-less motors', () => {
    expect(() => parseRseXml('')).toThrow(InvalidRseFileError);
    const noData = SAMPLE_RSE.replace(/<data>[\s\S]*<\/data>/, '');
    expect(() => parseRseXml(noData)).toThrow(InvalidRseFileError);
    // Missing geometry.
    const noGeometry = SAMPLE_RSE.replace('<diameter>18</diameter>', '');
    expect(() => parseRseXml(noGeometry)).toThrow(InvalidRseFileError);
  });

  it('throws InvalidRseFileError on malformed XML', () => {
    expect(() => parseRseXml('<rocket-engine-data><diameter>18</diameter>')).toThrow(InvalidRseFileError);
  });
});

describe('RASP .eng export round-trip (exportToEng)', () => {
  it('emits the exact dialect parseRaspEng accepts and recovers every certified motor', () => {
    for (const motor of Object.values(CERTIFIED_MOTORS)) {
      const m = parseRaspEng(exportToEng(motor));
      expect(m.designation).toBe(motor.designation);
      expect(m.diameter).toBeCloseTo(motor.diameter, 9);
      expect(m.length).toBeCloseTo(motor.length, 9);
      expect(m.propellantMass).toBeCloseTo(motor.propellantMass, 9);
      expect(m.totalMass).toBeCloseTo(motor.totalMass, 9);
      expect(m.dryMass).toBeCloseTo(motor.dryMass, 9);
      expect(m.burnTime).toBeCloseTo(motor.burnTime, 9);
      expect(m.maxThrust).toBeCloseTo(motor.maxThrust, 9);
      // The certified nameplate totalImpulse is display data; the round-trip
      // contract is on the curve-derived integral both sides implement.
      expect(m.totalImpulse).toBeCloseTo(getMotorImpulseTotal(motor), 9);
      expect(m.avgThrust).toBeCloseTo(getMotorImpulseTotal(motor) / motor.burnTime, 9);
      expect(m.impulseClass).toBe(motor.impulseClass);
      expect(m.thrustCurve.length).toBe(motor.thrustCurve.length);
      for (let i = 0; i < motor.thrustCurve.length; i++) {
        expect(m.thrustCurve[i].time).toBeCloseTo(motor.thrustCurve[i].time, 12);
        expect(m.thrustCurve[i].thrust).toBeCloseTo(motor.thrustCurve[i].thrust, 12);
      }
      // The importer regenerates the id from the emitted designation.
      expect(m.id).toBe(normalizeMotorId(motor.designation));
      expect(() => validateMotorSpec(m)).not.toThrow();
    }
  });

  it('writes a header whose initials/geometry/mass columns survive re-import', () => {
    const motor = CERTIFIED_MOTORS.estes_c6;
    const text = exportToEng(motor);
    const firstLine = text.split('\n')[0];
    // Designation prefix intact, then diameter/length in mm, then the rest.
    expect(firstLine).toMatch(/^Estes C6 \d+(\.\d+)? \d+(\.\d+)? /);
    const m = parseRaspEng(text);
    expect(m.diameter).toBeCloseTo(0.018, 9);
    expect(m.length).toBeCloseTo(0.070, 9);
    expect(m.propellantMass).toBeCloseTo(0.0108, 9);
    expect(m.totalMass).toBeCloseTo(0.0231, 9);
  });

  it('sanitizes bare-number designation tokens instead of shifting the columns', () => {
    const motor = { ...CERTIFIED_MOTORS.estes_c6, id: 'kaboom_special', designation: '8 Kaboom 500 Special' };
    const m = parseRaspEng(exportToEng(motor));
    expect(m.designation).toBe('Kaboom Special');
    expect(m.diameter).toBeCloseTo(0.018, 9);
    expect(m.totalImpulse).toBeCloseTo(getMotorImpulseTotal(motor), 9);
  });

  it('round-trips a curve-edited, derived motor through the file layer', () => {
    const base = CERTIFIED_MOTORS.cesaroni_i205;
    const edited = insertPoint(base.thrustCurve, 0.32, 220);
    const motor = deriveEditedMotor(base, edited, 0.2, 0.36);
    const m = parseRaspEng(exportToEng(motor));
    expect(m.designation).toBe(motor.designation);
    expect(m.burnTime).toBeCloseTo(motor.burnTime, 9);
    expect(m.totalImpulse).toBeCloseTo(motor.totalImpulse, 9);
    expect(m.avgThrust).toBeCloseTo(motor.avgThrust, 9);
    expect(m.maxThrust).toBeCloseTo(motor.maxThrust, 9);
    expect(m.propellantMass).toBeCloseTo(0.2, 9);
    expect(m.totalMass).toBeCloseTo(0.36, 9);
    expect(() => validateMotorSpec(m)).not.toThrow();
  });

  it('refuses to export an invalid record instead of emitting what the parser rejects', () => {
    const bad = {
      ...CERTIFIED_MOTORS.estes_c6,
      burnTime: 2,
      thrustCurve: [
        { time: 0, thrust: 0 },
        { time: 1, thrust: 5 },
        { time: 2, thrust: 1 },
      ],
    };
    expect(() => exportToEng(bad)).toThrow(/endpoints must be zero/);
  });
});

describe('RockSim .rse export round-trip (exportToRse)', () => {
  it('emits the exact dialect parseRseXml accepts and recovers every certified motor', () => {
    for (const motor of Object.values(CERTIFIED_MOTORS)) {
      const m = parseRseXml(exportToRse(motor));
      // Documented code mapping: manufacturer-prefixed designations
      // round-trip exactly; others re-import manufacturer-qualified.
      const prefixed = motor.designation.toLowerCase().startsWith(motor.manufacturer.trim().toLowerCase() + ' ');
      expect(m.designation).toBe(prefixed ? motor.designation : `${motor.manufacturer.trim()} ${motor.designation.trim()}`);
      expect(m.manufacturer).toBe(motor.manufacturer);
      expect(m.diameter).toBeCloseTo(motor.diameter, 9);
      expect(m.length).toBeCloseTo(motor.length, 9);
      expect(m.propellantMass).toBeCloseTo(motor.propellantMass, 9);
      expect(m.totalMass).toBeCloseTo(motor.totalMass, 9);
      expect(m.burnTime).toBeCloseTo(motor.burnTime, 9);
      expect(m.thrustCurve.length).toBe(motor.thrustCurve.length);
      // Curve-derived authority both sides: nameplate numbers are display.
      expect(m.totalImpulse).toBeCloseTo(getMotorImpulseTotal(motor), 9);
      expect(m.maxThrust).toBeCloseTo(motor.maxThrust, 9);
    }
  });

  it('round-trips a curve-edited, derived motor through the file layer', () => {
    const base = CERTIFIED_MOTORS.cesaroni_i205;
    const edited = insertPoint(base.thrustCurve, 0.32, 220);
    const motor = deriveEditedMotor(base, edited, 0.2, 0.36);
    const m = parseRseXml(exportToRse(motor));
    const derivedPrefixed = motor.designation.toLowerCase().startsWith(motor.manufacturer.trim().toLowerCase() + ' ');
    expect(m.designation).toBe(derivedPrefixed ? motor.designation : `${motor.manufacturer.trim()} ${motor.designation.trim()}`);
    expect(m.burnTime).toBeCloseTo(motor.burnTime, 9);
    expect(m.totalImpulse).toBeCloseTo(motor.totalImpulse, 9);
  });

  it('refuses to export an invalid record instead of emitting what the parser rejects', () => {
    const bad = {
      ...CERTIFIED_MOTORS.estes_c6,
      burnTime: 2,
      thrustCurve: [
        { time: 0, thrust: 0 },
        { time: 1, thrust: 5 },
        { time: 2, thrust: 1 },
      ],
    };
    expect(() => exportToRse(bad)).toThrow(/endpoints must be zero/);
  });
});

describe('RockSim engine-database .rse (the published ThrustCurve layout)', () => {
  const db = (type: string, rows: string) => `<engine-database><engine-list><engine code="H99" mfg="Test" dia="38." len="400." initWt="450." propWt="95." Type="${type}"><data>${rows}</data></engine></engine-list></engine-database>`;
  const ROWS = '<eng-data t="0." f="0." m="95." cg="200."/><eng-data t="0.5" f="150." m="60." cg="210."/><eng-data t="1.5" f="120." m="10." cg="230."/><eng-data t="2." f="0." m="0." cg="240."/>';

  it('imports a solid record from attributes without a mass table', () => {
    const m = parseRseXml(db('reloadable', ROWS));
    expect(m.designation).toBe('Test H99');
    expect(m.diameter).toBeCloseTo(0.038, 12);
    expect(m.propellantMass).toBeCloseTo(0.095, 12);
    expect(m.massTable).toBeUndefined();
  });

  it('turns a hybrid record\'s m and cg samples into the motor mass table (coverage-10pct R11)', () => {
    const m = parseRseXml(db('hybrid', ROWS));
    const t = m.massTable!;
    expect(t[0]).toEqual({ time: 0, massKg: 0.45, cgFromAftM: 0.2 });
    expect(t[1].massKg).toBeCloseTo(0.355 + 0.06, 12);
    expect(t[1].cgFromAftM).toBeCloseTo(0.19, 12);
    expect(t.at(-1)!.massKg).toBeCloseTo(m.dryMass, 12);
  });

  it('refuses a file with more than one engine', () => {
    const two = db('hybrid', ROWS).replace('</engine-list>', '<engine code="X"/></engine-list>');
    expect(() => parseRseXml(two)).toThrow(InvalidRseFileError);
  });

  it('deduplicates/nudges duplicate interior ThrustCurve .rse timestamps (B13 K1620 pattern) while rejecting decreasing timestamps', () => {
    // Exact B13 CTI K1620-Vmax pattern: two samples at t=0.08 s with distinct thrust.
    const dupRows = [
      '<eng-data t="0." f="0." m="1212." cg="120."/>',
      '<eng-data t="0.07" f="1440.22" m="1181.81" cg="120."/>',
      '<eng-data t="0.08" f="1436.37" m="1174.65" cg="120."/>',
      '<eng-data t="0.08" f="1827.48" m="1174.65" cg="120."/>',
      '<eng-data t="0.09" f="1418.68" m="1166.56" cg="120."/>',
      '<eng-data t="0.09" f="1418.68" m="1166.56" cg="120."/>',
      '<eng-data t="1.531" f="0." m="0." cg="120."/>',
    ].join('');
    const xml = `<engine-database><engine-list><engine code="K1620-Vmax" mfg="CTI" dia="98." len="240." initWt="3077." propWt="1212." Type="unspecified"><data>${dupRows}</data></engine></engine-list></engine-database>`;
    const m = parseRseXml(xml);
    expect(m.designation).toBe('CTI K1620-Vmax');
    // Peak value 1827.48 is preserved, identical (0.09, 1418.68) collapsed, all times strictly increasing.
    expect(m.maxThrust).toBeCloseTo(1827.48, 6);
    expect(m.thrustCurve).toHaveLength(6);
    for (let i = 1; i < m.thrustCurve.length; i++) {
      expect(m.thrustCurve[i].time).toBeGreaterThan(m.thrustCurve[i - 1].time);
    }
    expect(m.thrustCurve[2].time).toBeCloseTo(0.08, 9);
    expect(m.thrustCurve[3].time).toBeCloseTo(0.0801, 9);
    expect(() => validateMotorSpec(m)).not.toThrow();

    // Hybrid mass table also stays strictly increasing under duplicate interior timestamps.
    const hybridDup = db('hybrid', [
      '<eng-data t="0." f="0." m="95." cg="200."/>',
      '<eng-data t="0.5" f="150." m="60." cg="210."/>',
      '<eng-data t="0.5" f="165." m="59." cg="210."/>',
      '<eng-data t="2." f="0." m="0." cg="240."/>',
    ].join(''));
    const hm = parseRseXml(hybridDup);
    for (let i = 1; i < hm.massTable!.length; i++) {
      expect(hm.massTable![i].time).toBeGreaterThan(hm.massTable![i - 1].time);
    }
    expect(() => validateMotorSpec(hm)).not.toThrow();

    // Tightly spaced interior duplicates (< 0.1 ms gap) still remain strictly ordered before next sample.
    const tightEng = [
      'Tight 38 200 V 100 100 100 0.1 0.2',
      '0.0 0.0',
      '0.08000 100.0',
      '0.08000 150.0',
      '0.08005 120.0',
      '1.0 0.0',
    ].join('\n');
    const tm = parseRaspEng(tightEng);
    for (let i = 1; i < tm.thrustCurve.length; i++) {
      expect(tm.thrustCurve[i].time).toBeGreaterThan(tm.thrustCurve[i - 1].time);
    }

    // Genuinely decreasing (out-of-order) timestamps MUST still fail closed!
    const decreasingRse = db('reloadable', [
      '<eng-data t="0." f="0." m="95." cg="200."/>',
      '<eng-data t="0.5" f="150." m="60." cg="210."/>',
      '<eng-data t="0.4" f="140." m="55." cg="215."/>',
      '<eng-data t="2." f="0." m="0." cg="240."/>',
    ].join(''));
    expect(() => parseRseXml(decreasingRse)).toThrow(InvalidRseFileError);
  });

  it('skips a bare leading "Time Thrust" column header line in RASP .eng files', () => {
    const withBareHeader = [
      'Time Thrust',
      'M1590 75 893 P 3.59 6.076 CTI',
      '0.0 0.0',
      '0.5 1800.0',
      '4.5 0.0',
    ].join('\n');
    const motor = parseRaspEng(withBareHeader);
    expect(motor.designation).toBe('M1590');
    expect(motor.propellantMass).toBeCloseTo(3.59, 4);
    expect(motor.totalMass).toBeCloseTo(6.076, 4);
  });

  it('parses concatenated multi-motor RASP .eng files cleanly via parseRaspEngAll and fails closed on invalid secondary blocks', () => {
    const multi = [
      '; Booster motor',
      'M1800 98 600 P 4.5 7.5 SRAD',
      '0 0.01',
      '0.5 2200',
      '3.2 0',
      ';',
      '; Sustainer motor',
      'N3093 85.7 1457.6 P 18.55 35 SRAD',
      '0 0.01',
      '1.0 3400',
      '6.0 0',
    ].join('\n');
    const all = parseRaspEngAll(multi);
    expect(all).toHaveLength(2);
    expect(all[0].designation).toBe('M1800');
    expect(all[1].designation).toBe('N3093');
    expect(all[1].burnTime).toBeCloseTo(6.0, 6);
    expect(parseRaspEng(multi).designation).toBe('M1800');

    // Malformed second block still fails closed
    const badSecond = multi.replace('6.0 0', '6.0 120');
    expect(() => parseRaspEngAll(badSecond)).toThrow(InvalidRaspEngError);
  });
});

