// Entirely invented values and placeholder digests. No flight data.
import { audit, seal } from '../../src/evidence/validation/audit.mjs';

const readings = [90, 120, [85, 95], { missing: 'fixture gap' }, 100, 100, 100];
const flights = readings.map((_, i) => ({
  flightId: 'fixture-' + i, eligible: true, reason: 'fixture',
  engine: 'example', engineSha256: (i < 4 ? 'a' : 'b').repeat(64),
  inputSha256: String(i).repeat(64), vehicle: i < 4 ? 'A' : 'B',
  source: 'fixture', flightType: i < 4 ? 'example' : '(unspecified)',
  heldOut: [true, true, true, true, false, null, true][i],
  predictions: {
    apogeeM: i === 6 ? { value: 100 } : { value: 100, interval: [90, 110] },
    timeToApogeeS: { value: 10 },
    ...(i === 0 && { mainDescentMps: { value: 5, interval: [4, 6] } }),
  },
}));
const observations = flights.map(({ flightId }, i) => ({
  flightId, sensor: 'synthetic', logSha256: 'c'.repeat(64), openedAt: '2026-01-02T00:00Z',
  values: {
    apogeeM: readings[i], timeToApogeeS: i ? 11 : { missing: 'fixture gap' },
    ...(i === 0 && { mainDescentMps: [3, 5] }),
  },
}));
const plan = {
  kind: 'synthetic', scorer: 'phase-errors-v1', nominal: 0.9,
  sealedAt: '2026-01-01T00:00Z', eligibilityRule: 'Synthetic examples only',
  flights: [...flights, { ...flights[0], flightId: 'excluded', eligible: false, reason: 'excluded fixture' }],
};
const corrections = [{
  flightId: flights[1].flightId, metric: 'apogeeM', value: [99, 101],
  reason: 'fixture edit', reviewer: 'fixture reviewer', at: '2026-01-03T00:00Z',
}];
console.log(JSON.stringify(audit(plan, seal(plan), observations, corrections)));
