import { describe, expect, it } from 'vitest';
import type { SixDofTelemetryPoint } from '../../sim/sixDofSimulator';
import type { FlightEvent } from '../data/contract';
import { canopyStateAt } from '../viewport/canopy';
import { flightPhaseLabel, plumeStateAt, sampleTelemetryAt, slerpQuat } from './flightPlayback';

const pt = (overrides: Partial<SixDofTelemetryPoint> = {}): SixDofTelemetryPoint => ({
  time: 0,
  position: { x: 0, y: 0, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
  speed: 0,
  mach: 0,
  altitude: 0,
  acceleration: 0,
  angularVelocity: { p: 0, q: 0, r: 0 },
  angleOfAttackDeg: 0,
  q: { w: 1, x: 0, y: 0, z: 0 },
  pitchDeg: 90,
  rollDeg: 0,
  yawDeg: 0,
  drag: 0,
  thrust: 0,
  mass: 1,
  dynamicPressure: 0,
  ...overrides,
});

describe('slerpQuat', () => {
  it('interpolates shortest arc and stays unit length even across opposite-sign antipodal quaternions', () => {
    const a = { w: 1, x: 0, y: 0, z: 0 };
    // 90 deg rotation around Z, negated (same physical orientation, opposite hemisphere)
    const angle = Math.PI / 2;
    const b = { w: -Math.cos(angle / 2), x: 0, y: 0, z: -Math.sin(angle / 2) };
    const mid = slerpQuat(a, b, 0.5);
    expect(Math.hypot(mid.w, mid.x, mid.y, mid.z)).toBeCloseTo(1, 9);
    // Halfway should be 45 deg around Z
    expect(Math.abs(mid.w)).toBeCloseTo(Math.cos(Math.PI / 8), 6);
    expect(Math.abs(mid.z)).toBeCloseTo(Math.sin(Math.PI / 8), 6);
  });
});

describe('sampleTelemetryAt', () => {
  const telemetry = [
    pt({ time: 0, altitude: 0, speed: 0, thrust: 200, q: { w: 1, x: 0, y: 0, z: 0 } }),
    pt({ time: 1, altitude: 100, speed: 120, thrust: 100, q: { w: Math.SQRT1_2, x: 0, y: Math.SQRT1_2, z: 0 } }),
  ];
  const times = [0, 1];

  it('interpolates scalars and slerps attitude smoothly between samples', () => {
    const mid = sampleTelemetryAt(telemetry, times, 0.5)!;
    expect(mid.time).toBeCloseTo(0.5, 9);
    expect(mid.altitude).toBeCloseTo(50, 9);
    expect(mid.speed).toBeCloseTo(60, 9);
    expect(mid.thrust).toBeCloseTo(150, 9);
    expect(Math.hypot(mid.q.w, mid.q.x, mid.q.y, mid.q.z)).toBeCloseTo(1, 9);
    expect(mid.q.y).toBeCloseTo(Math.sin(Math.PI / 8), 6);
  });

  it('clamps cleanly to endpoints and returns undefined for empty telemetry', () => {
    expect(sampleTelemetryAt([], [], 0.5)).toBeUndefined();
    expect(sampleTelemetryAt(telemetry, times, -1)?.time).toBe(0);
    expect(sampleTelemetryAt(telemetry, times, 5)?.time).toBe(1);
  });
});

describe('plumeStateAt', () => {
  it('returns null when thrust is zero or unavailable and scales smoothly with real thrust', () => {
    expect(plumeStateAt(undefined, 200)).toBeNull();
    expect(plumeStateAt(pt({ thrust: 0 }), 200)).toBeNull();
    expect(plumeStateAt(pt({ thrust: 200 }), 0)).toBeNull();
    const full = plumeStateAt(pt({ time: 0.5, thrust: 200 }), 200)!;
    const quarter = plumeStateAt(pt({ time: 0.5, thrust: 50 }), 200)!;
    expect(full.intensity).toBeCloseTo(1, 6);
    expect(quarter.intensity).toBeCloseTo(0.5, 6);
    expect(full.flicker).toBeGreaterThan(0.85);
    expect(full.flicker).toBeLessThan(1.15);
  });
});

describe('flightPhaseLabel', () => {
  const events: FlightEvent[] = [
    { kind: 'rail_exit', t: 0.4, label: 'Rail exit', altitude: 2, velocity: 25 },
    { kind: 'burnout', t: 2.2, label: 'Burnout', altitude: 180, velocity: 150 },
    { kind: 'apogee_drogue', t: 12, label: 'Drogue', altitude: 550, velocity: 2 },
    { kind: 'main', t: 30, label: 'Main', altitude: 240, velocity: 18 },
    { kind: 'touchdown', t: 70, label: 'Touchdown', altitude: 0, velocity: 5 },
  ];
  const parts = [
    { id: 't', name: 'T', type: 'bodytube' as const, length: 1, outerDiameter: 0.1, innerDiameter: 0.097, materialId: 'cardboard' },
    { id: 'd', name: 'Drogue', type: 'parachute' as const, diameter: 0.5, cd: 1, mass: 0.05, axialOffset: 0.1, materialId: 'cardboard', deployRole: 'drogue' as const },
    { id: 'm', name: 'Main', type: 'parachute' as const, diameter: 2.0, cd: 1, mass: 0.2, axialOffset: 0.2, materialId: 'cardboard', deployRole: 'main' as const },
  ];

  it('tracks on-rail, burn, coast, staged parachute deployment, and touchdown', () => {
    expect(flightPhaseLabel(pt({ time: 0.1, thrust: 150 }), events, null)?.label).toBe('Rail ascent');
    expect(flightPhaseLabel(pt({ time: 1.0, thrust: 150 }), events, null)?.label).toBe('Powered ascent');
    expect(flightPhaseLabel(pt({ time: 5.0, thrust: 0 }), events, null)?.label).toBe('Coast');
    expect(flightPhaseLabel(pt({ time: 12.02 }), events, canopyStateAt(events, 12.02, parts))?.label).toBe('Drogue ejection');
    expect(flightPhaseLabel(pt({ time: 12.5 }), events, canopyStateAt(events, 12.5, parts))?.label).toBe('Drogue inflating');
    expect(flightPhaseLabel(pt({ time: 15.0 }), events, canopyStateAt(events, 15.0, parts))?.label).toBe('Under drogue');
    expect(flightPhaseLabel(pt({ time: 30.6 }), events, canopyStateAt(events, 30.6, parts))?.label).toBe('Main inflating');
    expect(flightPhaseLabel(pt({ time: 35.0 }), events, canopyStateAt(events, 35.0, parts))?.label).toBe('Under main');
    expect(flightPhaseLabel(pt({ time: 70.0 }), events, canopyStateAt(events, 70.0, parts))?.label).toBe('Touchdown');
  });
});
