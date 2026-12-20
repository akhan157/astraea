import { describe, expect, it } from 'vitest';
import {
  MAX_ALTIMETRY_CSV_BYTES,
  MAX_ALTIMETRY_CSV_ROWS,
  parseAltimeterCsv,
  parseAltimeterCsvDetailed,
  parseTrajectoryCsv,
} from './altimetry';
import { buildLogProvenance, LOG_ALTITUDE_UNIT_ASSUMPTION, LOG_TIME_UNIT_ASSUMPTION } from './logProvenance';

describe('altimeter log units', () => {
  it('assumes seconds and meters for unlabeled columns', () => {
    const r = parseAltimeterCsvDetailed('time,altitude\n0,0\n1,100\n');
    expect(r.timeUnit).toEqual({ unit: 's', basis: 'assumed' });
    expect(r.altitudeUnit).toEqual({ unit: 'm', basis: 'assumed' });
    expect(r.samples[1]).toEqual({ timeS: 1, altitudeM: 100 });
  });

  it('converts a feet header to meters and says the unit came from the header', () => {
    const r = parseAltimeterCsvDetailed('time_ms,"altitude (ft)"\n0,0\n500,1000\n');
    expect(r.timeUnit).toEqual({ unit: 'ms', basis: 'header' });
    expect(r.altitudeUnit).toEqual({ unit: 'ft', basis: 'header' });
    expect(r.samples[1].timeS).toBeCloseTo(0.5, 12);
    expect(r.samples[1].altitudeM).toBeCloseTo(304.8, 9);
  });

  it('records explicit second and meter headers as header-sourced', () => {
    const r = parseAltimeterCsvDetailed('time_s,altitude_m\n0,0\n1,5\n');
    expect(r.timeUnit.basis).toBe('header');
    expect(r.altitudeUnit.basis).toBe('header');
  });

  it('lets the user override both units, including over the header', () => {
    const r = parseAltimeterCsvDetailed('time,altitude_m\n0,0\n2000,1000\n', { time: 'ms', altitude: 'ft' });
    expect(r.timeUnit).toEqual({ unit: 'ms', basis: 'override' });
    expect(r.altitudeUnit).toEqual({ unit: 'ft', basis: 'override' });
    expect(r.samples[1].timeS).toBeCloseTo(2, 12);
    expect(r.samples[1].altitudeM).toBeCloseTo(304.8, 9);
  });

  it('applies overrides to headerless numeric data', () => {
    expect(parseAltimeterCsv('0,0\n1,10\n', { altitude: 'ft' })[1].altitudeM).toBeCloseTo(3.048, 12);
  });

  it('states the resolved units in provenance, and the old assumption by default', async () => {
    const units = parseAltimeterCsvDetailed('time_ms,altitude_ft\n0,0\n1,1\n');
    const p = await buildLogProvenance({ rawText: 'x', fileName: null, rowCount: 2, units });
    expect(p.timeUnitAssumption).toBe('milliseconds (from header)');
    expect(p.altitudeUnitAssumption).toBe('feet (from header)');
    const d = await buildLogProvenance({ rawText: 'x', fileName: null, rowCount: 2 });
    expect(d.timeUnitAssumption).toBe(LOG_TIME_UNIT_ASSUMPTION);
    expect(d.altitudeUnitAssumption).toBe(LOG_ALTITUDE_UNIT_ASSUMPTION);
  });

  it('refuses oversized CSV payloads and excessive row counts', () => {
    const tooBig = 'a'.repeat(MAX_ALTIMETRY_CSV_BYTES + 1);
    expect(() => parseAltimeterCsv(tooBig)).toThrow(/size limit/);
    const tooManyRows = 'time,altitude\n' + '0,0\n'.repeat(MAX_ALTIMETRY_CSV_ROWS);
    expect(() => parseAltimeterCsv(tooManyRows)).toThrow(/row limit/);
  });

  it('recognizes EuRoC bracket-unit headers, Blue Raven feet headers, Altus Metrum # headers, TSV timestamps, and UTF-8 BOM', () => {
    const euroc = parseAltimeterCsvDetailed('\uFEFFts,altitude[m],velocity[m/s]\n0,0,0\n10,1200,5\n');
    expect(euroc.altitudeUnit).toEqual({ unit: 'm', basis: 'header' });
    expect(euroc.samples[1]).toEqual({ timeS: 10, altitudeM: 1200 });

    const blueRaven = parseAltimeterCsvDetailed('Flight_Time_(s),Baro_Altitude_AGL_(feet)\n0,0\n10,1000\n');
    expect(blueRaven.timeUnit).toEqual({ unit: 's', basis: 'header' });
    expect(blueRaven.altitudeUnit).toEqual({ unit: 'ft', basis: 'header' });
    expect(blueRaven.samples[1].altitudeM).toBeCloseTo(304.8, 6);

    // Altus Metrum `#` header must prefer AGL `height` over MSL `altitude`
    const altus = parseAltimeterCsvDetailed('#time,altitude,height\n0.0,300.0,0.0\n5.0,800.0,500.0\n');
    expect(altus.samples).toHaveLength(2);
    expect(altus.samples[0]).toEqual({ timeS: 0, altitudeM: 0 });
    expect(altus.samples[1]).toEqual({ timeS: 5, altitudeM: 500 });

    // Blue Raven ASL-only column must NOT be silently accepted as AGL; when ASL+AGL both exist, AGL wins
    expect(() => parseAltimeterCsvDetailed('Flight_Time_(s),Baro_Altitude_ASL_(feet)\n0,5000\n10,6000\n')).toThrow(/unrecognized header/);
    const brBoth = parseAltimeterCsvDetailed('Flight_Time_(s),Baro_Altitude_ASL_(feet),Baro_Altitude_AGL_(feet)\n0,5000,0\n10,6000,1000\n');
    expect(brBoth.samples[1].altitudeM).toBeCloseTo(304.8, 6);

    // Comment lines after data begins must NOT overwrite the header or discard preceding samples
    const midComment = parseAltimeterCsvDetailed('time,altitude[m]\n0,0\n1,100\n# time,altitude[ft]\n2,100\n');
    expect(midComment.samples).toHaveLength(3);
    expect(midComment.samples[2]).toEqual({ timeS: 2, altitudeM: 100 });

    // Velocity selection prefers explicit vertical_velocity (both m/s and ft/s) and ignores ambiguous `speed`
    const velTraj = parseTrajectoryCsv('time,altitude,speed,vertical_velocity\n0,0,5,-3\n1,10,8,-2\n');
    expect(velTraj.hasVelocity).toBe(true);
    expect(velTraj.samples[0].velocityMs).toBe(-3);
    const velFpsTraj = parseTrajectoryCsv('time,height,velocity,vertical_velocity[ft/s]\n0,0,50,10\n1,10,40,20\n');
    expect(velFpsTraj.hasVelocity).toBe(true);
    expect(velFpsTraj.samples[0].velocityMs).toBeCloseTo(3.048, 6);
    const speedOnly = parseTrajectoryCsv('time,altitude,speed\n0,0,5\n1,10,8\n');
    expect(speedOnly.hasVelocity).toBe(false);

    // Multi-byte UTF-8 > 16 MiB is rejected by exact UTF-8 byte cap
    expect(() => parseAltimeterCsv('界'.repeat(6 * 1024 * 1024))).toThrow(/size limit/);

    const tsv = parseAltimeterCsvDetailed('timestampMs\tpressurePa\taltitude\n0\t101325\t0\n1500\t95000\t520\n');
    expect(tsv.timeUnit).toEqual({ unit: 'ms', basis: 'header' });
    expect(tsv.samples[1]).toEqual({ timeS: 1.5, altitudeM: 520 });
  });

  it('extracts padBaroAltAslM when ASL/MSL columns accompany AGL columns, and leaves it undefined otherwise', () => {
    const brBoth = parseTrajectoryCsv('Flight_Time_(s),Baro_Altitude_ASL_(feet),Baro_Altitude_AGL_(feet)\n0,1286,0\n10,2286,1000\n');
    expect(brBoth.padBaroAltAslM).toBeCloseTo(1286 * 0.3048, 4);

    const altus = parseTrajectoryCsv('#time,altitude,height\n0.0,392.0,0.0\n5.0,892.0,500.0\n');
    expect(altus.padBaroAltAslM).toBeCloseTo(392.0, 6);

    const aglOnly = parseTrajectoryCsv('time_s,altitude_m\n0,0\n1,100\n');
    expect(aglOnly.padBaroAltAslM).toBeUndefined();

    // Out-of-order CSV timestamps must derive padBaroAltAslM from the earliest chronological near-pad sample
    const unsorted = parseTrajectoryCsv('time,altitude_asl_m,height_m\n5.0,1800,800\n0.0,1000,0\n2.0,1300,300\n');
    expect(unsorted.padBaroAltAslM).toBeCloseTo(1000, 6);

    // Missing pad ASL on earliest sample must NOT grab an airborne sample as pad elevation
    const missingPadAsl = parseTrajectoryCsv('time,altitude_asl_m,height_m\n0.0,,0\n5.0,1800,800\n');
    expect(missingPadAsl.padBaroAltAslM).toBeUndefined();

    // Companion zero-based `altitude` matching `height` must NOT fabricate 0 m ASL
    const zeroBasedCompanion = parseTrajectoryCsv('time,altitude,height\n0.0,0.0,0.0\n5.0,500.0,500.0\n');
    expect(zeroBasedCompanion.padBaroAltAslM).toBeUndefined();
  });
});
