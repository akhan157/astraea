import { describe, expect, it } from 'vitest';
import type { FlightRun, Result } from '../../console/data/contract';
import type { PreviousFlightSummary } from '../../console/store';
import { changesByHeadline, changeText, editsText } from './runChange';

const r = (value: number, unit: string) => ({ value, unit, confidence: 'modeled' }) as unknown as Result;

describe('what a run changed', () => {
  it('says which way and by how much, in the units on screen', () => {
    expect(changeText(r(559, 'm'), r(547, 'm'), 'metric')).toBe('up 12 m');
    expect(changeText(r(547, 'm'), r(559, 'm'), 'metric')).toBe('down 12 m');
    expect(changeText(r(559, 'm'), r(547, 'm'), 'imperial')).toBe('up 39 ft');
  });

  it('never claims a change smaller than the digits shown, or one it cannot work out', () => {
    expect(changeText(r(547, 'm'), r(547, 'm'), 'metric')).toBe('no change');
    expect(changeText(r(547.1, 'm'), r(547, 'm'), 'metric')).toBe('about the same');
    expect(changeText(r(547.51, 'm'), r(547.49, 'm'), 'metric')).toBe('about the same');
    expect(changeText(r(NaN, 'm'), r(547, 'm'), 'metric')).toBeNull();
    expect(changeText(r(5, 'm'), undefined, 'metric')).toBeNull();
  });

  it('leaves the landing out unless both runs landed normally', () => {
    const run = (landingNominal: boolean) => ({ rev: 1, terminationReason: 'touchdown', summary: { validity: 'PASS', landingNominal, apogee: r(500, 'm'), maxMach: r(0.3, 'M'), railExitSpeed: r(20, 'm/s'), landingSpeed: r(6, 'm/s'), descentRate: r(5, 'm/s') } });
    const by = (a: boolean, b: boolean) => changesByHeadline(run(a) as unknown as FlightRun, run(b) as unknown as PreviousFlightSummary, 'metric').descent;
    expect(by(true, true)).toBe('no change');
    expect(by(true, false)).toBeNull();
    expect(by(false, true)).toBeNull();
  });

  it('names the edits without listing them all', () => {
    expect(editsText([])).toBeNull();
    expect(editsText(['Fins span'])).toBe('You changed Fins span.');
    expect(editsText(['A', 'B'])).toBe('You changed A and B.');
    expect(editsText(['A', 'B', 'C', 'D'])).toBe('You changed A, B and 2 more.');
  });
});
