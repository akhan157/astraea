/**
 * Wave 5 — 6-DOF Live WASM Rotational Dynamics & Stability Regression Check.
 *
 * Exercises Astraea's 2.1 `component-dry-motor-inertia/2.0.0` and
 * `component-aero-jet-rate-couple/2.0.0` on the shipped WASM binary:
 *   1. Verifies `stabilityOf` component-breakdown moment consistency on Estes Alpha
 *      (not an independent damping validation; empirical flight damping-ratio
 *      validation remains 2.2+).
 *   2. Verifies live 6-DOF calm vs. 4 m/s crosswind weathercocking apogee reduction
 *      and smooth rail-exit AoA settling (note: AoA drop combines airspeed rise,
 *      weathercock turning into the wind, and pitch-yaw damping).
 *   3. Regression check for canted-fin roll spin boundedness (note: Wave 5 review
 *      identified that `six_dof.rs:2937-2938`'s simplified body-radius driving torque
 *      `q*S*r_body*sin(delta)*4` under-predicts steady canted spin by ~30x relative to
 *      a fin-area/span helix estimate; tracked as a 2.2+ rotational-model follow-up).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { instantiateEngine, type EngineInstance } from '../engine/core';
import { setTestEngine, type EngineInvoke } from '../engine/index';
import { simulateFlight, stabilityOf } from '../tauri/bridge';
import { PRESET_ESTES_ALPHA } from '../state/presets';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';

let engine: EngineInstance;

beforeAll(async () => {
  const wasmPath = fileURLToPath(new URL('../engine/astraea_engine.wasm', import.meta.url));
  engine = await instantiateEngine(readFileSync(wasmPath));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

describe('Wave 5 — 6-DOF live WASM stability & rotational regression checks', () => {
  it('maintains consistent Barrowman component breakdown and positive restoring moment in live WASM stabilityOf', async () => {
    const stab = await stabilityOf(PRESET_ESTES_ALPHA);
    expect(stab.cp).toBeGreaterThan(stab.cg);
    expect(stab.totalCNa).toBeGreaterThan(5);

    const aeroParts = stab.contributions.filter(
      (c): c is typeof c & { cna: number; cp: number } =>
        typeof c.cna === 'number' && typeof c.cp === 'number',
    );
    expect(aeroParts.length).toBeGreaterThanOrEqual(2);

    const rho = 1.225;
    const v = 50.0;
    const q = 0.5 * rho * v * v;
    const refArea = Math.PI * Math.pow(stab.referenceDiameter / 2, 2);

    // Component-summed moment matches total CN_alpha * (CP - CG) reported by WASM
    const kSum = q * refArea * aeroParts.reduce((s, c) => s + c.cna * (c.cp - stab.cg), 0);
    const kTotal = q * refArea * stab.totalCNa * (stab.cp - stab.cg);
    expect(kSum).toBeCloseTo(kTotal, 5);
    expect(kTotal).toBeGreaterThan(1.0);
  });

  it('live 6-DOF WASM crosswind flight weathercocks cleanly and settles rail-exit AoA without divergence', async () => {
    const calm = await simulateFlight(PRESET_ESTES_ALPHA, CERTIFIED_MOTORS.estes_c6, {
      railLength: 0.91,
      railElevationDeg: 90,
      railAzimuthDeg: 0,
      windSpeedSurface: 0.0,
      windAzimuthDeg: 0,
    });
    const windy = await simulateFlight(PRESET_ESTES_ALPHA, CERTIFIED_MOTORS.estes_c6, {
      railLength: 0.91,
      railElevationDeg: 90,
      railAzimuthDeg: 0,
      windSpeedSurface: 4.0,
      windAzimuthDeg: 0,
    });

    expect(calm.terminationReason).toBe('touchdown');
    expect(windy.terminationReason).toBe('touchdown');
    expect(calm.apogeeAltitude).toBeGreaterThan(250);
    // Weathercocking into 4 m/s crosswind reduces apogee physically relative to calm vertical ascent
    expect(windy.apogeeAltitude).toBeLessThan(calm.apogeeAltitude);

    const calmPeakAoa = Math.max(...calm.telemetry.filter((p) => p.time <= 2.0).map((p) => Math.abs(p.angleOfAttackDeg)));
    expect(calmPeakAoa).toBeLessThan(0.5);

    const early = windy.telemetry.filter((p) => p.time >= 0.15 && p.time <= 0.45);
    const mid = windy.telemetry.filter((p) => p.time >= 0.50 && p.time <= 1.00);
    const late = windy.telemetry.filter((p) => p.time >= 1.10 && p.time <= 1.60);
    expect(early.length).toBeGreaterThan(2);
    expect(mid.length).toBeGreaterThan(2);
    expect(late.length).toBeGreaterThan(2);

    const maxAoaEarly = Math.max(...early.map((p) => Math.abs(p.angleOfAttackDeg)));
    const maxAoaMid = Math.max(...mid.map((p) => Math.abs(p.angleOfAttackDeg)));
    const maxAoaLate = Math.max(...late.map((p) => Math.abs(p.angleOfAttackDeg)));

    expect(maxAoaEarly).toBeGreaterThan(10.0);
    expect(maxAoaMid).toBeLessThan(maxAoaEarly * 0.25);
    expect(maxAoaLate).toBeLessThan(maxAoaMid * 0.25);
    expect(maxAoaLate).toBeLessThan(0.5);
  });

  it('live 6-DOF canted-fin flight remains finite and separates canted spin from zero-cant flight', async () => {
    const uncanted = await simulateFlight(PRESET_ESTES_ALPHA, CERTIFIED_MOTORS.estes_c6, {
      railLength: 0.91,
      railElevationDeg: 90,
      railAzimuthDeg: 0,
      windSpeedSurface: 0.0,
      windAzimuthDeg: 0,
      finCantAngleDeg: 0.0,
    });
    const canted = await simulateFlight(PRESET_ESTES_ALPHA, CERTIFIED_MOTORS.estes_c6, {
      railLength: 0.91,
      railElevationDeg: 90,
      railAzimuthDeg: 0,
      windSpeedSurface: 0.0,
      windAzimuthDeg: 0,
      finCantAngleDeg: 1.5,
    });

    expect(canted.terminationReason).toBe('touchdown');
    expect(canted.apogeeAltitude).toBeGreaterThan(250);
    for (const pt of canted.telemetry) {
      expect(Number.isFinite(pt.altitude)).toBe(true);
      expect(Number.isFinite(pt.speed)).toBe(true);
      expect(Number.isFinite(pt.angularVelocity.p)).toBe(true);
    }

    const uncantedPeakRoll = Math.max(...uncanted.telemetry.map((p) => Math.abs(p.angularVelocity.p)));
    const cantedBoostPts = canted.telemetry.filter((p) => p.time >= 0.5 && p.time <= 2.2);
    const cantedPeakRoll = Math.max(...cantedBoostPts.map((p) => Math.abs(p.angularVelocity.p)));

    // Regression guard: uncanted fins stay non-spinning; canted fins spin finitely without divergence.
    // Note: actual magnitude (~2.07 rad/s at 1.5 deg) reflects six_dof.rs:2937's simplified roll-torque
    // model and is tracked for 2.2+ fin-area/span torque upgrade, not cited as physical spin validation.
    expect(uncantedPeakRoll).toBeLessThan(0.05);
    expect(cantedPeakRoll).toBeGreaterThan(1.0);
    expect(cantedPeakRoll).toBeLessThan(150.0);
  });
});
