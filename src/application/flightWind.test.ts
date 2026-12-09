/**
 * Layered wind in flights (collegiate 1.0 M2): one derivation for dispatch,
 * identity and archives; the real WASM engine flies it; Monte Carlo spreads
 * apogee and landing with the engineering dispersions.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProjectEnvelope, readProject, writeProject } from '../formats/projectJson';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import { PRESET_ESTES_ALPHA } from '../state/presets';
import { designOf } from '../console/design';
import { sixDofOptions, runMonteCarlo } from '../console/data/adapter';
import { simulateFlight } from '../tauri/bridge';
import { instantiateEngine } from '../engine/core';
import { setTestEngine, type EngineInvoke } from '../engine';
import { captureRunInputs } from './runInputs';
import { flightWindTable, windTableOf, windKeySuffix } from './flightWind';
import { withWeatherProfile } from './weatherSnapshots';
import { DEFAULT_WORKSPACE, parseWorkspace, validateWorkspace } from './workspace';
import { apogeeBand, landingSpeedBand, padContainment, percentileSorted } from './dispersionStats';
import { DEFAULT_MISSION } from './mission';
import type { RocketVehicle } from '../core/types';

const motorRecord = { id: 'estes_c6', motor: CERTIFIED_MOTORS.estes_c6, provenance: { source: 'certified' as const } };
const LAYERS = [
  { altitudeM: 300, speedMs: 12, directionFromDeg: 270, tempC: 5, pressureHpa: 900 },
  { altitudeM: 0, speedMs: 0, directionFromDeg: 270, tempC: 15, pressureHpa: 1013 },
  { altitudeM: 30, speedMs: 12, directionFromDeg: 270, tempC: 15, pressureHpa: 1010 },
];

function project(profile: boolean, layers = LAYERS, vehicle: RocketVehicle = PRESET_ESTES_ALPHA) {
  const base = createProjectEnvelope({ vehicle, motorRecords: [motorRecord], workspace: { ...structuredClone(DEFAULT_WORKSPACE), ...(profile ? { windModel: 'profile' as const } : {}) } });
  return withWeatherProfile(base, 'manual', layers, 'manual', '2026-12-05T00:00:00.000Z');
}

beforeAll(async () => {
  const engine = await instantiateEngine(readFileSync(fileURLToPath(new URL('../engine/astraea_engine.wasm', import.meta.url))));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

describe('flight wind derivation', () => {
  it('sorts layers, drops duplicate altitudes and flies nothing unless opted in', () => {
    expect(windTableOf([...LAYERS, { ...LAYERS[0], speedMs: 99 }])).toEqual([[0, 0, 270], [30, 12, 270], [300, 12, 270]]);
    expect(flightWindTable({}, project(false).snapshots)).toBeUndefined();
    expect(flightWindTable({ windModel: 'profile' }, project(true).snapshots)).toHaveLength(3);
    expect(flightWindTable({ windModel: 'profile' }, project(true, []).snapshots)).toBeUndefined();
    expect(windKeySuffix(undefined)).toBe('');
  });

  it('the workspace keeps the choice, the waiver radius and engineering sigmas through strict parsing', () => {
    const ws = { ...DEFAULT_WORKSPACE, windModel: 'profile' as const, waiverRadiusM: 760, ensemble: { ...DEFAULT_WORKSPACE.ensemble, dragPctSigma: 5 } };
    expect(parseWorkspace(JSON.parse(JSON.stringify(ws)))).toEqual(ws);
    expect(validateWorkspace(ws).workspace).toEqual(ws);
    expect(() => parseWorkspace({ ...ws, windModel: 'layers' })).toThrow(/windModel/);
    expect(() => parseWorkspace({ ...ws, ensemble: { ...ws.ensemble, dragPctSigma: -1 } })).toThrow(/dragPctSigma/);
    expect(parseWorkspace(JSON.parse(JSON.stringify(DEFAULT_WORKSPACE)))).not.toHaveProperty('windModel');
  });

  it('design options carry the table only when flown; archives record and re-validate it', () => {
    const off = designOf(project(false), DEFAULT_MISSION);
    expect(off.options).not.toHaveProperty('windTable');
    // Explicit legacy drag keeps the archive free of the built-up summary line this test does not build.
    const p = project(true, LAYERS, { ...PRESET_ESTES_ALPHA, flightDragSource: 'legacy' });
    const on = designOf(p, DEFAULT_MISSION);
    expect(on.options.windTable).toEqual([[0, 0, 270], [30, 12, 270], [300, 12, 270]]);
    const inputs = captureRunInputs({ ...p, mission: DEFAULT_MISSION }, motorRecord, 'key', undefined, undefined, undefined, sixDofOptions(on.options));
    expect(inputs.weatherModel).toBe('layered-profile');
    expect(inputs.engineOptions.windTable).toEqual(on.options.windTable);
    expect(() => captureRunInputs({ ...p, mission: DEFAULT_MISSION }, motorRecord, 'key', undefined, undefined, undefined, sixDofOptions(off.options))).toThrow(/wind table/);
    const doc = JSON.parse(writeProject(p)) as Record<string, any>;
    doc.cases = [{ id: 'case-1', kind: 'flight', createdAt: '2026-12-05T00:00:00.000Z', motorRecordId: 'estes_c6', inputs: structuredClone(inputs), summary: { inputKey: 'key' } }];
    expect(() => readProject(JSON.stringify(doc))).not.toThrow();
    const tampered = structuredClone(doc);
    tampered.cases[0].inputs.engineOptions.windTable[2][1] = 30;
    expect(() => readProject(JSON.stringify(tampered))).toThrow(/windTable disagrees/);
    const relabeled = structuredClone(doc);
    relabeled.cases[0].inputs.weatherModel = 'surface-power-law-only';
    expect(() => readProject(JSON.stringify(relabeled))).toThrow(/weatherModel disagrees/);
  });
});

describe('the WASM engine flies layered wind', { timeout: 120_000 }, () => {
  it('upper-air wind moves the landing downwind relative to a calm surface wind', async () => {
    const off = designOf(project(false), DEFAULT_MISSION);
    const calm = await simulateFlight(off.vehicle, CERTIFIED_MOTORS.estes_c6, { ...sixDofOptions(off.options), windSpeedSurface: 0 });
    const on = designOf(project(true), DEFAULT_MISSION);
    const aloft = await simulateFlight(on.vehicle, CERTIFIED_MOTORS.estes_c6, { ...sixDofOptions(on.options), windSpeedSurface: 0 });
    // Wind from the west carries the rocket east (+x).
    expect(aloft.landingPosition.x).toBeGreaterThan(calm.landingPosition.x + 20);
  });

  it('engineering dispersions spread apogee and landing speed; bands and containment follow', async () => {
    const d = designOf(project(false), DEFAULT_MISSION);
    const signal = new AbortController().signal;
    const base = { vehicle: d.vehicle, motor: CERTIFIED_MOTORS.estes_c6, options: d.options, nRuns: 24, seed: 11 };
    const narrow = await runMonteCarlo({ ...base, sigmas: { windAzimuthDegSigma: 0, railAngleDegSigma: 0, impulsePctSigma: 0 } }, signal);
    const wide = await runMonteCarlo({ ...base, sigmas: { windAzimuthDegSigma: 0, railAngleDegSigma: 0, impulsePctSigma: 0, dragPctSigma: 10, dryMassPctSigma: 5, chuteCdPctSigma: 15 } }, signal);
    const nb = apogeeBand(narrow.runs ?? [])!;
    const wb = apogeeBand(wide.runs ?? [])!;
    expect(nb.p90 - nb.p10).toBeLessThan(1e-6);
    expect(wb.p90 - wb.p10).toBeGreaterThan(2);
    const ls = landingSpeedBand(wide.runs ?? [])!;
    expect(ls.p90).toBeGreaterThan(ls.p10);
    const pts = (wide.eligibleEndpoints ?? []).map((e) => e.point);
    const c = padContainment(pts, 1e6)!;
    expect(c.fraction).toBe(1);
    expect(c.p50).toBeLessThanOrEqual(c.p90);
    expect(padContainment(pts, c.p50)!.fraction).toBeGreaterThanOrEqual(0.5);
  });

  it('drogueDelaySigmaS preserves zero-sigma replay and varies drift when nonzero', async () => {
    const d = designOf(project(false), DEFAULT_MISSION);
    const signal = new AbortController().signal;
    const base = {
      vehicle: d.vehicle,
      motor: CERTIFIED_MOTORS.estes_c6,
      options: { ...d.options, windSpeedSurface: 8, windAzimuthDeg: 270, mainDeployAltitudeAGL: 40 },
      nRuns: 10,
      seed: 19,
    };
    const off = await runMonteCarlo({ ...base, sigmas: { windAzimuthDegSigma: 5, railAngleDegSigma: 0, impulsePctSigma: 0 } }, signal);
    const zero = await runMonteCarlo({ ...base, sigmas: { windAzimuthDegSigma: 5, railAngleDegSigma: 0, impulsePctSigma: 0, drogueDelaySigmaS: 0 } }, signal);
    expect(zero.landings).toEqual(off.landings);
    const delayed = await runMonteCarlo({ ...base, sigmas: { windAzimuthDegSigma: 0, railAngleDegSigma: 0, impulsePctSigma: 0, drogueDelaySigmaS: 1.2 } }, signal);
    const xs = delayed.landings.map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.5);
  });
});

describe('percentiles', () => {
  it('use the nearest-rank rule', () => {
    expect(percentileSorted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
    expect(percentileSorted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 10)).toBe(1);
    expect(Number.isNaN(percentileSorted([], 50))).toBe(true);
  });
});
