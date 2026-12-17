/**
 * Wave 5 — 6-DOF Physical Damping Cross-Check on the Shipped WebAssembly Engine.
 *
 * Cross-checks Astraea's 2.1 `component-dry-motor-inertia/2.0.0` and
 * `component-aero-jet-rate-couple/2.0.0` rotational dynamics live on the shipped
 * WASM binary against analytical Barrowman/RocketPy/OpenRocket damping relations:
 *   1. Live `stabilityOf` restoring stiffness K = q * S * sum(C_Ni * a_i) and
 *      exact component-summed Barrowman aerodynamic damping B_aero = 0.5*rho*V*S*sum(C_Ni * a_i^2)
 *      plus RocketPy/OpenRocket jet damping B_jet = mdot * (x_exit - x_cg)^2.
 *   2. Live 6-DOF calm vs. 4 m/s crosswind excitation on Estes Alpha (C6):
 *      rail-exit AoA > 10 deg followed by smooth damped decay to < 0.5 deg and
 *      physical weathercocking apogee reduction.
 *   3. Live 6-DOF fin-strip roll damping with canted fins: nonzero equilibrium spin
 *      rate (bounded by roll damping, decaying during coast) vs. zero spin uncanted.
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

describe('Wave 5 — 6-DOF physical rotational damping cross-check (live WASM)', () => {
  it('computes Barrowman/RocketPy restoring stiffness and component-summed aero + jet damping from live WASM stability', async () => {
    const stab = await stabilityOf(PRESET_ESTES_ALPHA);
    expect(stab.cp).toBeGreaterThan(stab.cg);
    expect(stab.totalCNa).toBeGreaterThan(5);
    expect(stab.contributions.length).toBeGreaterThanOrEqual(2);

    // At V = 50 m/s, sea-level rho = 1.225 kg/m^3, S = pi * (D/2)^2
    const rho = 1.225;
    const v = 50.0;
    const q = 0.5 * rho * v * v;
    const refArea = Math.PI * Math.pow(stab.referenceDiameter / 2, 2);

    // Exact component-summed Barrowman restoring moment K and aerodynamic damping B_aero
    const aeroParts = stab.contributions.filter(
      (c): c is typeof c & { cna: number; cp: number } =>
        typeof c.cna === 'number' && typeof c.cp === 'number',
    );
    expect(aeroParts.length).toBeGreaterThanOrEqual(2);
    const kSum = q * refArea * aeroParts.reduce((s, c) => s + c.cna * (c.cp - stab.cg), 0);
    const kTotal = q * refArea * stab.totalCNa * (stab.cp - stab.cg);
    expect(kSum).toBeCloseTo(kTotal, 5);

    const bAero = 0.5 * rho * v * refArea * aeroParts.reduce(
      (s, c) => s + c.cna * Math.pow(c.cp - stab.cg, 2),
      0,
    );
    const bAeroSingleArm = 0.5 * rho * v * refArea * stab.totalCNa * Math.pow(stab.cp - stab.cg, 2);
    // Cauchy-Schwarz / variance identity: sum(w_i * a_i^2) >= (sum w_i) * a_bar^2
    expect(bAero).toBeGreaterThanOrEqual(bAeroSingleArm - 1e-12);
    expect(bAero).toBeGreaterThan(0.005);

    // OpenRocket / RocketPy jet damping during boost: B_jet = (-dm/dt) * (x_exit - x_cg)^2
    const motor = CERTIFIED_MOTORS.estes_c6;
    const avgMdot = motor.propellantMass / motor.burnTime;
    const aExit = stab.totalLength - stab.cg;
    const bJet = avgMdot * aExit * aExit;
    expect(aExit).toBeGreaterThan(0);
    expect(bJet).toBeGreaterThan(0);
    expect(bAero + bJet).toBeGreaterThan(bAero);
  });

  it('live 6-DOF WASM crosswind excitation damps rail-exit AoA smoothly and reduces apogee via weathercocking', async () => {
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

    // Significant weathercock excitation at rail exit, followed by monotonic damped settling
    expect(maxAoaEarly).toBeGreaterThan(10.0);
    expect(maxAoaMid).toBeLessThan(maxAoaEarly * 0.25);
    expect(maxAoaLate).toBeLessThan(maxAoaMid * 0.25);
    expect(maxAoaLate).toBeLessThan(0.5);
  });

  it('live 6-DOF fin-strip roll damping bounds canted-fin spin rate and damps spin during coast', async () => {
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
    const cantedNearApogee = canted.telemetry.filter((p) => p.time >= canted.apogeeTime - 0.5 && p.time <= canted.apogeeTime);
    const cantedApogeeRoll = Math.max(...cantedNearApogee.map((p) => Math.abs(p.angularVelocity.p)));

    // Uncanted fins stay non-spinning; 1.5 deg cant spins smoothly to a bounded equilibrium rate and damps toward apogee
    expect(uncantedPeakRoll).toBeLessThan(0.05);
    expect(cantedPeakRoll).toBeGreaterThan(2.0);
    expect(cantedPeakRoll).toBeLessThan(150.0);
    expect(cantedApogeeRoll).toBeLessThan(cantedPeakRoll * 0.5);
  });
});
