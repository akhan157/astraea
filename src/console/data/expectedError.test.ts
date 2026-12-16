import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expectedErrorLine } from './expectedError';
import { cohortError, cohortErrorOption } from './cohortError.generated';
import { DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import type { FlightRun } from './contract';

function flight(mach = 0.5): FlightRun {
  return {
    summary: { validity: 'PASS', enveloped: true, maxMach: { value: mach }, apogee: { value: 2000 } },
    physicsOptions: { flightDragSource: 'calibrated', launchSiteTemperatureC: 20 },
    manifest: { axialDrag: 'calibrated build-up axial drag (alpha = 0)' },
  } as unknown as FlightRun;
}
const airframes = { subsonic: cohortError.subsonic.airframes, transonic: cohortError.transonic.airframes, supersonic: cohortError.supersonic.airframes } as const;
function line(regime: 'subsonic' | 'transonic' | 'supersonic') {
  const value = cohortError[regime][cohortErrorOption];
  return `Average apogee error ±${(cohortErrorOption === 'maximum' ? Math.ceil(value * 10) / 10 : value).toFixed(1)} % (dev. data, ${airframes[regime]} rockets in this speed range; not a limit)`;
}
describe('recorded flight error line', () => {
  it.each([[0.7999, 'subsonic'], [0.8, 'transonic'], [1.4999, 'transonic'], [1.5, 'supersonic']] as const)('classifies Mach %s', (mach, regime) => expect(expectedErrorLine(flight(mach))).toBe(line(regime)));
  it('enforces the canonical Mach 2.50 ceiling and apogee ceiling, excluding values above each', () => {
    const r = flight(DEV_EMPIRICAL_MACH_MAX); r.summary.apogee.value = cohortError.maxApogee;
    expect(expectedErrorLine(r)).toBe(line('supersonic'));
    r.summary.maxMach.value = DEV_EMPIRICAL_MACH_MAX + 1e-6;
    expect(expectedErrorLine(r)).toBe('No error band: outside the tested range.');
    r.summary.maxMach.value = 3.11;
    expect(expectedErrorLine(r)).toBe('No error band: outside the tested range.');
    r.summary.maxMach.value = DEV_EMPIRICAL_MACH_MAX; r.summary.apogee.value = cohortError.maxApogee + 1e-8;
    expect(expectedErrorLine(r)).toBe('No error band: outside the tested range.');
  });
  it('withholds for invalid, non-enveloped, staged, airbrakes, and cluster runs', () => {
    const inv = flight(); inv.summary.validity = 'FAIL';
    expect(expectedErrorLine(inv)).toMatch(/did not pass validity/);
    const unk = flight(); unk.summary.validity = 'UNKNOWN';
    expect(expectedErrorLine(unk)).toMatch(/did not pass validity/);
    const unenv = flight(); unenv.summary.enveloped = false;
    expect(expectedErrorLine(unenv)).toMatch(/left the modeled envelope/);
    const staged = flight(); staged.manifest.staging = '2 serial stages';
    expect(expectedErrorLine(staged)).toMatch(/staged flights/);
    const airbrakes = flight(); airbrakes.manifest.airbrakes = 'air brakes active';
    expect(expectedErrorLine(airbrakes)).toMatch(/active air brakes/);
    const cluster = flight(); cluster.manifest.motorCluster = '3× Estes C6';
    expect(expectedErrorLine(cluster)).toMatch(/motor clusters/);
  });
  it('withholds legacy and refused drag', () => {
    const r = flight(); r.physicsOptions = undefined; r.manifest.axialDrag = 'legacy 25-station Mach drag tables';
    expect(expectedErrorLine(r)).toBe('No error band for legacy drag.');
    r.physicsOptions = { flightDragSource: 'calibrated' }; r.manifest.axialDrag += '; legacy drag used (refused: fins)';
    expect(expectedErrorLine(r)).toBe('No error band for legacy drag.');
  });
  it('withholds for unknown drag provenance', () => { const r = flight(); r.manifest.axialDrag = 'unknown'; expect(expectedErrorLine(r)).toBe('No error band for this flight.'); });
  it('uses the benchmarked standard-day band when site temperature is omitted and enforces ceilings/exclusions', () => {
    const std = (mach = 0.5) => {
      const r = flight(mach);
      delete r.physicsOptions!.launchSiteTemperatureC;
      return r;
    };
    const value = cohortError.standardDay.subsonic[cohortErrorOption];
    const displayed = cohortErrorOption === 'maximum' ? Math.ceil(value * 10) / 10 : value;
    expect(expectedErrorLine(std(0.5))).toBe(
      `Average apogee error ±${displayed.toFixed(1)} % (dev. data, standard-day, ${cohortError.standardDay.subsonic.airframes} rockets in this speed range; not a limit)`,
    );
    // Standard-day Mach and apogee ceilings still hold.
    const atCap = std(DEV_EMPIRICAL_MACH_MAX);
    atCap.summary.apogee.value = cohortError.standardDay.maxApogee;
    expect(expectedErrorLine(atCap)).toMatch(/^Average apogee error .*standard-day/);
    atCap.summary.apogee.value = cohortError.standardDay.maxApogee + 1e-6;
    expect(expectedErrorLine(atCap)).toBe('No error band: outside the tested range.');
    expect(expectedErrorLine(std(DEV_EMPIRICAL_MACH_MAX + 1e-6))).toBe('No error band: outside the tested range.');
    // Standard-day exclusions still withhold.
    const staged = std(); staged.manifest.staging = '2 serial stages';
    expect(expectedErrorLine(staged)).toMatch(/staged flights/);
    const airbrakes = std(); airbrakes.manifest.airbrakes = 'air brakes active';
    expect(expectedErrorLine(airbrakes)).toMatch(/active air brakes/);
    const cluster = std(); cluster.manifest.motorCluster = '3× Estes C6';
    expect(expectedErrorLine(cluster)).toMatch(/motor clusters/);
    const cal = std(); cal.dragCalibration = {} as NonNullable<FlightRun['dragCalibration']>;
    expect(expectedErrorLine(cal)).toBe('No error band: drag calibration applied.');
    // Malformed non-finite temperature is refused rather than treated as omitted.
    const nanTemp = flight(0.5); nanTemp.physicsOptions!.launchSiteTemperatureC = Number.NaN;
    expect(expectedErrorLine(nanTemp)).toBe('No error band: invalid site temperature.');
    const infTemp = flight(0.5); infTemp.physicsOptions!.launchSiteTemperatureC = Number.POSITIVE_INFINITY;
    expect(expectedErrorLine(infTemp)).toBe('No error band: invalid site temperature.');
  });
  it('withholds for an applied calibration even with explicit built-up drag', () => { const r = flight(); r.dragCalibration = {} as NonNullable<FlightRun['dragCalibration']>; expect(expectedErrorLine(r)).toBe('No error band: drag calibration applied.'); });
  it('retains the band without a nozzle exit', () => expect(expectedErrorLine(flight())).toBe(line('subsonic')));
});

describe('calibrated apogee interval (collegiate 1.0 Track 2 / Wave 1 unified 2.1)', () => {
  it('maps the conformal residual quantiles and reports airframe-weighted vs individual-flight LOO coverage', async () => {
    const { calibratedApogeeInterval } = await import('./expectedError');
    const { predictionInterval } = await import('./predictionInterval.generated');
    const i = calibratedApogeeInterval(flight(0.5))!;
    expect(i.loM).toBeCloseTo(2000 / (1 + predictionInterval.q95Pct / 100), 9);
    expect(i.hiM).toBeCloseTo(2000 / (1 + predictionInterval.q05Pct / 100), 9);
    expect(i.loM).toBeLessThan(2000);
    expect(i.hiM).toBeGreaterThan(2000);
    const af = (predictionInterval.looCoverageAirframeWeighted * 100).toFixed(1);
    const fl = (predictionInterval.looCoverageFlights * 100).toFixed(1);
    expect(i.text).toContain(`${af} % airframe-weighted, ${fl} % individual-flight`);
    expect(i.text).not.toContain('89 % of rockets');
    expect(i.text).toMatch(/90 % interval .* development data/);
    // Standard-day (blank site temperature) uses its own measured 61-flight interval.
    const stdRun = flight(0.5);
    delete stdRun.physicsOptions!.launchSiteTemperatureC;
    const stdI = calibratedApogeeInterval(stdRun)!;
    expect(stdI.loM).toBeCloseTo(2000 / (1 + predictionInterval.standardDay.q95Pct / 100), 9);
    expect(stdI.hiM).toBeCloseTo(2000 / (1 + predictionInterval.standardDay.q05Pct / 100), 9);
    expect(stdI.text).toContain('standard-day; development data');
    // The interval is withheld wherever the error band is (invalid, non-enveloped, staged, Mach > 2.50, legacy).
    expect(calibratedApogeeInterval({ ...flight(0.5), physicsOptions: {} } as unknown as FlightRun)).toBeNull();
    expect(calibratedApogeeInterval(flight(2.6))).toBeNull();
    const staged = flight(0.5); staged.manifest.staging = '2 serial stages';
    expect(calibratedApogeeInterval(staged)).toBeNull();
    // Declared method meets the 1.0 coverage target airframe-weighted (development data) for both bands.
    expect(predictionInterval.looCoverageAirframeWeighted).toBeGreaterThanOrEqual(0.8);
    expect(predictionInterval.standardDay.looCoverageAirframeWeighted).toBeGreaterThanOrEqual(0.8);
    // Generated artifacts are pinned to the same shipped WASM binary.
    expect(cohortError.engineSha256).toBe(predictionInterval.engineSha256);
    let wasmBytes: Uint8Array | null = null;
    try { wasmBytes = readFileSync('src/engine/astraea_engine.wasm'); } catch { wasmBytes = null; }
    if (wasmBytes !== null) {
      const wasmSha = createHash('sha256').update(wasmBytes).digest('hex');
      expect(cohortError.engineSha256).toBe(wasmSha);
    }
  });
});
