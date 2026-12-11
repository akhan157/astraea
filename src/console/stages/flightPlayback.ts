/**
 * Pure playback interpolation helpers for the 3D Flight Pose viewport.
 *
 * Telemetry samples from the 6-DOF engine may be spaced at 10–50 ms or decimated;
 * snapping to the nearest sample makes rocket pitch-over and descent look choppy.
 * `sampleTelemetryAt` performs shortest-arc quaternion SLERP and linear scalar
 * interpolation between bracketing samples so 60 fps playback and manual scrubbing
 * move smoothly without altering any recorded telemetry values.
 */
import type { SixDofTelemetryPoint } from '../../sim/sixDofSimulator';
import type { FlightEvent } from '../data/contract';
import type { CanopyAnimationState } from '../viewport/canopy';

export interface QuaternionLike {
  w: number;
  x: number;
  y: number;
  z: number;
}

/** Shortest-arc spherical linear interpolation between two unit quaternions. */
export function slerpQuat(a: QuaternionLike, b: QuaternionLike, alpha: number): QuaternionLike {
  const t = Math.max(0, Math.min(1, alpha));
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;

  let dot = a.w * bw + a.x * bx + a.y * by + a.z * bz;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  let w: number;
  let x: number;
  let y: number;
  let z: number;

  if (dot > 0.9995) {
    w = a.w + t * (bw - a.w);
    x = a.x + t * (bx - a.x);
    y = a.y + t * (by - a.y);
    z = a.z + t * (bz - a.z);
  } else {
    const theta0 = Math.acos(Math.min(1, dot));
    const sinTheta0 = Math.sin(theta0);
    const theta = theta0 * t;
    const s0 = Math.sin(theta0 - theta) / sinTheta0;
    const s1 = Math.sin(theta) / sinTheta0;
    w = s0 * a.w + s1 * bw;
    x = s0 * a.x + s1 * bx;
    y = s0 * a.y + s1 * by;
    z = s0 * a.z + s1 * bz;
  }

  const invLen = 1 / (Math.hypot(w, x, y, z) || 1);
  return { w: w * invLen, x: x * invLen, y: y * invLen, z: z * invLen };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Smoothly sample telemetry at playback time `t` by slerping quaternion `q`
 * and linearly interpolating scalar channels between bracketing samples.
 */
export function sampleTelemetryAt(
  telemetry: readonly SixDofTelemetryPoint[],
  times: readonly number[],
  t: number,
): SixDofTelemetryPoint | undefined {
  const n = Math.min(telemetry.length, times.length);
  if (n === 0) return undefined;
  if (n === 1 || !Number.isFinite(t) || t <= times[0]) return telemetry[0];
  if (t >= times[n - 1]) return telemetry[n - 1];

  let low = 0;
  let high = n - 1;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (times[mid] <= t) low = mid;
    else high = mid;
  }

  const t0 = times[low];
  const t1 = times[high];
  const span = t1 - t0;
  if (span <= 1e-9) return telemetry[low];
  const alpha = Math.max(0, Math.min(1, (t - t0) / span));
  if (alpha <= 1e-6) return telemetry[low];
  if (alpha >= 1 - 1e-6) return telemetry[high];

  const a = telemetry[low];
  const b = telemetry[high];
  return {
    ...a,
    time: lerp(a.time, b.time, alpha),
    position: {
      x: lerp(a.position.x, b.position.x, alpha),
      y: lerp(a.position.y, b.position.y, alpha),
      z: lerp(a.position.z, b.position.z, alpha),
    },
    velocity: {
      x: lerp(a.velocity.x, b.velocity.x, alpha),
      y: lerp(a.velocity.y, b.velocity.y, alpha),
      z: lerp(a.velocity.z, b.velocity.z, alpha),
    },
    speed: lerp(a.speed, b.speed, alpha),
    mach: lerp(a.mach, b.mach, alpha),
    altitude: lerp(a.altitude, b.altitude, alpha),
    acceleration: lerp(a.acceleration, b.acceleration, alpha),
    angularVelocity: {
      p: lerp(a.angularVelocity.p, b.angularVelocity.p, alpha),
      q: lerp(a.angularVelocity.q, b.angularVelocity.q, alpha),
      r: lerp(a.angularVelocity.r, b.angularVelocity.r, alpha),
    },
    angleOfAttackDeg: lerp(a.angleOfAttackDeg, b.angleOfAttackDeg, alpha),
    q: slerpQuat(a.q, b.q, alpha),
    pitchDeg: lerp(a.pitchDeg, b.pitchDeg, alpha),
    rollDeg: lerp(a.rollDeg, b.rollDeg, alpha),
    yawDeg: lerp(a.yawDeg, b.yawDeg, alpha),
    drag: lerp(a.drag, b.drag, alpha),
    thrust: lerp(a.thrust, b.thrust, alpha),
    mass: lerp(a.mass, b.mass, alpha),
    dynamicPressure: lerp(a.dynamicPressure, b.dynamicPressure, alpha),
  };
}

export interface PlumeState {
  /** Normalized thrust intensity 0..1 (strictly 0 when thrust <= 0). */
  intensity: number;
  /** Deterministic high-frequency flicker multiplier (~0.92..1.08) from playback time. */
  flicker: number;
}

/**
 * Exhaust plume intensity derived strictly from recorded motor thrust at the
 * scrubbed time. Returns `null` whenever motor thrust is zero or unavailable.
 */
export function plumeStateAt(
  point: Pick<SixDofTelemetryPoint, 'time' | 'thrust'> | undefined,
  peakThrustN: number,
): PlumeState | null {
  if (!point || !Number.isFinite(point.thrust) || point.thrust <= 0.25 || peakThrustN <= 0) {
    return null;
  }
  const ratio = Math.max(0, Math.min(1, point.thrust / peakThrustN));
  // Square-root compression keeps tail-off visible down to low thrust without exaggerating peak.
  const intensity = Math.sqrt(ratio);
  const flicker = 1 + 0.06 * Math.sin(point.time * 47.0) + 0.03 * Math.cos(point.time * 79.0);
  return { intensity, flicker };
}

export interface FlightPhaseBadge {
  label: string;
  tone: 'accent' | 'burn' | 'chute' | 'ok' | 'muted';
}

/** Concise flight-phase badge for the pose readout, driven only by recorded events & telemetry. */
export function flightPhaseLabel(
  point: Pick<SixDofTelemetryPoint, 'time' | 'thrust'> | undefined,
  events: readonly FlightEvent[],
  canopy: CanopyAnimationState | null,
): FlightPhaseBadge | null {
  if (!point) return null;
  const touchdown = events.find((e) => e.kind === 'touchdown');
  if (touchdown !== undefined && point.time >= touchdown.t - 0.01) {
    return { label: 'Touchdown', tone: 'ok' };
  }
  if (canopy) {
    const roleLabel = canopy.role === 'main' ? 'Main' : 'Drogue';
    if (canopy.phase === 'ejection') return { label: `${roleLabel} ejection`, tone: 'chute' };
    if (canopy.phase === 'line-stretch') return { label: `${roleLabel} line stretch`, tone: 'chute' };
    if (canopy.phase === 'inflating') return { label: `${roleLabel} inflating`, tone: 'chute' };
    return { label: `Under ${canopy.role}`, tone: 'chute' };
  }
  const railExit = events.find((e) => e.kind === 'rail_exit');
  if (railExit !== undefined && point.time < railExit.t) {
    return point.thrust > 0.25 ? { label: 'Rail ascent', tone: 'burn' } : { label: 'On rail', tone: 'muted' };
  }
  if (point.thrust > 0.25) {
    return { label: 'Powered ascent', tone: 'burn' };
  }
  const apogee = events.find((e) => e.kind === 'apogee_drogue');
  if (apogee !== undefined && point.time >= apogee.t) {
    return { label: 'Descent', tone: 'muted' };
  }
  return { label: 'Coast', tone: 'accent' };
}
