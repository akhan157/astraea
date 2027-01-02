/**
 * Pure playback interpolation helpers for the 3D Flight Pose viewport.
 *
 * Telemetry samples from the 6-DOF engine may be spaced at 10–50 ms or decimated;
 * snapping to the nearest sample makes rocket pitch-over and descent look choppy.
 * `sampleTelemetryAt` performs shortest-arc quaternion SLERP and linear scalar
 * interpolation between bracketing samples so 60 fps playback and manual scrubbing
 * move smoothly without altering any recorded telemetry values.
 */
import type { RocketComponent } from '../../core/types';
import type { SixDofTelemetryPoint } from '../../sim/sixDofSimulator';
import type { FlightEvent, FlightRun } from '../data/contract';
import { displayFlightEvents } from '../data/adapter';
import type { CanopyAnimationState } from '../viewport/canopy';
import { autoSpeed, curveAt } from '../../frontends/flightline/motion';

export type Vec3 = [number, number, number];
export type FlightCameraMode = 'whole' | 'ride' | 'pad';
export type PlaybackSpeed = 'auto' | 1 | 4 | 10;

/** Monte Carlo landing spread in ENU metres from the pad. */
export interface FlightLandingSpread {
  points: { x: number; y: number }[];
  mean: { x: number; y: number };
  r90: number | null;
}

/** Smooth stair-stepping in slowly moving recorded positions for drawing only; numbers stay as recorded. */
function smoothFlightPath(path: Vec3[]): Vec3[] {
  return path.map((p, i) => {
    const k = Math.min(4, i, path.length - 1 - i);
    if (k === 0 || Math.hypot(path[i + k][0] - path[i - k][0], path[i + k][1] - path[i - k][1], path[i + k][2] - path[i - k][2]) > 6) return p;
    const near = path.slice(i - k, i + k + 1);
    return [0, 1, 2].map((a) => near.reduce((sum, q) => sum + q[a], 0) / near.length) as Vec3;
  });
}

export const PLAYBACK_SPEED_OPTIONS = ['auto', 1, 4, 10] as const;
export const DEFAULT_FULL_FLIGHT = true;

export const TRAJECTORY_PHASES = [
  { until: 'burnout', name: 'Powered', color: '#f2592b' },
  { until: 'apogee_drogue', name: 'Coasting', color: '#1f6fd1' },
  { until: 'main', name: 'Drogue', color: '#a04fd0' },
  { until: 'touchdown', name: 'Main', color: '#0a8f72' },
] as const;

export interface FlightPhaseLeg {
  name: string;
  color: string;
  points: Vec3[];
}

export interface ScrubberEventMarker {
  key: string;
  kind: FlightEvent['kind'];
  label: string;
  t: number;
  altitude: number;
  /** Normalized position [0, 1] along the current scrubber range. */
  frac: number;
  color: string;
  /** Seconds before the event to jump when clicking a jump pill (so inflation is visible). */
  lead: number;
}

export interface FlightTrajectoryOptions {
  railLength: number;
  railElevationDeg: number;
  railAzimuthDeg: number;
  windSpeedSurface: number;
  windAzimuthDeg: number;
}

export interface FlightTrajectoryData {
  /** Smoothed 3D trajectory positions in Three.js scene coords [east, up, -north]. */
  path: Vec3[];
  /** Curved projection of the trajectory onto the ground plane y = 0. */
  groundTrack: Vec3[];
  /** Phase-colored 3D trajectory segments. */
  legs: FlightPhaseLeg[];
  /** Bounding-box center of the framed flight volume. */
  center: Vec3;
  /** Points relative to `center` used to frame the whole flight in CameraFit. */
  hullPoints: { x: number; y: number; z: number }[];
  /** Peak altitude (m), clamped to >= 1. */
  top: number;
  /** Final recorded position in scene coords. */
  landing: Vec3;
  /** True when the flight terminated with a nominal touchdown (not timeout). */
  down: boolean;
  /** Launch rail tip in scene coords from pad origin [0, 0, 0]. */
  railTip: Vec3;
  /** Nice round ground range ring radii (m). */
  rings: number[];
  /** Downwind surface velocity vector in scene coords for smoke drift. */
  wind: Vec3;
  /** Deduplicated flight events for 3D path markers and scrubber tick marks. */
  marks: ScrubberEventMarker[];
}

/** Convert ENU meters { x: east, y: north, z: up } to Three.js scene coords [east, up, -north]. */
export const enuToScene = (p: { x: number; y: number; z: number }): Vec3 => [p.x, p.z, -p.y];

/** Nice 1-2-5 round step >= v for ground range rings. */
export function niceRangeStep(v: number): number {
  const safe = Math.max(1, Number.isFinite(v) ? v : 20);
  const exp = 10 ** Math.floor(Math.log10(safe));
  return [1, 2, 5, 10].map((k) => k * exp).find((k) => k >= safe) ?? 10 * exp;
}

/** Resolve active playback rate in sim-seconds per wall-second. */
export function effectivePlaybackSpeed(
  speed: PlaybackSpeed,
  events: readonly FlightEvent[],
  t: number,
  end: number,
): number {
  if (speed !== 'auto') return speed;
  return autoSpeed(events, t, Math.max(1e-3, end));
}

function eventMarkerColor(kind: FlightEvent['kind']): string {
  switch (kind) {
    case 'rail_exit': return '#eab308';
    case 'burnout':
    case 'stage_separation':
    case 'stage_ignition': return '#f2592b';
    case 'apogee_drogue': return '#a04fd0';
    case 'main': return '#0a8f72';
    case 'touchdown': return '#22c55e';
    default: return '#38bdf8';
  }
}

/** Smoothly sample 3D scene position along the trajectory path at playback time `t`. */
export function positionAtTime(times: readonly number[], path: readonly Vec3[], t: number): Vec3 {
  if (path.length === 0) return [0, 0, 0];
  if (path.length === 1 || times.length < 2) return path[0];
  return curveAt(times, path, t);
}

/** Build the complete 3D flight trajectory data for Classic 3D playback. */
export function buildFlightTrajectory(
  run: FlightRun,
  options: FlightTrajectoryOptions,
  components?: readonly RocketComponent[],
  spread?: FlightLandingSpread | null,
  endOverride?: number,
): FlightTrajectoryData | null {
  if (run.telemetry.length < 2) return null;

  const rawPath = run.telemetry.map((p) => enuToScene(p.position));
  const path = smoothFlightPath(rawPath);
  const groundTrack: Vec3[] = path.map((p) => [p[0], 0, p[2]]);

  let from = 0;
  const legs: FlightPhaseLeg[] = [];
  for (const phase of TRAJECTORY_PHASES) {
    const until = phase.until === 'touchdown'
      ? Infinity
      : run.events.find((e) => e.kind === phase.until)?.t;
    if (until === undefined || until <= from) continue;
    const pts = run.telemetry.flatMap((p, i) => (p.time >= from - 1e-9 && p.time <= until + 1e-9 ? [path[i]] : []));
    const join = legs.at(-1)?.points.at(-1);
    if (join) pts.unshift(join);
    if (pts.length > 1) legs.push({ name: phase.name, color: phase.color, points: pts });
    from = until;
  }
  if (legs.length === 0 && path.length > 1) {
    legs.push({ name: 'Flight', color: '#1f6fd1', points: path });
  }

  let minX = 0, maxX = 0, minY = 0, maxY = 0, minZ = 0, maxZ = 0;
  for (const p of path) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[2] > maxZ) maxZ = p[2];
  }
  if (spread) {
    for (const pt of spread.points) {
      const sx = pt.x;
      const sz = -pt.y;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sz < minZ) minZ = sz;
      if (sz > maxZ) maxZ = sz;
    }
  }

  const top = Math.max(1, maxY);
  const padMargin = top * 0.04;
  minX -= padMargin;
  maxX += padMargin;
  minY = Math.min(0, minY);
  minZ -= padMargin;
  maxZ += padMargin;

  const center: Vec3 = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];

  // Sample up to ~80 trajectory points plus pad, landing, and horizontal bounds relative to `center`
  // so CameraFit frames the true arc silhouette tightly without bloating the box corners.
  const stride = Math.max(1, Math.floor(path.length / 80));
  const hullPoints: { x: number; y: number; z: number }[] = [
    { x: -center[0], y: -center[1], z: -center[2] },
  ];
  for (let i = 0; i < path.length; i += stride) {
    const p = path[i];
    hullPoints.push({ x: p[0] - center[0], y: p[1] - center[1], z: p[2] - center[2] });
  }
  const landing = path[path.length - 1];
  hullPoints.push({ x: landing[0] - center[0], y: landing[1] - center[1], z: landing[2] - center[2] });
  hullPoints.push({ x: landing[0] - center[0], y: -center[1], z: landing[2] - center[2] });
  if (spread) {
    for (const pt of spread.points) {
      hullPoints.push({ x: pt.x - center[0], y: -center[1], z: -pt.y - center[2] });
    }
  }

  const el = (options.railElevationDeg * Math.PI) / 180;
  const az = (options.railAzimuthDeg * Math.PI) / 180;
  const railTip = enuToScene({
    x: Math.cos(el) * Math.sin(az) * options.railLength,
    y: Math.cos(el) * Math.cos(az) * options.railLength,
    z: Math.sin(el) * options.railLength,
  });

  const windTo = ((options.windAzimuthDeg + 180) * Math.PI) / 180;
  const wind = enuToScene({
    x: Math.sin(windTo) * options.windSpeedSurface,
    y: Math.cos(windTo) * options.windSpeedSurface,
    z: 0,
  });

  const step = niceRangeStep(Math.max(20, top * 0.2));
  const rings = [step, step * 2, step * 3];
  const down = run.terminationReason !== 'timeout' && run.events.some((e) => e.kind === 'touchdown');

  const end = endOverride ?? (run.series.t.at(-1) ?? run.telemetry[run.telemetry.length - 1].time);
  const safeEnd = Math.max(1e-6, end);
  const display = displayFlightEvents(run.events, components);
  const marks: ScrubberEventMarker[] = display
    .filter((e, i, arr) => arr.findIndex((o) => o.kind === e.kind) === i && !['ignition', 'liftoff'].includes(e.kind))
    .map((e) => ({
      key: `${e.kind}-${e.t.toFixed(3)}`,
      kind: e.kind,
      label: e.label,
      t: e.t,
      altitude: e.altitude,
      frac: Math.max(0, Math.min(1, e.t / safeEnd)),
      color: eventMarkerColor(e.kind),
      lead: e.kind === 'apogee_drogue' || e.kind === 'main' ? 0.25 : 0,
    }));

  return {
    path,
    groundTrack,
    legs,
    center,
    hullPoints,
    top,
    landing,
    down,
    railTip,
    rings,
    wind,
    marks,
  };
}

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
