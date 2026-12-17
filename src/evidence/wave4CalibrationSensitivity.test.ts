import { describe, expect, it } from 'vitest';
import {
  CALIBRATION_TRANSONIC_MACH_LIMIT,
  screenCalibrationAbstention,
  type DragFit,
} from './dragFit';
import {
  buildAnalyticalMarginEvaluator,
  computeMarginSensitivityTornado,
  MARGIN_SENSITIVITY_DISCLAIMER,
} from '../sim/marginSensitivity';
import {
  classifyMachRegime,
  finiteSampleConformalHalfWidth,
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
  });
});

describe('Wave 4 — Decision-Margin Sensitivity Tornado & Per-Regime Intervals', () => {
  it('ranks tornado parameters descending, detects threshold crossings, and enforces Engineering model provenance', () => {
    const evalFn = buildAnalyticalMarginEvaluator({
      apogeeM: 1500,
      railExitSpeedMps: 18,
      staticMarginCal: 1.9,
      maxQPa: 22000,
      landingEnergyJ: 96, // near 101.7 J (75 ft-lbf) IREC/USLI limit!
      driftM: 600,
      surfaceWindMps: 5,
    });

    const keTornado = computeMarginSensitivityTornado({
      metricId: 'landingEnergyJ',
      metricLabel: 'Largest section landing KE',
      unit: 'J',
      baselineValue: 96,
      limit: { max: 101.7, label: '75 ft-lbf USLI/IREC limit' },
      evaluate: (paramId, delta) => evalFn('landingEnergyJ', paramId, delta),
    });

    expect(keTornado.provenanceTier).toBe('engineering-model');
    expect(keTornado.disclaimer).toBe(MARGIN_SENSITIVITY_DISCLAIMER);
    // Dry mass (+5% -> ~105.8 J) and chute Cd (-10% -> ~106.7 J) both cross 101.7 J!
    expect(keTornado.bars[0].swingSpan).toBeGreaterThanOrEqual(keTornado.bars[1].swingSpan);
    expect(keTornado.bars.some((b) => b.parameterId === 'dryMassPct' && b.crossesLimit)).toBe(true);
    expect(keTornado.bars.some((b) => b.parameterId === 'chuteCdPct' && b.crossesLimit)).toBe(true);
    const shareSum = keTornado.bars.reduce((s, b) => s + b.normalizedShare, 0);
    expect(shareSum).toBeCloseTo(1.0, 6);
  });

  it('enforces exact finite-sample split-conformal bounds across subsonic, transonic, and supersonic regimes', () => {
    expect(classifyMachRegime(0.45)).toBe('subsonic');
    expect(classifyMachRegime(0.95)).toBe('transonic');
    expect(classifyMachRegime(1.65)).toBe('supersonic');

    // n = 8 cannot produce a finite 90% split-conformal quantile (ceil(9*0.9) = 9 > 8)
    expect(finiteSampleConformalHalfWidth([1, 2, 3, 4, 5, 6, 7, 8], 0.9)).toBeNull();
    // n = 9 produces exact 9th order statistic (8.5)
    expect(finiteSampleConformalHalfWidth([1, 2, 3, 4, 5, 6, 7, 8, 8.5], 0.9)).toBe(8.5);

    const obs = [
      // 10 subsonic flights -> finite 80% and 90% intervals
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `sub-${i}`,
        airframe: `AF-${i % 5}`,
        peakMach: 0.4 + i * 0.02,
        signedErrorPct: (i % 2 === 0 ? 1 : -1) * (i + 1),
      })),
      // 5 transonic flights -> finite 80% only, 90% MUST be null!
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `tr-${i}`,
        airframe: `TR-${i}`,
        peakMach: 0.95,
        signedErrorPct: -2 - i,
      })),
      // 2 supersonic flights -> both 80% and 90% MUST be null!
      { id: 'sup-1', airframe: 'SUP-1', peakMach: 1.5, signedErrorPct: 4.0 },
      { id: 'sup-2', airframe: 'SUP-2', peakMach: 1.8, signedErrorPct: -6.0 },
    ];

    const intervals = fitPerRegimeIntervals(obs);
    expect(intervals.subsonic.status).toBe('finite-interval');
    expect(intervals.subsonic.halfWidth90Pct).toBe(10);
    expect(intervals.subsonic.uniqueAirframes).toBe(5);

    expect(intervals.transonic.status).toBe('insufficient-sample');
    expect(intervals.transonic.halfWidth80Pct).toBe(6);
    expect(intervals.transonic.halfWidth90Pct).toBeNull();

    expect(intervals.supersonic.status).toBe('insufficient-sample');
    expect(intervals.supersonic.halfWidth80Pct).toBeNull();
    expect(intervals.supersonic.halfWidth90Pct).toBeNull();
  });
});
