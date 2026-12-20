import { describe, expect, it } from 'vitest';
import {
  CALIBRATION_TRANSONIC_MACH_LIMIT,
  screenCalibrationAbstention,
  type DragFit,
} from './dragFit';
import {
  buildGenericElasticityEvaluator,
  computeMarginSensitivityTornado,
  MARGIN_SENSITIVITY_DISCLAIMER,
} from '../sim/marginSensitivity';
import {
  classifyMachRegime,
  evaluateHeldOutIntervalCoverage,
  finiteSampleConformalHalfWidth,
  fitPerFlightClassIntervals,
  fitPerRegimeIntervals,
} from './regimeIntervals';

function mockFit(overrides?: { nonPositiveKept?: number; used?: number }): DragFit {
  const used = overrides?.used ?? 40;
  const nonPositiveKept = overrides?.nonPositiveKept ?? 2;
  const baseWin = {
    method: 'altitude-derivative' as const,
    halfWidthS: 0.25,
    windowStartS: 2.0,
    windowEndS: 6.0,
    supportStartS: 1.75,
    supportEndS: 6.25,
    sampleStartS: 0,
    sampleEndS: 15,
    candidates: used,
    used,
    excluded: { lowSpeed: 0 },
    minSpeedMs: 12,
    maxSpeedMs: 120,
    nonPositiveKept,
    velocityPeakAtBoundary: false,
    altitudePeakAtBoundary: false,
    burnoutS: 1.5,
    apogeeS: 8.5,
    points: [],
    pointSupport: [],
  };
  return {
    fittedCd: 0.48,
    rmseN: 0.2,
    modelCd: 0.50,
    modelRmseN: 0.1,
    scale: 0.96,
    logWindow: baseWin,
    modelWindow: baseWin,
    coastMassKg: 0.5,
    refAreaM2: 0.0025,
    launchElevationM: 200,
    warning: null,
  };
}

describe('Wave 4 — Built-up 1-flight calibration abstention screening', () => {
  it('accepts clean subsonic coast flights and abstains on transonic (M >= 0.80), baro spikes, and baro lag', () => {
    const cleanModel = [
      { time: 2.0, altitude: 180, velocity: { z: 120 }, mach: 0.35 },
      { time: 4.0, altitude: 340, velocity: { z: 60 }, mach: 0.18 },
      { time: 6.0, altitude: 410, velocity: { z: 12 }, mach: 0.04 },
    ];
    const cleanLog = Array.from({ length: 21 }, (_, i) => ({
      timeS: 2.0 + i * 0.2,
      altitudeM: 180 + 120 * (i * 0.2) - 8 * (i * 0.2) ** 2,
    }));

    const pass = screenCalibrationAbstention(mockFit(), cleanModel, cleanLog);
    expect(pass.eligible).toBe(true);
    expect(pass.reasons).toHaveLength(0);
    expect(pass.peakCoastMach).toBeCloseTo(0.35, 3);

    // Transonic flight (M = 0.92 >= 0.80) must abstain
    const transonic = screenCalibrationAbstention(
      mockFit(),
      [{ time: 2.5, altitude: 450, velocity: { z: 310 }, mach: 0.92 }],
      cleanLog,
    );
    expect(transonic.eligible).toBe(false);
    expect(transonic.peakCoastMach).toBeGreaterThanOrEqual(CALIBRATION_TRANSONIC_MACH_LIMIT);
    expect(transonic.reasons.some((r) => r.code === 'transonic-regime')).toBe(true);

    // Corrupted barometric spikes (> 8% of coast points jumping > 15 m) must abstain
    const spikyLog = cleanLog.map((p, idx) => ({
      ...p,
      altitudeM: idx % 4 === 1 ? p.altitudeM + 45 : p.altitudeM,
    }));
    const spiky = screenCalibrationAbstention(mockFit(), cleanModel, spikyLog);
    expect(spiky.eligible).toBe(false);
    expect(spiky.reasons.some((r) => r.code === 'baro-spike')).toBe(true);

    // Excessive non-positive coast deceleration (> 40%) indicates baro lag / residual thrust -> abstain
    const lagged = screenCalibrationAbstention(
      mockFit({ used: 40, nonPositiveKept: 20 }),
      cleanModel,
      cleanLog,
    );
    expect(lagged.eligible).toBe(false);
    expect(lagged.reasons.some((r) => r.code === 'baro-lag-or-powered')).toBe(true);

    // Site-elevation / air-density mismatch (> 150 m ASL discrepancy, e.g. B32c-hw1 Seymour TX 392 m vs 140 m assumed) -> abstain
    const elevMismatch = screenCalibrationAbstention(mockFit(), cleanModel, cleanLog, {
      observedLaunchElevationM: 392,
    });
    expect(elevMismatch.eligible).toBe(false);
    expect(elevMismatch.elevationMismatchM).toBeCloseTo(192, 6);
    expect(elevMismatch.reasons.some((r) => r.code === 'site-elevation-mismatch')).toBe(true);

    // Within 150 m site elevation stays eligible
    const elevClose = screenCalibrationAbstention(mockFit(), cleanModel, cleanLog, {
      observedLaunchElevationM: 280,
    });
    expect(elevClose.eligible).toBe(true);
    expect(elevClose.elevationMismatchM).toBeCloseTo(80, 6);

    // Fit-flight apogee self-consistency check (B32c-hw1-like failure):
    // cleanLog peak is ~630 m, cleanModel peak is 410 m (~-35% raw err);
    // calibrated apogee worsening error from -35% to +45% (+10 pp worse) must abstain!
    const inconsistent = screenCalibrationAbstention(mockFit(), cleanModel, cleanLog, {
      calibratedModelApogeeM: 920,
    });
    expect(inconsistent.eligible).toBe(false);
    expect(inconsistent.fitApogeeWorseningPp).toBeGreaterThan(1.0);
    expect(inconsistent.reasons.some((r) => r.code === 'fit-apogee-inconsistency')).toBe(true);

    // Calibrated apogee improving fit flight (410 m -> 590 m vs ~630 m measured) stays eligible
    const consistent = screenCalibrationAbstention(mockFit(), cleanModel, cleanLog, {
      calibratedModelApogeeM: 590,
    });
    expect(consistent.eligible).toBe(true);
    expect(consistent.fitApogeeWorseningPp).toBeLessThan(0);
    expect(consistent.fitApogeeCheckStatus).toBe('passed');
    expect(consistent.elevationCheckStatus).toBe('unavailable');

    // Absent context explicitly reports unavailable (never passed)
    expect(pass.elevationCheckStatus).toBe('unavailable');
    expect(pass.fitApogeeCheckStatus).toBe('unavailable');

    // Failed calibrated-apogee self-check execution must block eligibility (never silently skipped),
    // even if the thrown error has an empty message string (`new Error('')`).
    const checkErr = screenCalibrationAbstention(mockFit(), cleanModel, cleanLog, {
      observedLaunchElevationM: 210,
      calibratedApogeeCheckError: 'WASM trap',
    });
    expect(checkErr.eligible).toBe(false);
    expect(checkErr.elevationCheckStatus).toBe('passed');
    expect(checkErr.fitApogeeCheckStatus).toBe('failed');
    expect(checkErr.reasons.some((r) => r.code === 'fit-apogee-check-failed')).toBe(true);

    const emptyErr = screenCalibrationAbstention(mockFit(), cleanModel, cleanLog, {
      calibratedApogeeCheckError: '',
    });
    expect(emptyErr.eligible).toBe(false);
    expect(emptyErr.fitApogeeCheckStatus).toBe('failed');
    expect(emptyErr.reasons.some((r) => r.code === 'fit-apogee-check-failed')).toBe(true);
  });
});

describe('Wave 4 — Generic Margin Elasticity Tornado & Per-Regime Intervals', () => {
  it('ranks tornado parameters descending, distinguishes already-violates vs crosses-limit, and preserves zero-delta drift continuity', () => {
    const evalFn = buildGenericElasticityEvaluator({
      apogeeM: 1500,
      railExitSpeedMps: 18,
      maxQPa: 22000,
      landingEnergyJ: 96, // compliant baseline near 101.7 J limit -> crosses-limit!
      driftM: 100,
      surfaceWindMps: 0.2, // low wind < 0.5 m/s -> delta=0 MUST still return exact 100 m!
    });

    expect(evalFn('driftM', 'surfaceWindMps', 0)).toBe(100);

    const keTornado = computeMarginSensitivityTornado({
      metricId: 'landingEnergyJ',
      metricLabel: 'Largest section landing KE',
      unit: 'J',
      baselineValue: 96,
      limit: { max: 101.7, label: '75 ft-lbf USLI/IREC limit' },
      evaluate: (paramId, delta) => evalFn('landingEnergyJ', paramId, delta),
    });

    expect(keTornado.provenanceTier).toBe('engineering-model');
    expect(keTornado.evaluationKind).toBe('generic-elasticity-screen');
    expect(keTornado.baselineViolatesLimit).toBe(false);
    expect(keTornado.disclaimer).toBe(MARGIN_SENSITIVITY_DISCLAIMER);
    expect(keTornado.bars[0].swingSpan).toBeGreaterThanOrEqual(keTornado.bars[1].swingSpan);
    expect(keTornado.bars.some((b) => b.parameterId === 'dryMassPct' && b.limitStatus === 'crosses-limit')).toBe(true);
    expect(keTornado.bars.some((b) => b.parameterId === 'chuteCdPct' && b.limitStatus === 'crosses-limit')).toBe(true);

    // Baseline already violating limit (115 J > 101.7 J) must report already-violates (NOT crossesLimit!)
    const failingTornado = computeMarginSensitivityTornado({
      metricId: 'landingEnergyJ',
      metricLabel: 'Largest section landing KE',
      unit: 'J',
      baselineValue: 115,
      limit: { max: 101.7, label: '75 ft-lbf USLI/IREC limit' },
      evaluate: (_paramId, delta) => 115 * (1 + delta),
    });
    expect(failingTornado.baselineViolatesLimit).toBe(true);
    expect(failingTornado.bars.every((b) => b.limitStatus === 'already-violates' && !b.crossesLimit)).toBe(true);
  });

  it('enforces exact finite-sample split-conformal bounds, flight-class grouping & held-out coverage', () => {
    expect(classifyMachRegime(0.45)).toBe('subsonic');
    expect(classifyMachRegime(0.95)).toBe('transonic');
    expect(classifyMachRegime(1.65)).toBe('supersonic');

    expect(() => finiteSampleConformalHalfWidth([1, 2, 3], 0)).toThrow(RangeError);
    expect(() => finiteSampleConformalHalfWidth([1, 2, 3], 1)).toThrow(RangeError);
    expect(finiteSampleConformalHalfWidth([1, 2, 3, 4, 5, 6, 7, 8], 0.9)).toBeNull();
    expect(finiteSampleConformalHalfWidth([1, 2, 3, 4, 5, 6, 7, 8, 8.5], 0.9)).toBe(8.5);

    const obs = [
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `sub-${i}`,
        airframe: `AF-${i % 5}`,
        peakMach: 0.4 + i * 0.02,
        signedErrorPct: (i % 2 === 0 ? 1 : -1) * (i + 1),
        flightClass: 'hpr' as const,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `tr-${i}`,
        airframe: `TR-${i}`,
        peakMach: 0.95,
        signedErrorPct: -2 - i,
        flightClass: 'collegiate-highmach' as const,
      })),
    ];

    const intervals = fitPerRegimeIntervals(obs);
    expect(intervals.subsonic.status).toBe('finite-interval');
    expect(intervals.subsonic.halfWidth90Pct).toBe(10);
    expect(intervals.transonic.halfWidth80Pct).toBe(6);
    expect(intervals.transonic.halfWidth90Pct).toBeNull();
    // Empty supersonic bucket must report null stats, never 0
    expect(intervals.supersonic.meanSignedBiasPct).toBeNull();
    expect(intervals.supersonic.maePct).toBeNull();

    const byClass = fitPerFlightClassIntervals(obs);
    expect(byClass.hpr.sampleCount).toBe(10);
    expect(byClass['collegiate-highmach'].sampleCount).toBe(5);
    expect(byClass['lpr-mpr'].meanSignedBiasPct).toBeNull();

    const heldOut = evaluateHeldOutIntervalCoverage(
      intervals.subsonic,
      new Set(['AF-0', 'AF-1', 'AF-2', 'AF-3', 'AF-4']),
      [
        { id: 'ho-1', airframe: 'NEW-1', peakMach: 0.5, signedErrorPct: 5.0 },
        { id: 'ho-2', airframe: 'AF-0', peakMach: 0.5, signedErrorPct: -12.0 },
      ],
    );
    expect(heldOut.sharedAirframesWithCalibration).toBe(1);
    expect(heldOut.captured90).toBe(1);
    expect(heldOut.coverage90).toBe(0.5);
  });
});
