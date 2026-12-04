import { describe, expect, it } from 'vitest';
import type { FlightRun } from './contract';
import { flightEvidence } from './evidenceLine';

const run = (manifest: Record<string, string>, maxMach: number) =>
  ({ manifest, summary: { maxMach: { value: maxMach } } }) as unknown as FlightRun;

describe('flight evidence line (coverage-10pct criterion 4)', () => {
  it('names only the checks for features the run used', () => {
    const e = flightEvidence(run({ axialDrag: 'calibrated build-up' }, 0.4));
    expect(e.checked).toHaveLength(1);
    expect(e.checked[0]).toMatch(/OpenRocket/);
    expect(e.gaps).toEqual([]);
    expect(e.notChecked[0]).toMatch(/descent rates/);
  });
  it('adds staging, air brakes, tank motor and the regime', () => {
    const e = flightEvidence(run({ axialDrag: 'stage 1: calibrated | stage 2: calibrated', staging: '2 serial stages', airbrakes: 'x', motorMass: 'y' }, 2.1));
    expect(e.checked.join(' ')).toMatch(/Staging.*Air brakes|Air brakes.*Staging/);
    expect(e.checked.join(' ')).toMatch(/Tank motor/);
    expect(e.checked.join(' ')).toMatch(/Supersonic/);
  });
  it('flags the transonic axial-force gap and legacy drag', () => {
    const e = flightEvidence(run({ axialDrag: 'legacy tables' }, 1.0));
    expect(e.gaps.join(' ')).toMatch(/Legacy/);
    expect(e.gaps.join(' ')).toMatch(/Transonic/);
  });
});
