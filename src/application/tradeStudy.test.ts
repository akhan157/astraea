/** Trade studies on the shipped WASM engine (collegiate 1.0 M3). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { instantiateEngine } from '../engine/core';
import { setTestEngine, type EngineInvoke } from '../engine';
import { previewFlight, simulateFlight } from '../tauri/bridge';
import { stabilityOfVehicle } from '../console/data/adapter';
import { PRESET_NASA_STUDENT_LAUNCH } from '../state/presets';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import { applyParam, compareMetrics, designMetrics, evaluateDesign, linspace, paramValue, rankMotors, solveForApogee, sweep, TRADE_BALLAST_ID, type TradeEngine } from './tradeStudy';

const engine: TradeEngine = { preview: (v, m, o) => previewFlight(v, m, o), stability: (v) => stabilityOfVehicle(v) };
const OPTIONS = { railLength: 3.66, railElevationDeg: 85, railAzimuthDeg: 0, windSpeedSurface: 3, windAzimuthDeg: 0, finCantAngleDeg: 0, mainDeployAltitudeAGL: 213 };
const V = PRESET_NASA_STUDENT_LAUNCH;
const K550 = CERTIFIED_MOTORS.aerotech_k550w;

beforeAll(async () => {
  const wasm = await instantiateEngine(readFileSync(fileURLToPath(new URL('../engine/astraea_engine.wasm', import.meta.url))));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => wasm.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

describe('trade studies', { timeout: 180_000 }, () => {
  it('applies and reads parameters without touching other parts', () => {
    const d = applyParam(V, OPTIONS, 'ballastKg', 0.4);
    expect(d.vehicle.components.filter((c) => c.id === TRADE_BALLAST_ID)).toHaveLength(1);
    expect(paramValue(d.vehicle, d.options, 'ballastKg')).toBe(0.4);
    expect(applyParam(d.vehicle, d.options, 'ballastKg', 0).vehicle.components.some((c) => c.id === TRADE_BALLAST_ID)).toBe(false);
    expect(applyParam(V, OPTIONS, 'mainDeployM', 150).options.mainDeployAltitudeAGL).toBe(150);
    expect(linspace(0, 1, 5)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it('uses the same metrics for comparison plots and summaries', async () => {
    const flight = await simulateFlight(V, K550, OPTIONS);
    const stability = await engine.stability(V);
    expect(designMetrics(flight, stability, V, K550)).toEqual(await evaluateDesign(engine, V, K550, OPTIONS));
  });

  it('shares unchanged stability only within one sweep', async () => {
    const stability = vi.fn(engine.stability);
    const batch = { ...engine, stability };
    await sweep(batch, V, K550, OPTIONS, 'mainDeployM', [150, 200, 250]);
    expect(stability).toHaveBeenCalledTimes(1);
    await sweep(batch, V, K550, OPTIONS, 'mainDeployM', [150]);
    expect(stability).toHaveBeenCalledTimes(2);
  });

  it('a ballast sweep lowers apogee and raises the margin monotonically', async () => {
    const pts = await sweep(engine, V, K550, OPTIONS, 'ballastKg', [0, 0.5, 1.0]);
    const ap = pts.map((p) => p.metrics!.apogeeM);
    const mg = pts.map((p) => p.metrics!.marginCal);
    expect(ap[0]).toBeGreaterThan(ap[1]);
    expect(ap[1]).toBeGreaterThan(ap[2]);
    expect(mg[0]).toBeLessThan(mg[1]);
    expect(mg[1]).toBeLessThan(mg[2]);
  });

  it('solves ballast for a target apogee within 1 m, and says when the range cannot reach it', async () => {
    const base = await evaluateDesign(engine, V, K550, OPTIONS);
    const target = base.apogeeM - 40;
    const solved = await solveForApogee(engine, V, K550, OPTIONS, 'ballastKg', target, 0, 3);
    expect(solved.ok).toBe(true);
    expect(Math.abs(solved.metrics!.apogeeM - target)).toBeLessThanOrEqual(1);
    expect(solved.value).toBeGreaterThan(0);
    const impossible = await solveForApogee(engine, V, K550, OPTIONS, 'ballastKg', base.apogeeM + 500, 0, 1);
    expect(impossible.ok).toBe(false);
    expect(impossible.message).toMatch(/does not reach/);
  });

  it('ranks motors: excluded by the mount first-class, feasible ones by apogee error', async () => {
    const stability = vi.fn(engine.stability);
    const rows = await rankMotors({ ...engine, stability }, V, OPTIONS, Object.values(CERTIFIED_MOTORS), { apogeeM: 1300, railExitMinMps: 15.85, marginMinCal: 2 });
    expect(stability).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(Object.keys(CERTIFIED_MOTORS).length);
    const feasible = rows.filter((r) => r.issues.length === 0);
    for (let i = 1; i < feasible.length; i++) expect(feasible[i].apogeeError).toBeGreaterThanOrEqual(feasible[i - 1].apogeeError);
    // Everything after the feasible block carries at least one reason.
    expect(rows.slice(feasible.length).every((r) => r.issues.length > 0)).toBe(true);
  });

  it('compares two variants with signed deltas', async () => {
    const a = await evaluateDesign(engine, V, K550, OPTIONS);
    const bD = applyParam(V, OPTIONS, 'ballastKg', 0.5);
    const b = await evaluateDesign(engine, bD.vehicle, K550, bD.options);
    const rows = compareMetrics(a, b);
    const mass = rows.find((r) => r.key === 'liftoffMassKg')!;
    expect(mass.delta).toBeCloseTo(0.5, 6);
    expect(rows.find((r) => r.key === 'apogeeM')!.delta).toBeLessThan(0);
  });
});
