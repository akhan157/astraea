/**
 * Wave 2 — Automated recovery descent, dual-deploy phase separation, layered
 * upper-air wind drift, and Monte Carlo dispersion regression benchmark on the
 * shipped WebAssembly 6-DOF engine.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CERTIFIED_MOTORS } from '../../propulsion/motorDatabase';
import { PRESET_ESTES_ALPHA } from '../../state/presets';
import { parseOrkFileWithReport } from '../../formats/orkParser';
import { resolveRecoveryChutes } from '../../sim/parachuteRoles';
import { simulateFlight, runEnsembleClassified } from '../../tauri/bridge';
import { backcastTouchdown } from '../../evidence/gpsTrack';
import { RECOMMENDED_ENGINEERING_SIGMAS } from '../../application/workspace';
import { instantiateEngine, type EngineInstance } from '../../engine/core';
import { setTestEngine, type EngineInvoke } from '../../engine/index';
import type { ParachuteComponent, RocketVehicle } from '../../core/types';

let engine: EngineInstance;

beforeAll(async () => {
  const wasmPath = fileURLToPath(new URL('../../engine/astraea_engine.wasm', import.meta.url));
  engine = await instantiateEngine(readFileSync(wasmPath));
  setTestEngine((async (cmd: string, args?: Record<string, unknown>) => engine.call(cmd, args)) as EngineInvoke);
});
afterAll(() => setTestEngine(null));

/** OLS vertical descent speed (-dz/dt, positive downward) over a telemetry slice. */
function meanDescentRate(telemetry: ReadonlyArray<{ time: number; altitude: number }>, hiM: number, loM: number): number {
  let apIdx = 0;
  for (let i = 1; i < telemetry.length; i++) if (telemetry[i].altitude > telemetry[apIdx].altitude) apIdx = i;
  const pts = telemetry.slice(apIdx).filter((p) => p.altitude <= hiM && p.altitude >= loM);
  expect(pts.length).toBeGreaterThanOrEqual(4);
  const n = pts.length;
  const mt = pts.reduce((a, p) => a + p.time, 0) / n;
  const mz = pts.reduce((a, p) => a + p.altitude, 0) / n;
  const denom = pts.reduce((a, p) => a + (p.time - mt) ** 2, 0);
  return -pts.reduce((a, p) => a + (p.time - mt) * (p.altitude - mz), 0) / denom;
}

const DUAL_DEPLOY_ORK_XML = `<?xml version="1.0" encoding="utf-8"?>
<openrocket version="1.9">
  <rocket>
    <name>Wave2 Dual-Deploy Reference</name>
    <subcomponents>
      <stage>
        <name>Sustainer</name>
        <subcomponents>
          <nosecone>
            <name>Ogive Nose</name>
            <shape>ogive</shape>
            <length>0.30</length>
            <aftradius>0.029</aftradius>
            <thickness>0.002</thickness>
            <overridemass>0.14</overridemass>
          </nosecone>
          <bodytube>
            <name>Upper Payload Tube</name>
            <length>0.40</length>
            <radius>0.029</radius>
            <thickness>0.002</thickness>
            <overridemass>0.18</overridemass>
            <subcomponents>
              <parachute>
                <name>Main 45in</name>
                <overridecg>0.0</overridecg>
                <diameter>1.143</diameter>
                <cd>0.75</cd>
                <overridemass>0.12</overridemass>
                <deployevent>altitude</deployevent>
                <deployaltitude>200.0</deployaltitude>
              </parachute>
            </subcomponents>
          </bodytube>
          <bodytube>
            <name>Lower Booster Tube</name>
            <length>0.80</length>
            <radius>0.029</radius>
            <thickness>0.002</thickness>
            <overridemass>0.40</overridemass>
            <subcomponents>
              <parachute>
                <name>Drogue 12in</name>
                <overridecg>0.0</overridecg>
                <diameter>0.3048</diameter>
                <cd>0.75</cd>
                <overridemass>0.03</overridemass>
                <deployevent>apogee</deployevent>
              </parachute>
              <trapezoidfinset>
                <name>Fins</name>
                <fincount>3</fincount>
                <rootchord>0.16</rootchord>
                <tipchord>0.06</tipchord>
                <height>0.08</height>
                <sweeplength>0.06</sweeplength>
                <thickness>0.0025</thickness>
                <overridemass>0.13</overridemass>
              </trapezoidfinset>
            </subcomponents>
          </bodytube>
        </subcomponents>
      </stage>
    </subcomponents>
  </rocket>
</openrocket>`;

describe('Wave 2 recovery descent, phase separation, and wind drift benchmark', { timeout: 60_000 }, () => {
  it('matches analytical terminal descent speed and density-altitude scaling on single-deploy canopy', async () => {
    const motor = CERTIFIED_MOTORS.estes_c6;
    const chute = PRESET_ESTES_ALPHA.components.find((c): c is ParachuteComponent => c.type === 'parachute')!;
    const sea = await simulateFlight(
      { ...PRESET_ESTES_ALPHA, launchSite: { altitudeM: 0 } },
      motor,
      { launchAltitudeASL: 0, railLength: 1.0, railElevationDeg: 89, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 },
    );
    const high = await simulateFlight(
      { ...PRESET_ESTES_ALPHA, launchSite: { altitudeM: 1500 } },
      motor,
      { launchAltitudeASL: 1500, railLength: 1.0, railElevationDeg: 89, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 },
    );
    expect(sea.terminationReason).toBe('touchdown');
    expect(high.terminationReason).toBe('touchdown');
    const vSea = meanDescentRate(sea.telemetry, sea.apogeeAltitude * 0.7, 20);
    const vHigh = meanDescentRate(high.telemetry, high.apogeeAltitude * 0.7, 20);
    // Dry + burnt casing mass at landing: verify analytical sqrt(2*m*g / (rho*Cd*A)) within 3%
    const dryPlusCasingKg = sea.telemetry[sea.telemetry.length - 1].mass;
    const area = Math.PI * (chute.diameter / 2) ** 2;
    const rhoSea = 1.225;
    const rho1500 = 1.0581;
    const expectedSea = Math.sqrt((2 * dryPlusCasingKg * 9.80665) / (rhoSea * chute.cd * area));
    expect(Math.abs(vSea - expectedSea) / expectedSea).toBeLessThan(0.03);
    // Density-altitude scaling: v_high / v_sea ≈ sqrt(rhoSea / rho1500) ≈ 1.076
    const expectedRatio = Math.sqrt(rhoSea / rho1500);
    expect(Math.abs(vHigh / vSea - expectedRatio) / expectedRatio).toBeLessThan(0.02);
  });

  it('preserves forward-listed main and aft-listed drogue roles from .ork with <overridecg> and separates drogue vs main phases', async () => {
    const { vehicle: imported } = await parseOrkFileWithReport(new TextEncoder().encode(DUAL_DEPLOY_ORK_XML));
    const resolved = resolveRecoveryChutes(imported.components);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.drogue?.name).toBe('Drogue 12in');
    expect(resolved.main?.name).toBe('Main 45in');

    const motor = CERTIFIED_MOTORS.cesaroni_i205;
    const lastTubeIdx = imported.components.map((c) => c.type).lastIndexOf('bodytube');
    const vehicle: RocketVehicle = {
      ...imported,
      launchSite: { altitudeM: 870 },
      components: imported.components.map((c, i) => (i === lastTubeIdx && c.type === 'bodytube'
        ? { ...c, isMotorMount: true, assignedMotorId: motor.id }
        : c)),
    };
    const res = await simulateFlight(vehicle, motor, {
      launchAltitudeASL: 870,
      railLength: 2.44,
      railElevationDeg: 88,
      railAzimuthDeg: 0,
      windSpeedSurface: 0,
      windAzimuthDeg: 0,
      mainDeployAltitudeAGL: 200,
    });
    expect(res.terminationReason).toBe('touchdown');
    expect(res.apogeeAltitude).toBeGreaterThan(600);
    const vDrogue = meanDescentRate(res.telemetry, res.apogeeAltitude - 80, 260);
    const vMain = meanDescentRate(res.telemetry, 160, 20);
    // Drogue descends much faster than main (~17-22 m/s with 2.2 Wave 1 tumbling-airframe drag vs ~6 m/s); swapped chutes would invert this.
    expect(vDrogue).toBeGreaterThan(15);
    expect(vMain).toBeLessThan(8);
    expect(vDrogue / vMain).toBeGreaterThan(2.5);
    expect(Math.abs(res.landingVelocity - vMain)).toBeLessThan(1.0);
  });

  it('tracks layered upper-air wind direction accurately and produces finite monotonic Monte Carlo rings', async () => {
    const motor = CERTIFIED_MOTORS.estes_c6;
    // Pure wind FROM 270 deg (west) blows rocket TOWARDS +X (east); zero north-south wind.
    const westWindTable: [number, number, number][] = [
      [0, 4.0, 270],
      [200, 6.0, 270],
      [600, 8.0, 270],
    ];
    const opts = {
      launchAltitudeASL: 0,
      railLength: 1.0,
      railElevationDeg: 89,
      railAzimuthDeg: 270,
      windSpeedSurface: 4.0,
      windAzimuthDeg: 270,
      windTable: westWindTable,
      mainDeployAltitudeAGL: 150,
    };
    const nom = await simulateFlight({ ...PRESET_ESTES_ALPHA, launchSite: { altitudeM: 0 } }, motor, opts);
    const td = nom.telemetry[nom.telemetry.length - 1].position;
    expect(td.x).toBeGreaterThan(80);
    expect(Math.abs(td.y)).toBeLessThan(Math.abs(td.x) * 0.15);

    // Adding an upper-air crosswind layer (wind FROM 180° = south → blows NORTH, +Y) must shift
    // landing significantly northward relative to the uniform west-wind profile.
    const shearedWindTable: [number, number, number][] = [
      [0, 4.0, 270],
      [80, 6.0, 180],
      [600, 8.0, 180],
    ];
    const sheared = await simulateFlight({ ...PRESET_ESTES_ALPHA, launchSite: { altitudeM: 0 } }, motor, {
      ...opts,
      windTable: shearedWindTable,
    });
    const tdSheared = sheared.telemetry[sheared.telemetry.length - 1].position;
    expect(tdSheared.y - td.y).toBeGreaterThan(80);

    const sigmas = {
      windAzimuthDegSigma: 10,
      railAngleDegSigma: 1,
      impulsePctSigma: 5,
      ...Object.fromEntries(Object.entries(RECOMMENDED_ENGINEERING_SIGMAS).map(([k, v]) => [k, v.value])),
    };
    const ens = await runEnsembleClassified(
      { vehicle: { ...PRESET_ESTES_ALPHA, launchSite: { altitudeM: 0 } }, motor, options: opts },
      sigmas,
      25,
      20260927,
      'per-run-v2',
    );
    expect(ens.statisticsAvailable).toBe(true);
    expect(ens.statistics).not.toBeNull();
    expect(ens.counts.computationalFailure).toBe(0);
    const stats = ens.statistics!;
    expect(Number.isFinite(stats.containmentRadii.r50)).toBe(true);
    expect(Number.isFinite(stats.containmentRadii.r90)).toBe(true);
    expect(Number.isFinite(stats.containmentRadii.r99)).toBe(true);
    expect(stats.containmentRadii.r50).toBeGreaterThan(0);
    expect(stats.containmentRadii.r90).toBeGreaterThanOrEqual(stats.containmentRadii.r50);
    expect(stats.containmentRadii.r99).toBeGreaterThanOrEqual(stats.containmentRadii.r90);
    const bc = backcastTouchdown({ x: td.x, y: td.y, timeS: nom.flightDuration, altM: 0 }, stats);
    expect(bc.distanceFromMeanM).toBeLessThan(stats.containmentRadii.r90);
  });

  it('honors effective-Cd scaling for slow-descent canopy sensitivity diagnostics', async () => {
    const motor = CERTIFIED_MOTORS.estes_c6;
    const base = await simulateFlight(
      { ...PRESET_ESTES_ALPHA, launchSite: { altitudeM: 0 } },
      motor,
      { launchAltitudeASL: 0, railLength: 1.0, railElevationDeg: 89, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 },
    );
    const reducedVehicle: RocketVehicle = {
      ...PRESET_ESTES_ALPHA,
      launchSite: { altitudeM: 0 },
      components: PRESET_ESTES_ALPHA.components.map((c) => (c.type === 'parachute' ? { ...c, cd: c.cd * 0.5 } : c)),
    };
    const fast = await simulateFlight(
      reducedVehicle,
      motor,
      { launchAltitudeASL: 0, railLength: 1.0, railElevationDeg: 89, railAzimuthDeg: 0, windSpeedSurface: 0, windAzimuthDeg: 0, mainDeployAltitudeAGL: 150 },
    );
    const vBase = meanDescentRate(base.telemetry, base.apogeeAltitude * 0.7, 20);
    const vFast = meanDescentRate(fast.telemetry, fast.apogeeAltitude * 0.7, 20);
    // Halving effective Cd must increase terminal velocity by sqrt(2) ≈ 1.414
    expect(vFast / vBase).toBeCloseTo(Math.SQRT2, 1);
  });
});
