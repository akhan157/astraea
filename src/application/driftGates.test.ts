import { describe, expect, it } from 'vitest';
import { DRIFT_FIX_HINT, driftRadiusGate, effectiveDriftRadiusM, mcLandingRadiusGate } from './driftGates';
import type { Dispersion, FlightRun } from '../console/data/contract';
import type { MonteCarloRunOutcome } from '../sim/monteCarlo';

function makeRun(overrides: {
  driftM?: number;
  validity?: FlightRun['summary']['validity'];
  landingNominal?: boolean;
  terminationReason?: FlightRun['terminationReason'];
} = {}): FlightRun {
  const driftM = overrides.driftM ?? 150;
  return {
    rev: 1,
    at: Date.now(),
    inputKey: 'k',
    terminationReason: overrides.terminationReason ?? 'touchdown',
    summary: {
      validity: overrides.validity ?? 'PASS',
      enveloped: true,
      offNominalExcursion: false,
      apogee: { value: 300, unit: 'm', confidence: 'modeled' },
      apogeeTime: { value: 8, unit: 's', confidence: 'modeled' },
      maxSpeed: { value: 80, unit: 'm/s', confidence: 'modeled' },
      maxMach: { value: 0.24, unit: '1', confidence: 'modeled' },
      maxAccelG: { value: 8, unit: 'g', confidence: 'modeled' },
      railExitSpeed: { value: 18, unit: 'm/s', confidence: 'modeled' },
      burnoutAltitude: { value: 40, unit: 'm', confidence: 'modeled' },
      landingSpeed: { value: 5, unit: 'm/s', confidence: 'modeled' },
      descentRate: { value: 4.5, unit: 'm/s', confidence: 'modeled' },
      landingEnergy: { value: 2, unit: 'J', confidence: 'modeled' },
      drift: { value: driftM, unit: 'm', confidence: 'modeled' },
      flightTime: { value: 45, unit: 's', confidence: 'modeled' },
      weathercockAngleDeg: { value: 3, unit: 'deg', confidence: 'modeled' },
      landingNominal: overrides.landingNominal ?? true,
    },
    events: [],
    telemetry: [],
    series: { t: [], channels: {} as FlightRun['series']['channels'], attitude: [], position: [] },
    gates: [],
    manifest: {},
    durationMs: 12,
  };
}

function makeDispersion(runs: MonteCarloRunOutcome[]): Dispersion {
  const eligibleEndpoints = runs
    .filter((r) => r.outcome === 'supported-nominal-terminal' && r.endpoint)
    .map((r) => ({ runIndex: r.runIndex, point: r.endpoint! }));
  return {
    landings: eligibleEndpoints.map((e) => e.point),
    eligibleEndpoints,
    mean: { x: 0, y: 0 },
    sigma1: 10,
    sigma2: 10,
    thetaDeg: 0,
    r50: 0,
    r90: 0,
    r99: 0,
    ok: eligibleEndpoints.length,
    failed: runs.filter((r) => r.outcome === 'computational-failure').length,
    runs,
  };
}

const nominalOutcome = (runIndex: number, x: number, y = 0): MonteCarloRunOutcome => ({
  runIndex,
  outcome: 'supported-nominal-terminal',
  endpoint: { x, y },
  terminated: true,
  terminationReason: 'touchdown',
  touchdownNominal: true,
  validity: 'PASS',
  enveloped: true,
  offNominalExcursion: false,
  failureMessage: null,
  apogeeM: 300,
  landingSpeedMps: 5,
  landingDescentRateMps: 4.5,
});

const excludedOutcome = (runIndex: number, outcome: MonteCarloRunOutcome['outcome'], failureMessage: string | null = null): MonteCarloRunOutcome => ({
  runIndex,
  outcome,
  endpoint: null,
  terminated: outcome === 'non-nominal-impact',
  terminationReason: outcome === 'non-nominal-impact' ? 'touchdown' : null,
  touchdownNominal: false,
  validity: 'FAIL',
  enveloped: false,
  offNominalExcursion: false,
  failureMessage,
});

describe('effectiveDriftRadiusM', () => {
  it('picks the stricter positive radius between field radius and ruleset driftMaxM', () => {
    expect(effectiveDriftRadiusM(200, 762)).toBe(200);
    expect(effectiveDriftRadiusM(1000, 762)).toBe(762);
    expect(effectiveDriftRadiusM(300, undefined)).toBe(300);
    expect(effectiveDriftRadiusM(undefined, 762)).toBe(762);
    expect(effectiveDriftRadiusM(undefined, undefined)).toBeUndefined();
    expect(effectiveDriftRadiusM(0, -10)).toBeUndefined();
  });
});

describe('driftRadiusGate', () => {
  it('passes when nominal drift is within the declared field radius and formats metric/imperial', () => {
    const metric = driftRadiusGate(makeRun({ driftM: 180 }), 200, 'metric');
    expect(metric.status).toBe('pass');
    expect(metric.threshold).toBe('≤ 200 m');
    expect(metric.advice).toBeUndefined();

    const imperial = driftRadiusGate(makeRun({ driftM: 180 }), 200, 'imperial');
    expect(imperial.status).toBe('pass');
    expect(imperial.threshold).toBe('≤ 656 ft');
    expect(imperial.reason).toContain('ft');
  });

  it('fails when nominal drift exceeds field radius and provides actionable recovery advice', () => {
    const gate = driftRadiusGate(makeRun({ driftM: 1390 }), 200, 'metric');
    expect(gate.status).toBe('fail');
    expect(gate.fixStage).toBe('recovery');
    expect(gate.advice).toBe(DRIFT_FIX_HINT);
    expect(gate.reason).toContain('1,390 m');
    expect(gate.reason).toContain('200 m');
  });

  it('qualifies passes by run validity while never softening a drift failure', () => {
    expect(driftRadiusGate(makeRun({ driftM: 100, validity: 'UNKNOWN' }), 200, 'metric').status).toBe('unknown');
    expect(driftRadiusGate(makeRun({ driftM: 500, validity: 'UNKNOWN' }), 200, 'metric').status).toBe('fail');
    expect(driftRadiusGate(makeRun({ driftM: 100, validity: 'FAIL' }), 200, 'metric').status).toBe('invalid');
    expect(driftRadiusGate(makeRun({ driftM: 100, terminationReason: 'timeout', landingNominal: false }), 200, 'metric').status).toBe('unknown');
  });
});

describe('mcLandingRadiusGate', () => {
  it('passes when all requested Monte Carlo landings stay inside the radius', () => {
    const disp = makeDispersion([10, 50, 90, 120, 150].map((x, i) => nominalOutcome(i, x)));
    const gate = mcLandingRadiusGate(disp, 200, 'metric');
    expect(gate.status).toBe('pass');
    expect(gate.threshold).toBe('90% ≤ 200 m');
    expect(gate.display).toContain('100% in');
  });

  it('fails when P90 landing distance exceeds the radius', () => {
    const disp = makeDispersion([100, 150, 220, 260, 310].map((x, i) => nominalOutcome(i, x)));
    const gate = mcLandingRadiusGate(disp, 200, 'metric');
    expect(gate.status).toBe('fail');
    expect(gate.fixStage).toBe('recovery');
    expect(gate.advice).toBe(DRIFT_FIX_HINT);
  });

  it('returns caution when P90 is inside but tail landings breach the radius', () => {
    const distances = [40, 50, 60, 70, 80, 90, 100, 110, 120, 250];
    const disp = makeDispersion(distances.map((x, i) => nominalOutcome(i, x)));
    const gate = mcLandingRadiusGate(disp, 200, 'metric');
    expect(gate.status).toBe('caution');
    expect(gate.advice).toBe(DRIFT_FIX_HINT);
  });

  it('fails closed as unknown when excluded runs exist or no supported samples exist', () => {
    const incomplete = makeDispersion([
      nominalOutcome(0, 50),
      nominalOutcome(1, 80),
      excludedOutcome(2, 'non-nominal-impact'),
    ]);
    expect(mcLandingRadiusGate(incomplete, 200, 'metric').status).toBe('unknown');

    const empty = makeDispersion([excludedOutcome(0, 'computational-failure', 'boom')]);
    const emptyGate = mcLandingRadiusGate(empty, 200, 'metric');
    expect(emptyGate.status).toBe('unknown');
    expect(emptyGate.display).toBe('No samples');
  });
});
