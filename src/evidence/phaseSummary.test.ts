import { expect, it } from 'vitest';
import { freezePrediction } from './flightLink';
import { summarizeFlightPhases } from './phaseSummary';

const samples = Array.from({ length: 41 }, (_, timeS) =>
  ({ timeS, altitudeM: Math.min(timeS, 40 - timeS) * 10 }));
const prediction = freezePrediction({
  runToken: 1, runKey: 'test', runLabel: 'test', validity: 'PASS', runFinishedAt: null,
  events: [], dragCalibration: null,
  telemetry: samples.map(p => ({ time: p.timeS, altitude: p.altitudeM * 1.1 })),
});

it('reports predicted minus recorded and marks gaps without inventing samples', () => {
  const summary = summarizeFlightPhases(prediction, samples.filter(p => p.timeS < 5 || p.timeS > 13));
  expect(summary.apogee.errPct).toBeCloseTo(10);
  expect(summary.gaps).toContainEqual({ kind: 'dropout', startS: 4, endS: 14, durationS: 10 });
  expect(summary.phases[0].status).toBe('partial');
  expect(summary.phases[0].residual.meanM).toBeGreaterThan(0);
});

it('does not score a truncated ascent or a missing descent', () => {
  const summary = summarizeFlightPhases(prediction, samples.slice(0, 12));
  expect(summary.apogee.errPct).toBeNull();
  expect(summary.timeToApogee.errS).toBeNull();
  expect(summary.phases[1]).toMatchObject({ status: 'missing', residual: { n: 0, meanM: null } });
});
