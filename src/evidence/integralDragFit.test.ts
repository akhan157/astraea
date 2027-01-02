import { describe, expect, it } from 'vitest';
import type { TrajectorySample } from './altimetry';
import { getAtmosphereAt } from '../sim/flightSimulator';
import { STANDARD_GRAVITY_MS2, deriveCoastPoints } from './coastWindow';
import { calibrateCd } from './calibration';
import { fitCoastCdIntegral, fitDragScaleIntegral } from './integralDragFit';

/** Deterministic RK4 vertical coast generator with known true Cd. */
function simulateSyntheticVerticalCoast(
  trueCd: number,
  massKg: number,
  refAreaM2: number,
  launchElevationM: number,
  noiseSigmaM = 0,
  seed = 42,
): TrajectorySample[] {
  const samples: TrajectorySample[] = [];
  let h = 0;
  let v = 0;
  const dt = 0.02;
  const burnEnd = 1.4;
  const thrustAccel = 95; // m/s^2 net thrust acceleration during burn
  let s = seed >>> 0;
  const randn = () => {
    // Mulberry32 + Box-Muller
    const next = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const u1 = Math.max(1e-12, next());
    const u2 = next();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  const accel = (t: number, alt: number, vel: number): number => {
    const rho = getAtmosphereAt(Math.max(0, launchElevationM + alt)).density;
    const drag = (0.5 * rho * vel * Math.abs(vel) * refAreaM2 * trueCd) / massKg;
    return (t <= burnEnd ? thrustAccel : 0) - STANDARD_GRAVITY_MS2 - drag;
  };

  for (let i = 0; i < 650; i++) {
    const t = i * dt;
    const noisyH = h + (noiseSigmaM > 0 ? randn() * noiseSigmaM : 0);
    samples.push({ timeS: t, altitudeM: noisyH });
    if (t > burnEnd && v < -2) break;
    const k1h = v;
    const k1v = accel(t, h, v);
    const k2h = v + 0.5 * dt * k1v;
    const k2v = accel(t + 0.5 * dt, h + 0.5 * dt * k1h, k2h);
    const k3h = v + 0.5 * dt * k2v;
    const k3v = accel(t + 0.5 * dt, h + 0.5 * dt * k2h, k3h);
    const k4h = v + dt * k3v;
    const k4v = accel(t + dt, h + dt * k3h, k4h);
    h += (dt / 6) * (k1h + 2 * k2h + 2 * k3h + k4h);
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
  }
  return samples;
}

describe('Gate 2 integral coast drag estimators (energy-integral & velocity-integral)', () => {
  const opts = { massKg: 1.2, refAreaM2: 0.0025, launchElevationM: 200 };

  it('recovers true Cd and drag scale accurately on clean vertical coast', () => {
    const model = simulateSyntheticVerticalCoast(0.50, opts.massKg, opts.refAreaM2, opts.launchElevationM, 0);
    const log = simulateSyntheticVerticalCoast(0.65, opts.massKg, opts.refAreaM2, opts.launchElevationM, 0);

    const eScale = fitDragScaleIntegral(log, model, opts, 'energy-integral');
    const vScale = fitDragScaleIntegral(log, model, opts, 'velocity-integral');

    expect(eScale.logFit.cdFitted).toBeCloseTo(0.65, 2);
    expect(eScale.scale).toBeCloseTo(1.30, 2);
    expect(vScale.logFit.cdFitted).toBeCloseTo(0.65, 2);
    expect(vScale.scale).toBeCloseTo(1.30, 2);
  });

  it('dramatically reduces barometric-noise variance vs double-differentiated altitude-derivative', () => {
    const model = simulateSyntheticVerticalCoast(0.50, opts.massKg, opts.refAreaM2, opts.launchElevationM, 0);
    const trueScale = 1.25;
    const energyErrs: number[] = [];
    const velErrs: number[] = [];
    const derivErrs: number[] = [];

    for (let seed = 1; seed <= 12; seed++) {
      // Realistic 1.5 m barometric jitter at 50 Hz
      const noisyLog = simulateSyntheticVerticalCoast(
        0.50 * trueScale,
        opts.massKg,
        opts.refAreaM2,
        opts.launchElevationM,
        1.5,
        seed * 17,
      );
      const eFit = fitDragScaleIntegral(noisyLog, model, opts, 'energy-integral');
      const vFit = fitDragScaleIntegral(noisyLog, model, opts, 'velocity-integral');
      energyErrs.push(Math.abs(eFit.scale - trueScale));
      velErrs.push(Math.abs(vFit.scale - trueScale));

      const logDeriv = deriveCoastPoints(noisyLog, opts);
      const modDeriv = deriveCoastPoints(model, opts);
      const dLog = calibrateCd(logDeriv.points, { allowNegativeAccel: true }).cdCalibrated;
      const dMod = calibrateCd(modDeriv.points, { allowNegativeAccel: true }).cdCalibrated;
      derivErrs.push(Math.abs(dLog / dMod - trueScale));
    }

    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(energyErrs)).toBeLessThan(0.12);
    expect(mean(velErrs)).toBeLessThan(0.12);
    expect(mean(energyErrs)).toBeLessThan(mean(derivErrs));
  });

  it('rejects isolated and multi-sample barometric ejection glitches without corrupting coast Cd', () => {
    const model = simulateSyntheticVerticalCoast(0.50, opts.massKg, opts.refAreaM2, opts.launchElevationM, 0);
    const spikedLog = simulateSyntheticVerticalCoast(0.60, opts.massKg, opts.refAreaM2, opts.launchElevationM, 0);
    // Inject single-sample mid-coast spike AND a 5-sample 24,680 m ejection glitch burst
    const mid = Math.floor(spikedLog.length * 0.45);
    const burst = Math.floor(spikedLog.length * 0.85);
    spikedLog[mid] = { ...spikedLog[mid], altitudeM: spikedLog[mid].altitudeM + 500 };
    for (let k = 0; k < 5 && burst + k < spikedLog.length; k++) {
      spikedLog[burst + k] = { ...spikedLog[burst + k], altitudeM: 24_680 };
    }

    const res = fitDragScaleIntegral(spikedLog, model, opts, 'energy-integral');
    expect(res.scale).toBeCloseTo(1.20, 2);
  });

  it('uses burnTimeS to prevent spike-plus-sustainer motors from opening coast during powered flight', () => {
    // Build a spike-plus-sustainer vertical flight where peak velocity occurs at t=0.4s
    // while low sustainer thrust continues until burnTimeS = 1.85s (like Estes C6-5).
    const simSpikeSustainer = (trueCd: number): TrajectorySample[] => {
      const samples: TrajectorySample[] = [];
      let h = 0;
      let v = 0;
      const dt = 0.02;
      for (let i = 0; i < 450; i++) {
        const t = i * dt;
        samples.push({ timeS: t, altitudeM: h });
        if (t > 1.85 && v < -2) break;
        const thrustA = t <= 0.35 ? 240 : t <= 1.85 ? 11 : 0;
        const rho = getAtmosphereAt(Math.max(0, opts.launchElevationM + h)).density;
        const dragA = (0.5 * rho * v * Math.abs(v) * opts.refAreaM2 * trueCd) / opts.massKg;
        const a = thrustA - STANDARD_GRAVITY_MS2 - dragA;
        h += v * dt + 0.5 * a * dt * dt;
        v += a * dt;
      }
      return samples;
    };
    const model = simSpikeSustainer(0.50);
    const log = simSpikeSustainer(0.65);
    const res = fitDragScaleIntegral(log, model, { ...opts, burnTimeS: 1.85 }, 'energy-integral');
    expect(res.logFit.windowStartS).toBeGreaterThanOrEqual(1.85);
    expect(res.scale).toBeCloseTo(1.30, 1);
  });

  it('fails closed on non-positive mass/area or insufficient samples', () => {
    expect(() => fitCoastCdIntegral([], { ...opts, massKg: 0 })).toThrow(RangeError);
    expect(() => fitCoastCdIntegral([{ timeS: 0, altitudeM: 0 }], opts)).toThrow(/need at least/);
  });
});
