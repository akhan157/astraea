import { describe, expect, it } from 'vitest';
import type { MonteCarloRunOutcome } from '../sim/monteCarlo';
import {
  apogeeBand,
  evaluateWaiverContainment,
  landingSpeedBand,
  padContainment,
  percentileSorted,
} from './dispersionStats';

function supportedRun(runIndex: number, x: number, y = 0, apogeeM = 1000, landingSpeedMps = 6): MonteCarloRunOutcome {
  return {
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
    apogeeM,
    landingSpeedMps,
  };
}

function excludedRun(
  runIndex: number,
  outcome: Exclude<MonteCarloRunOutcome['outcome'], 'supported-nominal-terminal'>,
): MonteCarloRunOutcome {
  return {
    runIndex,
    outcome,
    endpoint: outcome === 'computational-failure' ? null : { x: 10, y: 0 },
    terminated: outcome !== 'time-limit-endpoint' && outcome !== 'computational-failure',
    terminationReason: outcome === 'time-limit-endpoint' ? 'timeout' : outcome,
    touchdownNominal: outcome === 'unsupported-nominal-touchdown',
    validity: outcome === 'computational-failure' ? 'FAIL' : 'UNKNOWN',
    enveloped: outcome !== 'unsupported-nominal-touchdown',
    offNominalExcursion: false,
    failureMessage: outcome === 'computational-failure' ? 'engine error' : null,
  };
}

describe('dispersionStats', () => {
  it('computes percentileSorted, bands, and padContainment over supported nominal runs', () => {
    expect(percentileSorted([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentileSorted([], 50)).toBeNaN();

    const runs: MonteCarloRunOutcome[] = [
      supportedRun(0, 30, 40, 900, 5),
      supportedRun(1, 60, 80, 1000, 6),
      excludedRun(2, 'non-nominal-impact'),
    ];
    expect(apogeeBand(runs)).toEqual({ p10: 900, p50: 900, p90: 1000, n: 2 });
    expect(landingSpeedBand(runs)).toEqual({ p10: 5, p50: 5, p90: 6, n: 2 });

    const c = padContainment([{ x: 30, y: 40 }, { x: 60, y: 80 }], 75)!;
    expect(c.p50).toBeCloseTo(50, 9);
    expect(c.max).toBeCloseTo(100, 9);
    expect(c.inside).toBe(1);
    expect(c.total).toBe(2);
    expect(c.fraction).toBe(0.5);
  });
});

describe('evaluateWaiverContainment', () => {
  it('returns inside ONLY when all requested runs are supported nominal terminal and within the waiver', () => {
    const runs = Array.from({ length: 20 }, (_, i) => supportedRun(i, 40 + i));
    const v = evaluateWaiverContainment({ runs, waiverRadiusM: 100 });
    expect(v.status).toBe('inside');
    expect(v.allInside).toBe(true);
    expect(v.requested).toBe(20);
    expect(v.supportedNominalTerminal).toBe(20);
    expect(v.inside).toBe(20);
    expect(v.outsideBoundary).toBe(0);
    expect(v.fractionOfRequested).toBe(1);
    expect(v.excluded.total).toBe(0);
    expect(v.excludedSummary).toBeNull();
    expect(v.summary).toBe('20 of 20 requested runs (100.0%) inside boundary.');
  });

  it('never returns inside when supportedNominalTerminal < requested, reporting X of N requested and excluded ballistic/timeout counts', () => {
    const runs: MonteCarloRunOutcome[] = [
      ...Array.from({ length: 47 }, (_, i) => supportedRun(i, 20)),
      excludedRun(47, 'non-nominal-impact'),
      excludedRun(48, 'non-nominal-impact'),
      excludedRun(49, 'time-limit-endpoint'),
    ];
    const v = evaluateWaiverContainment({ runs, waiverRadiusM: 120 });
    expect(v.status).toBe('incomplete');
    expect(v.allInside).toBe(false);
    expect(v.requested).toBe(50);
    expect(v.supportedNominalTerminal).toBe(47);
    expect(v.inside).toBe(47);
    expect(v.fractionOfRequested).toBeCloseTo(47 / 50, 12);
    expect(v.fractionOfSupported).toBe(1);
    expect(v.excluded).toEqual({
      total: 3,
      unsupportedNominalTouchdown: 0,
      nonNominalImpact: 2,
      timeLimitEndpoint: 1,
      computationalFailure: 0,
      unaccounted: 0,
    });
    expect(v.excludedSummary).toBe('3 excluded (2 ballistic/non-nominal impacts, 1 timeout)');
    expect(v.summary).toContain('47 of 50 requested runs (94.0%) inside boundary');
    expect(v.summary).toContain('2 ballistic/non-nominal impacts');
    expect(v.summary).toContain('1 timeout');
  });

  it('never returns inside when an ensemble is incomplete (unaccounted runs missing)', () => {
    const eligiblePoints = Array.from({ length: 10 }, () => ({ x: 10, y: 0 }));
    const v = evaluateWaiverContainment({
      eligiblePoints,
      counts: { requested: 50, supportedNominalTerminal: 10 },
      waiverRadiusM: 100,
    });
    expect(v.status).toBe('incomplete');
    expect(v.allInside).toBe(false);
    expect(v.excluded.total).toBe(40);
    expect(v.excluded.unaccounted).toBe(40);
    expect(v.summary).toContain('10 of 50 requested runs (20.0%) inside boundary');
    expect(v.summary).toContain('40 uncompleted runs');
  });

  it('never returns inside when any single run breaches the waiver, even if P99 is still inside', () => {
    // 200 runs: 199 inside (10 m), 1 outside (150 m). Nearest-rank P99 is index 197 (10 m <= 100 m),
    // but max = 150 m > 100 m and outsideBoundary = 1, so status must be partial (not inside).
    const runs: MonteCarloRunOutcome[] = [
      ...Array.from({ length: 199 }, (_, i) => supportedRun(i, 10)),
      supportedRun(199, 150),
    ];
    const v = evaluateWaiverContainment({ runs, waiverRadiusM: 100 });
    expect(v.containment!.p99).toBe(10);
    expect(v.status).toBe('partial');
    expect(v.allInside).toBe(false);
    expect(v.inside).toBe(199);
    expect(v.outsideBoundary).toBe(1);
    expect(v.summary).toContain('199 of 200 requested runs (99.5%) inside boundary');
    expect(v.summary).toContain('1 waiver breach');
  });

  it('returns outside when P90 exceeds the waiver even if runs were also excluded', () => {
    const runs: MonteCarloRunOutcome[] = [
      ...Array.from({ length: 18 }, (_, i) => supportedRun(i, 150)),
      excludedRun(18, 'unsupported-nominal-touchdown'),
      excludedRun(19, 'computational-failure'),
    ];
    const v = evaluateWaiverContainment({ runs, waiverRadiusM: 100 });
    expect(v.status).toBe('outside');
    expect(v.allInside).toBe(false);
    expect(v.inside).toBe(0);
    expect(v.outsideBoundary).toBe(18);
    expect(v.excluded.unsupportedNominalTouchdown).toBe(1);
    expect(v.excluded.computationalFailure).toBe(1);
    expect(v.summary).toContain('0 of 20 requested runs (0.0%) inside boundary');
    expect(v.summary).toContain('1 unsupported touchdown');
    expect(v.summary).toContain('1 computational failure');
  });

  it('handles no-waiver and no-samples cleanly', () => {
    const runs = [supportedRun(0, 20)];
    expect(evaluateWaiverContainment({ runs, waiverRadiusM: undefined }).status).toBe('no-waiver');
    expect(evaluateWaiverContainment({ runs, waiverRadiusM: 0 }).status).toBe('no-waiver');

    const allFailed = [excludedRun(0, 'non-nominal-impact'), excludedRun(1, 'time-limit-endpoint')];
    const noSamples = evaluateWaiverContainment({ runs: allFailed, waiverRadiusM: 100 });
    expect(noSamples.status).toBe('no-samples');
    expect(noSamples.allInside).toBe(false);
    expect(noSamples.summary).toContain('0 of 2 requested runs inside boundary');
    expect(noSamples.summary).toContain('1 ballistic/non-nominal impact, 1 timeout');
  });
});
