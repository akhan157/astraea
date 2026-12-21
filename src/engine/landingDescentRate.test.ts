// Issue #4: wind drift must not count as landing speed. Real WebAssembly engine.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRESET_ESTES_ALPHA } from '../state/presets';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import { simulate6DofFlight } from '../sim/sixDofSimulator';
import { runEnsembleClassified, simulateFlight } from '../tauri/bridge';
import { descentRateBand, landingSpeedBand } from '../application/dispersionStats';
import { instantiateEngine } from './core';
import { setTestEngine, type EngineInvoke } from './index';

beforeAll(async () => {
  const engine = await instantiateEngine(readFileSync(fileURLToPath(new URL('./astraea_engine.wasm', import.meta.url))));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

const motor = CERTIFIED_MOTORS.estes_c6;
const options = (windSpeedSurface: number) => ({
  railLength: 1, railElevationDeg: 90, railAzimuthDeg: 0, windSpeedSurface, windAzimuthDeg: 0, finCantAngleDeg: 0, mainDeployAltitudeAGL: 60,
});

describe('descent rate at touchdown', () => {
  it('stays at the calm-air rate in wind while total speed and energy include drift', async () => {
    const calm = await simulateFlight(PRESET_ESTES_ALPHA, motor, options(0));
    const windy = await simulateFlight(PRESET_ESTES_ALPHA, motor, options(6));
    expect(calm.landingDescentRate!).toBeCloseTo(calm.landingVelocity, 2);
    expect(Math.abs(windy.landingDescentRate! - calm.landingDescentRate!)).toBeLessThan(0.1);
    expect(windy.landingVelocity).toBeGreaterThan(1.5 * windy.landingDescentRate!);
    expect(windy.landingKineticEnergy).toBeCloseTo(0.5 * windy.landingMass * windy.landingVelocity ** 2, 9);
    // The drift part is the surface wind the canopy rides in.
    const drift = Math.sqrt(windy.landingVelocity ** 2 - windy.landingDescentRate! ** 2);
    expect(drift).toBeGreaterThan(4);
    expect(drift).toBeLessThan(6.5);
  });

  it('agrees with the TypeScript oracle', async () => {
    const wasm = await simulateFlight(PRESET_ESTES_ALPHA, motor, options(6));
    const oracle = simulate6DofFlight(PRESET_ESTES_ALPHA, motor, options(6));
    expect(Math.abs(wasm.landingDescentRate! - oracle.landingDescentRate!)).toBeLessThan(5e-3);
  });

  it('is reported for every supported Monte Carlo run', async () => {
    const mc = await runEnsembleClassified({ vehicle: PRESET_ESTES_ALPHA, motor, options: options(3) },
      { windAzimuthDegSigma: 10, railAngleDegSigma: 1, impulsePctSigma: 5 }, 12, 1, 'per-run-v2');
    const descent = descentRateBand(mc.runs), total = landingSpeedBand(mc.runs);
    expect(descent!.n).toBe(total!.n);
    expect(descent!.n).toBeGreaterThan(0);
    expect(descent!.p90).toBeLessThan(total!.p10);
  });
});
