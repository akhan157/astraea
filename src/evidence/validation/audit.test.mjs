import { describe, expect, it } from 'vitest';
import { audit, seal } from './audit.mjs';

const flight = {
  flightId: 'A', source: 'fixture', vehicle: 'demo', engine: 'test', flightType: 'example',
  engineSha256: 'a'.repeat(64), inputSha256: 'b'.repeat(64), eligible: true, reason: 'complete inputs', heldOut: true,
  predictions: { apogeeM: { value: 100, interval: [90, 110] }, timeToApogeeS: { value: 10 } },
};
const plan = {
  kind: 'synthetic', sealedAt: '2026-01-01T00:00:00Z', eligibilityRule: 'complete inputs',
  scorer: 'phase-errors-v1', nominal: 0.9, flights: [flight, { ...flight, flightId: 'B', eligible: false, reason: 'missing input' }],
};
const first = {
  flightId: 'A', sensor: 'simulated', logSha256: 'c'.repeat(64), openedAt: '2026-01-02T00:00:00Z',
  values: { apogeeM: 120, timeToApogeeS: { missing: 'gap' } },
};
const correction = { flightId: 'A', metric: 'apogeeM', reason: 'unit correction', reviewer: 'fixture', at: '2026-01-03T00:00:00Z', value: [98, 102] };

describe('validation audit', () => {
  it('retains misses and exclusions separately from corrected results', () => {
    const result = audit(plan, seal(plan), [first], [correction]);
    expect(result.excluded.map(f => f.flightId)).toEqual(['B']);
    expect(result.original.intervals[0]).toMatchObject({ n: 1, coverage: 0, meanWidth: 20, bias: [-20, -20] });
    expect(result.corrected.intervals[0]).toMatchObject({ n: 1, coverage: 1, bias: [-2, 2] });
    expect(result.original.phases[1]).toMatchObject({ missing: 1, scored: 0, missingReasons: { gap: 1 } });
    expect(result.originalDigest).toBe(audit(plan, seal(plan), [first]).originalDigest);
  });
  it('does not count ambiguous readings or development flights as hits', () => {
    const result = audit(plan, seal(plan), [first], [{ ...correction, value: [109, 111] }]);
    expect(result.corrected.intervals[0]).toMatchObject({ indeterminate: 1, n: 0, coverage: null });
    const training = { ...plan, flights: [{ ...flight, heldOut: false }] };
    expect(audit(training, seal(training), [first]).original.intervals[0].n).toBe(0);
  });
  it('rejects changed inputs, incomplete observations, duplicate IDs and premature disclosure', () => {
    const prospective = { ...plan, kind: 'prospective' };
    expect(() => audit(prospective, seal(plan), [first])).toThrow(/seal mismatch/);
    expect(() => seal({ ...plan, sealedAt: '2026-02-30T00:00:00Z' })).toThrow(/seal time/);
    expect(() => seal({ ...plan, flights: [flight, flight] })).toThrow(/duplicate/);
    expect(() => audit(plan, seal(plan), [{ ...first, values: {} }])).toThrow(/missing reason/);
    expect(() => audit(prospective, seal(prospective), [{ ...first, openedAt: plan.sealedAt }])).toThrow(/before seal/);
    expect(() => audit(plan, seal(plan), [first], [{ ...correction, reviewer: '' }])).toThrow(/attribution/);
  });
});
