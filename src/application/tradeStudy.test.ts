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
import {
  applyParam, compareMetrics, designMetrics, evaluateDesign, FLUTTER_MARGIN_MIN_PCT, linspace,
  MULTI_STAGE_TRADE_ERROR, paramValue, rankMotors, solveForApogee, solveWarnings, sweep, TRADE_BALLAST_ID,
  type TradeEngine,
} from './tradeStudy';
import { addBoosterStageToVehicle } from './staging';
import type { SixDofSimulationResult } from '../sim/sixDofSimulator';
import type { TrapezoidFinSetComponent } from '../core/types';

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

  it('rejects non-PASS, out-of-envelope, and non-nominal touchdown runs in solveForApogee and sweep', async () => {
    const baseFlight = await previewFlight(V, K550, OPTIONS);
    const baseStab = await engine.stability(V);
    const stubEngine = (override: Partial<SixDofSimulationResult>): TradeEngine => ({
      preview: async () => ({ ...baseFlight, ...override }),
      stability: async () => baseStab,
    });

    for (const [label, override] of [
      ['FAIL validity', { validity: 'FAIL' as const }],
      ['UNKNOWN validity', { validity: 'UNKNOWN' as const }],
      ['out of envelope', { enveloped: false }],
      ['non-nominal touchdown', { touchdownNominal: false }],
    ] as const) {
      const solved = await solveForApogee(stubEngine(override), V, K550, OPTIONS, 'ballastKg', baseFlight.apogeeAltitude, 0, 1);
      expect(solved.ok, label).toBe(false);
      expect(solved.metrics, label).toBeNull();
      expect(solved.message, label).not.toMatch(/Converged/i);

      const pts = await sweep(stubEngine(override), V, K550, OPTIONS, 'ballastKg', [0]);
      expect(pts[0].metrics, label).toBeNull();
      expect(pts[0].error, label).toBeTruthy();
    }
  });

  it('blocks multi-stage rockets cleanly without running single-stage previews', async () => {
    const { vehicle: staged } = addBoosterStageToVehicle(V, K550);
    const previewSpy = vi.fn(engine.preview);
    const stabilitySpy = vi.fn(engine.stability);
    const spyEngine: TradeEngine = { preview: previewSpy, stability: stabilitySpy };

    const solved = await solveForApogee(spyEngine, staged, K550, OPTIONS, 'ballastKg', 1000, 0, 1);
    expect(solved.ok).toBe(false);
    expect(solved.message).toBe(MULTI_STAGE_TRADE_ERROR);

    const pts = await sweep(spyEngine, staged, K550, OPTIONS, 'ballastKg', [0, 0.5]);
    expect(pts.every((p) => p.metrics === null && p.error === MULTI_STAGE_TRADE_ERROR)).toBe(true);

    const ranked = await rankMotors(spyEngine, staged, OPTIONS, [K550], { apogeeM: 1000 });
    expect(ranked[0].metrics).toBeNull();
    expect(ranked[0].issues).toEqual([MULTI_STAGE_TRADE_ERROR]);
    expect(previewSpy).not.toHaveBeenCalled();
    expect(stabilitySpy).not.toHaveBeenCalled();
  });

  it('uses worst fin-flutter margin across all fin sets and warns below 50% (1.5x)', async () => {
    const flight = await previewFlight(V, K550, OPTIONS);
    const stab = await engine.stability(V);
    const firstFin = V.components.find((c): c is TrapezoidFinSetComponent => c.type === 'trapezoidfinset')!;
    const weakFin: TrapezoidFinSetComponent = {
      ...firstFin,
      id: 'weak-second-fins',
      name: 'Weak Canards',
      span: firstFin.span * 2.2,
      thickness: firstFin.thickness * 0.45,
      materialId: 'balsa',
    };
    const twoFinVehicle = { ...V, components: [...V.components, weakFin] };
    const mSingle = designMetrics(flight, stab, V, K550);
    const mTwo = designMetrics(flight, stab, twoFinVehicle, K550);
    expect(mTwo.flutterMarginPct).toBeLessThan(mSingle.flutterMarginPct);

    // 35% margin is >= 20% (old threshold) but < 50% (1.5x safety factor).
    expect(FLUTTER_MARGIN_MIN_PCT).toBe(50);
    const warnings = solveWarnings({ ...mSingle, flutterMarginPct: 35 });
    expect(warnings.some((w) => w.includes('50 %') && w.includes('1.5×'))).toBe(true);
    const cleanWarnings = solveWarnings({ ...mSingle, flutterMarginPct: 55 });
    expect(cleanWarnings.some((w) => /flutter/i.test(w))).toBe(false);
  });
});
