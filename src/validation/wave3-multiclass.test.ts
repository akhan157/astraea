/**
 * Wave 3 — Multi-class engine regression checks on the shipped WebAssembly 6-DOF engine:
 * 1. Active airbrakes: closed baseline vs recorded deployment schedule vs closed-loop target controller.
 * 2. Track 3 freeform fin polygon built-up drag vs equivalent trapezoidal fin planform.
 * 3. Two-stage serial flight (boost -> separation -> ignition) vs single-stage baseline.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { instantiateEngine, type EngineInstance } from '../engine/core';
import { setTestEngine, type EngineInvoke } from '../engine/index';
import { simulateFlight, simulateStagedFlight } from '../tauri/bridge';
import { CERTIFIED_MOTORS } from '../propulsion/motorDatabase';
import { flightStagesOf } from '../application/staging';
import type { RocketVehicle, TrapezoidFinSetComponent, FreeformFinSetComponent } from '../core/types';

let engine: EngineInstance;

beforeAll(async () => {
  const wasmPath = fileURLToPath(new URL('../engine/astraea_engine.wasm', import.meta.url));
  engine = await instantiateEngine(readFileSync(wasmPath));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

function makeReferenceHpr(finMode: 'trapezoid' | 'freeform'): RocketVehicle {
  const fin: TrapezoidFinSetComponent | FreeformFinSetComponent = finMode === 'trapezoid'
    ? {
        id: 'fin-1',
        name: 'Trap Fins',
        type: 'trapezoidfinset',
        finCount: 4,
        rootChord: 0.10,
        tipChord: 0.04,
        sweepLength: 0.04,
        span: 0.055,
        thickness: 0.0025,
        crossSection: 'rounded',
        axialOffset: 0,
        materialId: 'fiberglass',
      }
    : {
        id: 'fin-1',
        name: 'Freeform Trap-Equivalent Fins',
        type: 'freeformfinset',
        finCount: 4,
        points: [
          { x: 0, y: 0 },
          { x: 0.04, y: 0.055 },
          { x: 0.08, y: 0.055 },
          { x: 0.10, y: 0 },
        ],
        thickness: 0.0025,
        crossSection: 'rounded',
        axialOffset: 0,
        materialId: 'fiberglass',
      };

  return {
    id: `wave3-ref-${finMode}`,
    name: `Wave3 Reference (${finMode})`,
    version: '1.0',
    author: 'test',
    components: [
      {
        id: 'nc-1',
        name: 'Ogive Nose',
        type: 'nosecone',
        shape: 'ogive',
        length: 0.25,
        baseDiameter: 0.055,
        wallThickness: 0.002,
        isHollow: true,
        materialId: 'fiberglass',
      },
      {
        id: 'bt-1',
        name: 'Airframe',
        type: 'bodytube',
        length: 0.75,
        outerDiameter: 0.055,
        innerDiameter: 0.051,
        isMotorMount: true,
        materialId: 'fiberglass',
      },
      fin,
      {
        id: 'chute-1',
        name: 'Main Chute',
        type: 'parachute',
        diameter: 0.75,
        cd: 0.8,
        mass: 0.06,
        axialOffset: 0.15,
        deployRole: 'main',
        materialId: 'cardboard',
      },
    ],
    measuredMass: [{ name: 'Dry', massKg: 0.65, cgFromFrontM: 0.50, source: 'measured' }],
    launchSite: { altitudeM: 150 },
  };
}

describe('Wave 3 multi-class engine regression checks', () => {
  const motor = CERTIFIED_MOTORS.aerotech_i218r ?? CERTIFIED_MOTORS.aerotech_h128w;
  const opts = {
    launchAltitudeASL: 150,
    railLength: 2.4,
    railElevationDeg: 88,
    railAzimuthDeg: 0,
    windSpeedSurface: 0,
    windAzimuthDeg: 0,
  };

  it('active airbrakes reduce apogee monotonically under schedule replay and closed-loop target control', async () => {
    const baseVehicle = makeReferenceHpr('trapezoid');
    const closed = await simulateFlight(baseVehicle, motor, opts);
    expect(closed.apogeeAltitude).toBeGreaterThan(150);

    const targetM = closed.apogeeAltitude * 0.94;
    const refAreaM2 = Math.PI * (0.055 / 2) ** 2;
    const brakeSpec = {
      refAreaM2,
      levels: [0.0, 1.0],
      machs: [0.0, 1.0],
      cd: [
        [0.0, 0.0],
        [3.0, 3.0],
      ],
      overrideAirframeDrag: false,
    };

    const scheduled = await simulateFlight(
      {
        ...baseVehicle,
        airbrakes: {
          ...brakeSpec,
          schedule: [
            [0, 0],
            [motor.burnTime + 0.2, 0],
            [motor.burnTime + 0.4, 1.0],
            [60, 1.0],
          ],
        },
      },
      motor,
      opts,
    );

    const controlled = await simulateFlight(
      {
        ...baseVehicle,
        airbrakes: {
          ...brakeSpec,
          targetApogeeM: targetM,
          bandM: 10,
        },
      },
      motor,
      opts,
    );

    expect(scheduled.apogeeAltitude).toBeLessThan(closed.apogeeAltitude - 8);
    expect(controlled.apogeeAltitude).toBeLessThan(closed.apogeeAltitude);
    expect(Math.abs(controlled.apogeeAltitude - targetM)).toBeLessThan(targetM * 0.06);
  });

  it('Track 3 strip-integrated freeform fin polygon matches equivalent trapezoidal fin on shipped WASM', async () => {
    const trap = await simulateFlight(makeReferenceHpr('trapezoid'), motor, opts);
    const freeform = await simulateFlight(makeReferenceHpr('freeform'), motor, opts);
    expect(Number.isFinite(freeform.apogeeAltitude)).toBe(true);
    expect(Math.abs(freeform.apogeeAltitude - trap.apogeeAltitude) / trap.apogeeAltitude).toBeLessThan(0.005);
  });

  it('two-stage flight with sustainer ignition exceeds single-stage booster-only apogee', async () => {
    const boosterMotor = CERTIFIED_MOTORS.aerotech_h128w;
    const sustainerMotor = CERTIFIED_MOTORS.aerotech_h128w;
    const base: RocketVehicle = {
      id: 'wave3-two-stage',
      name: 'Wave3 Two-Stage Reference',
      version: '1.0',
      author: 'test',
      components: [
        {
          id: 'nc',
          name: 'Nose',
          type: 'nosecone',
          shape: 'ogive',
          length: 0.2,
          baseDiameter: 0.055,
          wallThickness: 0.002,
          isHollow: true,
          materialId: 'fiberglass',
        },
        {
          id: 'bt-sust',
          name: 'Sustainer Tube',
          type: 'bodytube',
          length: 0.6,
          outerDiameter: 0.055,
          innerDiameter: 0.051,
          isMotorMount: true,
          materialId: 'cardboard',
        },
        {
          id: 'fin-sust',
          name: 'Sustainer Fins',
          type: 'trapezoidfinset',
          finCount: 3,
          rootChord: 0.10,
          tipChord: 0.05,
          sweepLength: 0.04,
          span: 0.06,
          thickness: 0.003,
          crossSection: 'rounded',
          axialOffset: 0.50,
          materialId: 'plywood',
        },
        {
          id: 'chute-sust',
          name: 'Sustainer Chute',
          type: 'parachute',
          diameter: 0.6,
          cd: 0.8,
          mass: 0.03,
          axialOffset: 0.1,
          deployRole: 'main',
          materialId: 'cardboard',
        },
        {
          id: 'bt-boost',
          name: 'Booster Tube',
          type: 'bodytube',
          length: 0.35,
          outerDiameter: 0.055,
          innerDiameter: 0.051,
          isMotorMount: true,
          materialId: 'cardboard',
        },
        {
          id: 'fin-boost',
          name: 'Booster Fins',
          type: 'trapezoidfinset',
          finCount: 4,
          rootChord: 0.11,
          tipChord: 0.05,
          sweepLength: 0.05,
          span: 0.07,
          thickness: 0.003,
          crossSection: 'rounded',
          axialOffset: 0.24,
          materialId: 'plywood',
        },
      ],
      staging: {
        stages: [
          {
            name: 'Sustainer',
            componentIds: ['nc', 'bt-sust', 'fin-sust', 'chute-sust'],
            motor: sustainerMotor,
            ignitionDelayS: 0.5,
            separationDelayS: 0,
          },
          {
            name: 'Booster',
            componentIds: ['bt-boost', 'fin-boost'],
            ignitionDelayS: 0,
            separationDelayS: 0.2,
          },
        ],
      },
      launchSite: { altitudeM: 0 },
    };

    const stages = flightStagesOf(base, boosterMotor);
    const staged = await simulateStagedFlight(stages, { railLength: 1.8, railElevationDeg: 88, windSpeedSurface: 0 });
    const singleBooster = await simulateFlight(stages[0].vehicle, boosterMotor, { railLength: 1.8, railElevationDeg: 88, windSpeedSurface: 0 });
    expect(staged.apogeeAltitude).toBeGreaterThan(singleBooster.apogeeAltitude);
    expect(staged.events.some((e) => e.name === 'Stage 1 separation')).toBe(true);
    expect(staged.events.some((e) => e.name === 'Stage 2 ignition')).toBe(true);
  });
});
