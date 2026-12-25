import { describe, expect, it } from 'vitest';
import type { RocketVehicle, TrapezoidFinSetComponent } from '../../core/types';
import { useProjectStore } from '../../state/project';
import { flightResult } from '../testFixtures';
import {
  allFlutterHistories,
  burnWindowsOf,
  displayFlightEvents,
  flutterHistory,
  toFlightRun,
} from './adapter';
import type { FlightEvent } from './contract';

function vehicleWithCanardsAndMainFins(): { vehicle: RocketVehicle; canardId: string; mainFinId: string } {
  const base = structuredClone(useProjectStore.getState().project.vehicle);
  const mainFin = base.components.find((c): c is TrapezoidFinSetComponent => c.type === 'trapezoidfinset')!;
  // Make the main fins noticeably softer/thinner than the small forward canards so
  // the main fins are unequivocally the worst-margin fin set.
  mainFin.thickness = 0.0024;
  mainFin.span = 0.14;
  mainFin.materialId = 'plywood';

  const canards: TrapezoidFinSetComponent = {
    id: 'forward-canards',
    name: 'Forward Canards',
    type: 'trapezoidfinset',
    finCount: 4,
    rootChord: 0.06,
    tipChord: 0.03,
    span: 0.035,
    sweepLength: 0.02,
    thickness: 0.004,
    crossSection: 'rounded',
    materialId: 'carbonfiber',
    axialOffset: 0.45,
  };
  // Place canards BEFORE main fins in components[] (the exact bug trigger for .find()).
  base.components = [canards, ...base.components];
  return { vehicle: base, canardId: canards.id, mainFinId: mainFin.id };
}

describe('multi-fin flutter evaluation', () => {
  it('evaluates all fin sets and reports the worst-margin fin set as the gate instead of the first fin set', () => {
    const { vehicle, canardId, mainFinId } = vehicleWithCanardsAndMainFins();
    const aero = { confidence: 'modeled' as const, reason: 'test' };
    const samples = [
      { t: 0.5, speed: 60, altitude: 20 },
      { t: 2.0, speed: 240, altitude: 260 },
      { t: 3.5, speed: 180, altitude: 540 },
    ];

    const all = allFlutterHistories(vehicle, samples, aero);
    expect(all).toHaveLength(2);
    const canardHist = all.find((h) => h.finSetId === canardId)!;
    const mainHist = all.find((h) => h.finSetId === mainFinId)!;
    expect(canardHist).toBeDefined();
    expect(mainHist).toBeDefined();
    expect(mainHist.worst.margin.value).toBeLessThan(canardHist.worst.margin.value);

    const worst = flutterHistory(vehicle, samples, aero);
    expect(worst?.finSetId).toBe(mainFinId);
    expect(worst?.worst.margin.value).toBeCloseTo(mainHist.worst.margin.value, 9);

    const run = toFlightRun(flightResult(), vehicle, 'certified', 'multi-fin-key', 1, 5);
    expect(run.flutter?.finSetId).toBe(mainFinId);
    const gate = run.gates.find((g) => g.id === 'flutter')!;
    expect(gate.reason).toContain(mainHist.finSetName);
  });

  it('emits unknown flutter gate for freeform-only fins instead of n/a', () => {
    const vehicle = structuredClone(useProjectStore.getState().project.vehicle);
    vehicle.components = vehicle.components.filter((c) => c.type !== 'trapezoidfinset' && c.type !== 'ellipticalfinset');
    vehicle.components.push({
      id: 'freeform-1',
      name: 'Custom Freeform',
      type: 'freeformfinset',
      finCount: 3,
      points: [{ x: 0, y: 0 }, { x: 0.08, y: 0.06 }, { x: 0.15, y: 0 }],
      thickness: 0.003,
      crossSection: 'rounded',
      axialOffset: 0.5,
      materialId: 'fiberglass',
    });
    const run = toFlightRun(flightResult(), vehicle, 'certified', 'freeform-key', 1, 5);
    const gate = run.gates.find((g) => g.id === 'flutter')!;
    expect(gate.status).toBe('unknown');
    expect(gate.reason).toMatch(/^Flutter is not checked for custom-shaped \(freeform\) fins yet/);
  });

  it('emits unknown flutter gate for unknown fin material instead of falling back to plywood', () => {
    const vehicle = structuredClone(useProjectStore.getState().project.vehicle);
    const fin = vehicle.components.find((c): c is TrapezoidFinSetComponent => c.type === 'trapezoidfinset')!;
    fin.materialId = 'unobtainium';
    const run = toFlightRun(flightResult(), vehicle, 'certified', 'unknown-mat-key', 1, 5);
    const gate = run.gates.find((g) => g.id === 'flutter')!;
    expect(gate.status).toBe('unknown');
    expect(Number.isNaN(gate.value.value)).toBe(true);
    expect(gate.reason).toMatch(/unobtainium/);
  });

  it('labels calculated flutter margin as modeled (not measured) when custom shear modulus G is entered', () => {
    const vehicle = structuredClone(useProjectStore.getState().project.vehicle);
    const run = toFlightRun(flightResult(), vehicle, 'certified', 'custom-g-key', 1, 5, 18.0e9);
    expect(run.flutter?.shearModulus.confidence).toBe('measured');
    expect(run.flutter?.worst.margin.confidence).toBe('modeled');
    expect(run.flutter?.seaLevelFlutterSpeed.confidence).toBe('modeled');
  });

  it('reports layered wind profile in drift basis instead of surface-wind-only when windTable is active', () => {
    const vehicle = structuredClone(useProjectStore.getState().project.vehicle);
    const run = toFlightRun(flightResult(), vehicle, 'certified', 'layered-wind-key', 1, 5, undefined, undefined, {
      railLength: 3,
      railElevationDeg: 85,
      railAzimuthDeg: 0,
      windSpeedSurface: 3,
      windAzimuthDeg: 0,
      finCantAngleDeg: 0,
      mainDeployAltitudeAGL: 300,
      windTable: [[0, 3, 90], [1000, 12, 120]],
    });
    expect(run.summary.drift.reason).not.toMatch(/surface wind shear only/i);
    expect(run.summary.drift.reason).toMatch(/layered wind profile/i);
  });
});

describe('multi-stage event display labels and burn windows', () => {
  it('leaves single-stage event labels untouched and extracts one burn window', () => {
    const events: FlightEvent[] = [
      { t: 0, kind: 'ignition', label: 'Ignition', altitude: 0, velocity: 0 },
      { t: 0.3, kind: 'rail_exit', label: 'Rail exit', altitude: 3, velocity: 22 },
      { t: 2.4, kind: 'burnout', label: 'Burnout', altitude: 210, velocity: 140 },
      { t: 10.0, kind: 'apogee_drogue', label: 'Apogee · drogue', altitude: 620, velocity: 0 },
    ];
    expect(displayFlightEvents(events).map((e) => e.label)).toEqual([
      'Ignition',
      'Rail exit',
      'Burnout',
      'Apogee · drogue',
    ]);
    expect(burnWindowsOf(events)).toEqual([[0, 2.4]]);
  });

  it('adds S1/S2 context on multi-stage events while preserving Stage separation and dual burn windows', () => {
    const events: FlightEvent[] = [
      { t: 0, kind: 'ignition', label: 'Ignition', altitude: 0, velocity: 0 },
      { t: 1.8, kind: 'burnout', label: 'Burnout', altitude: 160, velocity: 120 },
      { t: 2.0, kind: 'stage_separation', label: 'Stage separation', altitude: 180, velocity: 112 },
      { t: 2.5, kind: 'stage_ignition', label: 'Stage ignition', altitude: 220, velocity: 100 },
      { t: 4.9, kind: 'burnout', label: 'Burnout', altitude: 720, velocity: 280 },
      { t: 16.0, kind: 'apogee_drogue', label: 'Apogee · drogue', altitude: 1850, velocity: 0 },
    ];
    const shown = displayFlightEvents(events);
    expect(shown.map((e) => e.label)).toEqual([
      'S1 Ignition',
      'S1 Burnout',
      'S1 Stage separation',
      'S2 Stage ignition',
      'S2 Burnout',
      'Apogee · drogue',
    ]);
    expect(shown[2].label).toContain('Stage separation');
    expect(burnWindowsOf(events)).toEqual([
      [0, 1.8],
      [2.5, 4.9],
    ]);
  });

  it('shows one opening for a rocket with a single parachute, and both for a drogue and a main', () => {
    const events = [
      { t: 10, kind: 'apogee_drogue', label: 'Apogee · drogue', altitude: 620, velocity: 0 },
      { t: 20, kind: 'main', label: 'Main', altitude: 300, velocity: 20 },
    ] as Parameters<typeof displayFlightEvents>[0];
    const chute = (id: string) => ({ id, type: 'parachute' }) as never;
    expect(displayFlightEvents(events, [chute('a')]).map((e) => e.label)).toEqual(['Apogee · parachute']);
    expect(displayFlightEvents(events, [chute('a'), chute('b')])).toHaveLength(2);
  });
});
