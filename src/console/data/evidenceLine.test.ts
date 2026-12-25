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
    expect(e.checked.join(' ')).toMatch(/simulated closed-loop apogee tracking.*not flight-tested/i);
    expect(e.checked.join(' ')).toMatch(/Tank motor/);
    expect(e.checked.join(' ')).toMatch(/Supersonic/);
    expect(e.gaps.join(' ')).toContain('17.5 % below OpenRocket');
    const revised = 'calibrated; Niskanen square-fin pressure above Mach 0.9';
    const newer = flightEvidence(run({ axialDrag: `stage 1: ${revised} | stage 2: ${revised}`, staging: '2 serial stages' }, 2.1));
    expect(newer.checked.join(' ')).toContain('within 5.9 % of OpenRocket');
    expect(newer.gaps.join(' ')).not.toContain('17.5 %');
  });
  it('flags the transonic CP gap, ARCAS CA pass, and legacy drag', () => {
    const e = flightEvidence(run({ axialDrag: 'legacy tables' }, 1.0));
    expect(e.checked.join(' ')).toMatch(/ARCAS wind-tunnel axial-force gates pass/);
    expect(e.gaps.join(' ')).toMatch(/Legacy/);
    expect(e.gaps.join(' ')).toMatch(/Transonic.*CP excursion/);
  });
});
