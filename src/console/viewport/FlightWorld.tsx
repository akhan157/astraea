/**
 * Rich 3D flight playback world rendered inside Classic's shared `Viewport`
 * renderer (zero extra WebGL contexts).
 *
 * Reuses Flightline's battle-tested Sky, Flame, Smoke, airframe breakup/hang
 * physics, and Classic's multi-gore scalloped `CanopyModel` so Classic Flight
 * 3D playback shows the full flight: sky & horizon, mown textured field,
 * launch pad & inclined rail, range rings & North compass, phase-colored 3D
 * trajectory trail, curved ground track + drift vector, clickable 3D event
 * markers, motor exhaust flame & drifting smoke, airframe separation on shock
 * cords, and scaled drogue/main recovery canopies.
 */
import { memo, useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import type { FlightRun } from '../data/contract';
import type { Design } from '../design';
import type { LayoutSnapshot } from './layout';
import type { Bounds } from './appearance';
import { attitudeToThree, motorAftStation, VehicleModel } from './Vehicle3D';
import { CanopyModel } from './FlightEffects';
import { canopyStateAt } from './canopy';
import type { ThemeMode, Units } from '../../state/session';
import { Flame, HAZE, Sky, Smoke, type Puff } from '../../frontends/flightline/effects';
import { arrange, breakupOf, cordsFor, mix, restPose, type Piece } from '../../frontends/flightline/hang';
import { curveAt, ease } from '../../frontends/flightline/motion';
import {
  plumeStateAt,
  positionAtTime,
  sampleTelemetryAt,
  type FlightCameraMode,
  type FlightLandingSpread,
  type FlightTrajectoryData,
  type Vec3,
} from '../stages/flightPlayback';
import { show } from '../kit/units';

const UP = new THREE.Vector3(0, 1, 0);
const CIRCLE: Vec3[] = Array.from({ length: 97 }, (_, i) => [
  Math.cos((i / 48) * Math.PI),
  0,
  Math.sin((i / 48) * Math.PI),
]);
const FIELD_NOISE = `
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }`;

export interface FlightViewportProps {
  run: FlightRun;
  design: Design;
  trajectory: FlightTrajectoryData;
  time: number;
  /** Touchdown ground-settling progress [0..1] after landing. */
  rest: number;
  cameraMode: FlightCameraMode;
  spread?: FlightLandingSpread | null;
  units: Units;
  onJumpToEvent: (t: number) => void;
}

/**
 * Multi-scale procedural mown field with horizon haze. Supports an XZ world
 * offset so Ride-along mode keeps the ground centered below the camera while
 * terrain patches scroll smoothly underneath the drifting rocket.
 */
function GroundField({ haze, y, offsetX, offsetZ }: { haze: number; y: number; offsetX: number; offsetZ: number }) {
  const material = useMemo(() => new THREE.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    uniforms: {
      haze: { value: haze },
      offset: { value: new THREE.Vector2(offsetX, offsetZ) },
    },
    vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position,1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `varying vec3 w; uniform float haze; uniform vec2 offset; ${FIELD_NOISE}
      float layer(vec2 xz, float size){ float px = fwidth(xz.x/size)+fwidth(xz.y/size); return (noise(xz/size)-.5) * (1.-smoothstep(.25,.9,px)); }
      void main(){ float far = length(w - cameraPosition); vec2 xz = w.xz + offset;
        float n = layer(xz, 900.)*.9 + layer(xz, 210.)*.7 + layer(xz, 47.)*.6 + layer(xz, 9.)*.45 + layer(xz, 1.7)*.35 + layer(xz, .25)*.3;
        vec3 c = mix(vec3(.43,.49,.31), vec3(.66,.66,.46), clamp(.5+n*.55,0.,1.));
        gl_FragColor = vec4(mix(c, vec3(.859,.902,.910), 1.-exp(-pow(far/haze,1.4))), 1.); }`,
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  material.uniforms.haze.value = haze;
  material.uniforms.offset.value.set(offsetX, offsetZ);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh position={[0, y, 0]} material={material} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-10} frustumCulled={false}>
      <circleGeometry args={[haze * 8, 96]} />
    </mesh>
  );
}

const NO_LOOK = {};

const PieceModel = memo(function PieceModel({
  piece,
  snapshot,
  motor,
}: {
  piece: Piece;
  snapshot: LayoutSnapshot;
  motor: Parameters<typeof VehicleModel>[0]['motor'];
}) {
  const vehicle = useMemo(
    () => ({ ...snapshot.vehicle, components: snapshot.vehicle.components.filter((c) => piece.ids.has(c.id)) }),
    [snapshot, piece],
  );
  const L = snapshot.layout.length;
  return (
    <group position={[0, (piece.from + piece.to) / 2 - L, 0]}>
      <VehicleModel vehicle={vehicle} layout={snapshot.layout} motor={motor} look={NO_LOOK} />
    </group>
  );
});

/** Concrete pad apron, blast deflector plate, and inclined steel launch rail at [0, 0, 0]. */
const LaunchPad = memo(function LaunchPad({ railTip, radius, whole }: { railTip: Vec3; radius: number; whole: boolean }) {
  const padRadius = Math.max(0.85, Math.min(4.0, radius * 14));
  const blastRadius = padRadius * 0.28;
  return (
    <group>
      <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={0}>
        <circleGeometry args={[padRadius, 36]} />
        <meshStandardMaterial color="#8f948e" roughness={0.92} metalness={0.04} />
      </mesh>
      <mesh position={[0, 0.028, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <ringGeometry args={[padRadius * 0.88, padRadius, 36]} />
        <meshBasicMaterial color="#475049" side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <circleGeometry args={[blastRadius, 24]} />
        <meshStandardMaterial color="#3c434a" roughness={0.5} metalness={0.55} />
      </mesh>
      <Line points={[[0, 0.04, 0], railTip]} color="#2b3238" lineWidth={whole ? 2.4 : 4.2} renderOrder={2} />
    </group>
  );
});

const RangeRings = memo(function RangeRings({ rings }: { rings: readonly number[] }) {
  const lines = useMemo(
    () => rings.map((r) => CIRCLE.map(([x, , z]): Vec3 => [x * r, 0.06, z * r])),
    [rings],
  );
  const northLen = rings[1] ?? 100;
  return (
    <group>
      {lines.map((pts, i) => (
        <Line key={rings[i]} points={pts} color="#4d5743" lineWidth={1.1} transparent opacity={0.52} renderOrder={1} depthWrite={false} />
      ))}
      <Line points={[[0, 0.07, 0], [0, 0.07, -northLen]]} color="#4d5743" lineWidth={1} dashed dashSize={Math.max(4, northLen * 0.04)} gapSize={Math.max(4, northLen * 0.04)} transparent opacity={0.42} renderOrder={1} depthWrite={false} />
    </group>
  );
});

function SpreadDots({ points }: { points: readonly { x: number; y: number }[] }) {
  const geo = useMemo(
    () => new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(p.x, 0.4, -p.y))),
    [points],
  );
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <points geometry={geo} frustumCulled={false} renderOrder={4}>
      <pointsMaterial color="#d3261b" size={6} sizeAttenuation={false} transparent opacity={0.85} toneMapped={false} depthTest={false} />
    </points>
  );
}

/** Keeps near/far clip planes crisp across both close-up rocket views and km-scale horizons. */
function FlightClipPlane({ top, ride }: { top: number; ride: boolean }) {
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3 } | null;
  useFrame(({ camera }) => {
    const c = camera as THREE.PerspectiveCamera;
    const d = controls ? c.position.distanceTo(controls.target) : c.position.length();
    const near = ride ? Math.max(0.01, Math.min(0.5, d / 80)) : Math.max(0.05, d / 80);
    const far = Math.max(60_000, top * 35, d * 250);
    if (Math.abs(near / c.near - 1) > 0.05 || Math.abs(far / c.far - 1) > 0.05) {
      c.near = near;
      c.far = far;
      c.updateProjectionMatrix();
    }
  }, -1);
  return null;
}

/** Ground observer beside the launch pad tracking the rocket with an auto-zoom telephoto lens. */
function FromThePadCamera({ look, top, size, baseFov }: { look: Vec3; top: number; size: number; baseFov: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean; target: THREE.Vector3 } | null;
  const invalidate = useThree((s) => s.invalidate);
  const away = Math.max(25, Math.min(300, top * 0.12));
  const lookVec = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    if (!controls) return;
    controls.enabled = false;
    return () => {
      controls.enabled = true;
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
      invalidate();
    };
  }, [camera, controls, baseFov, invalidate]);

  useEffect(() => { invalidate(); }, [look[0], look[1], look[2], invalidate]);

  useFrame(() => {
    const x = away * 0.72;
    const z = away * 0.7;
    camera.position.set(x, 1.8, z);
    lookVec.set(look[0], look[1], look[2]);
    camera.lookAt(lookVec);
    controls?.target.copy(lookVec);
    const far = Math.max(1, camera.position.distanceTo(lookVec));
    const fov = Math.max(1.2, Math.min(48, (2 * Math.atan((Math.max(1, size) * 1.6) / far) * 180) / Math.PI));
    if (Math.abs(fov - camera.fov) > 1e-3) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }, -2);

  return null;
}

interface OverlayPinSpec {
  id: string;
  at: Vec3;
  rank: number;
  kind: 'now' | 'event' | 'ring';
  label?: string;
  detail?: string;
  eventTime?: number;
}

/**
 * Projects 3D world pins (live rocket position beacon, clickable event labels,
 * ground range rings, and North) onto the DOM pin host inside `Viewport` with
 * collision avoidance. Zero React re-renders per frame.
 */
function FlightOverlayDriver({
  host,
  pins,
  rocketAt,
  rocketSize,
  onJumpToEvent,
}: {
  host: RefObject<HTMLDivElement | null>;
  pins: readonly OverlayPinSpec[];
  rocketAt: Vec3;
  rocketSize: number;
  onJumpToEvent: (t: number) => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const jumpRef = useRef(onJumpToEvent);
  jumpRef.current = onJumpToEvent;
  const domMap = useRef<Map<string, HTMLElement>>(new Map());
  const tmp = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const map = domMap.current;
    const activeIds = new Set(pins.map((p) => p.id));
    for (const [id, el] of map) {
      if (!activeIds.has(id)) {
        el.remove();
        map.delete(id);
      }
    }
    for (const p of pins) {
      let el = map.get(p.id);
      if (!el) {
        el = document.createElement('div');
        el.style.cssText = 'position:absolute;top:0;left:0;visibility:hidden;pointer-events:auto;';
        if (p.kind === 'now') {
          el.style.pointerEvents = 'none';
          el.setAttribute('data-flight-beacon', 'true');
          const ring = document.createElement('i');
          ring.setAttribute('aria-hidden', 'true');
          ring.style.cssText = 'position:absolute;left:-9px;top:-9px;width:18px;height:18px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 1.5px #10161c, inset 0 0 0 1.5px #10161c;pointer-events:none;';
          el.appendChild(ring);
        } else if (p.kind === 'event') {
          const dot = document.createElement('span');
          dot.setAttribute('aria-hidden', 'true');
          dot.style.cssText = 'position:absolute;left:-4px;top:-4px;width:8px;height:8px;border-radius:50%;background:#10161c;border:1.5px solid #fff;pointer-events:none;';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('data-flight-event-pin', p.id);
          btn.style.cssText = 'transform:translate(9px,-50%);padding:2px 7px;border-radius:5px;background:rgba(16,22,28,0.88);color:#dfe7ee;font-size:11px;line-height:1.25;white-space:nowrap;border:1px solid rgba(255,255,255,0.18);cursor:pointer;';
          el.appendChild(dot);
          el.appendChild(btn);
        } else {
          el.style.pointerEvents = 'none';
          const span = document.createElement('span');
          span.style.cssText = 'display:block;transform:translate(-50%,-50%);font-size:11px;font-weight:500;color:#2f3829;text-shadow:0 0 3px rgba(255,255,255,0.65);white-space:nowrap;';
          el.appendChild(span);
        }
        container.appendChild(el);
        map.set(p.id, el);
      }
      if (p.kind === 'event') {
        const btn = el.querySelector('button');
        if (btn) {
          btn.innerHTML = '';
          btn.append(document.createTextNode(`${p.label ?? ''} `));
          const b = document.createElement('b');
          b.style.cssText = 'color:#fff;font-weight:600;';
          b.textContent = p.detail ?? '';
          btn.appendChild(b);
          const jumpT = p.eventTime ?? 0;
          btn.onclick = () => jumpRef.current(jumpT);
        }
      } else if (p.kind === 'ring') {
        const span = el.querySelector('span');
        if (span) span.textContent = p.label ?? '';
      }
    }
    invalidate();
  }, [host, pins, invalidate]);

  useEffect(() => {
    const map = domMap.current;
    return () => {
      for (const el of map.values()) el.remove();
      map.clear();
    };
  }, []);

  useFrame(({ camera, size }) => {
    const c = camera as THREE.PerspectiveCamera;
    c.updateMatrixWorld();
    const far = Math.hypot(c.position.x - rocketAt[0], c.position.y - rocketAt[1], c.position.z - rocketAt[2]);
    const showSpeck = (rocketSize / (2 * Math.max(0.1, far) * Math.tan((c.fov * Math.PI) / 360))) * size.height < 40;

    const placed = pins.map((p) => {
      const el = domMap.current.get(p.id);
      tmp.set(p.at[0], p.at[1], p.at[2]).project(c);
      const x = ((tmp.x + 1) / 2) * size.width;
      const y = ((1 - tmp.y) / 2) * size.height;
      const seen = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1 && (p.kind !== 'now' || showSpeck);
      return { p, el, x, y, seen, w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0 };
    });

    const taken: [number, number, number, number][] = [];
    for (const item of placed.sort((a, b) => a.p.rank - b.p.rank)) {
      if (!item.el) continue;
      const box: [number, number, number, number] = [item.x - 6, item.y - item.h / 2 - 2, item.x + item.w + 6, item.y + item.h / 2 + 2];
      const clash = item.p.rank > 0 && taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      const visible = item.seen && !clash;
      const nextVis = visible ? 'visible' : 'hidden';
      if (item.el.style.visibility !== nextVis) item.el.style.visibility = nextVis;
      if (!visible) continue;
      if (item.w > 0) taken.push(box);
      item.el.style.transform = `translate(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px)`;
    }
  });

  return null;
}

export function FlightWorld({
  flight,
  snapshot,
  bounds,
  theme,
  baseFov,
  pinHost,
}: {
  flight: FlightViewportProps;
  snapshot: LayoutSnapshot | null;
  bounds: Bounds;
  theme: ThemeMode;
  baseFov: number;
  pinHost: RefObject<HTMLDivElement | null>;
}) {
  const { run, design, trajectory, time, rest, cameraMode, spread, units, onJumpToEvent } = flight;
  const times = run.series.t;
  const end = times.at(-1) ?? 0;
  const motor = design.motors?.[design.motorId];
  const length = snapshot?.layout.length ?? 1;
  const breakup = useMemo(() => (snapshot ? breakupOf(snapshot.vehicle, snapshot.layout) : null), [snapshot]);

  const point = sampleTelemetryAt(run.telemetry, times, time);
  const pos = positionAtTime(times, trajectory.path, time);
  const canopy = canopyStateAt(run.events, point?.time, design.vehicle.components);
  const peakThrust = useMemo(
    () => run.telemetry.reduce((m, p) => (Number.isFinite(p.thrust) && p.thrust > m ? p.thrust : m), 0),
    [run.telemetry],
  );
  const plume = plumeStateAt(point, peakThrust);

  const openAt = (kind: string) => run.events.find((e) => e.kind === kind)?.t ?? null;
  const drogueAt = breakup && canopyStateAt(run.events, openAt('apogee_drogue'), design.vehicle.components)?.role === 'drogue'
    ? openAt('apogee_drogue')
    : null;
  const mainAt = breakup && canopyStateAt(run.events, openAt('main'), design.vehicle.components)?.role === 'main'
    ? openAt('main')
    : null;
  const openedAt = Math.min(drogueAt ?? Infinity, mainAt ?? Infinity);
  const turnAtOpen = useMemo(() => {
    const p = Number.isFinite(openedAt) ? sampleTelemetryAt(run.telemetry, times, openedAt) : undefined;
    return p ? attitudeToThree(p.q) : new THREE.Quaternion();
  }, [run.telemetry, times, openedAt]);

  const landed = trajectory.down && time >= end - 0.02;
  const settle = landed ? rest : 0;
  const drift = useMemo(() => {
    const a = trajectory.path[Math.max(0, trajectory.path.length - 20)];
    const z = trajectory.path[trajectory.path.length - 1];
    const d = new THREE.Vector3(z[0] - a[0], 0, z[2] - a[2]);
    return d.length() > 0.5 ? d.normalize() : new THREE.Vector3(1, 0, 0);
  }, [trajectory.path]);

  let scene: { pieces: { at: THREE.Vector3; turn: THREE.Quaternion }[]; cords: [THREE.Vector3, THREE.Vector3][]; knot: THREE.Vector3 | null } | null = null;
  if (breakup && point) {
    scene = arrange(breakup, { t: time, drogueAt, mainAt, turn: attitudeToThree(point.q), turnAtOpen });
    if (settle > 0 && scene.knot) {
      const k = settle * settle * (3 - 2 * settle);
      const lying = restPose(breakup, drift, Math.max(0.03, snapshot!.layout.refR), () => -pos[1]);
      const pieces = scene.pieces.map((p, i) => mix(p, lying[i], k));
      const far = drift.clone().multiplyScalar(length * 1.7);
      far.y = -pos[1] + 0.05;
      const knot = scene.knot.clone().lerp(far, k);
      scene = { pieces, knot, cords: cordsFor(breakup, { pieces, knot }, canopy?.role ?? 'main') };
    }
  }

  const lift = new THREE.Vector3(0, 1, 0);
  if (canopy && point) {
    const v = new THREE.Vector3(point.velocity.x, point.velocity.z, -point.velocity.y);
    if (canopy.role === 'drogue' && v.length() > 1) {
      lift.copy(v.normalize().negate()).lerp(UP, ease(canopy.elapsedS / 4)).normalize();
    }
    if (settle > 0) {
      lift.lerp(new THREE.Vector3(drift.x, 0.06, drift.z), settle ** 1.5).normalize();
    }
  }
  const chuteTurn = new THREE.Quaternion().setFromUnitVectors(UP, lift);
  const chuteR = canopy ? canopy.diameterM / 2 : 0;
  const chute = canopy && {
    geometry: { radius: chuteR, rimY: chuteR * 3.1 },
    state: settle > 0
      ? {
          ...canopy,
          inflation: canopy.inflation * (1 - 0.35 * settle),
          verticalStretch: canopy.verticalStretch * (1 - 0.72 * settle),
          swayX: canopy.swayX * (1 - settle),
          swayZ: canopy.swayZ * (1 - settle),
        }
      : canopy,
  };

  // Drifting motor exhaust smoke along the powered ascent path.
  const aft = snapshot ? motorAftStation(snapshot.vehicle, snapshot.layout) ?? length : length;
  const puffs = useMemo(() => {
    const out: Puff[] = [];
    const lit = run.telemetry.filter((p) => p.thrust > 0.25);
    if (lit.length < 2) return out;
    const fromT = lit[0].time;
    const toT = lit[lit.length - 1].time;
    const farDist = trajectory.path.reduce(
      (sum, p, i) => (i > 0 && times[i] <= toT ? sum + Math.hypot(p[0] - trajectory.path[i - 1][0], p[1] - trajectory.path[i - 1][1], p[2] - trajectory.path[i - 1][2]) : sum),
      0,
    );
    const gap = Math.max(bounds.radius * 0.6, farDist / 700);
    let last: Vec3 | null = null;
    for (let i = 0; i <= 4000; i++) {
      const when = fromT + ((toT - fromT) * i) / 4000;
      const p = curveAt(times, trajectory.path, when);
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < gap) continue;
      last = p;
      out.push({ at: p, born: when });
    }
    return out;
  }, [run.telemetry, trajectory.path, times, bounds.radius]);

  const r90 = useMemo(() => {
    if (!spread || spread.r90 == null) return null;
    return CIRCLE.map(([x, , z]): Vec3 => [spread.mean.x + x * spread.r90!, 0.35, -spread.mean.y + z * spread.r90!]);
  }, [spread]);

  const whole = cameraMode === 'whole';
  const ride = cameraMode === 'ride';
  const haze = Math.max(9000, trajectory.top * 4);

  // In Ride-along mode, shift the world by -pos so the rocket stays at [0, 0, 0]
  // with sub-millimeter precision and CameraFit frames the rocket & canopy cleanly.
  const worldShift: Vec3 = ride ? [-pos[0], -pos[1], -pos[2]] : [0, 0, 0];
  const rocketWorldPos: Vec3 = ride ? [0, 0, 0] : pos;

  const say = (v: number, kind: Parameters<typeof show>[1]) => {
    const x = show(v, kind, units);
    return `${x.text}\u00a0${x.unit}`;
  };
  const rankOf = (k: string) => (k === 'apogee_drogue' ? 1 : k === 'touchdown' ? 2 : k === 'main' ? 3 : 4);

  const overlayPins = useMemo<OverlayPinSpec[]>(() => {
    if (!whole) return [];
    const list: OverlayPinSpec[] = [
      { id: 'now', at: pos, rank: 0, kind: 'now' },
      ...trajectory.marks.map((m): OverlayPinSpec => ({
        id: `ev:${m.kind}`,
        at: positionAtTime(times, trajectory.path, m.t),
        rank: rankOf(m.kind),
        kind: 'event',
        label: m.label,
        detail: m.kind === 'touchdown' ? say(m.t, 'time') : say(m.altitude, 'dist'),
        eventTime: m.t,
      })),
      ...trajectory.rings.map((r): OverlayPinSpec => ({
        id: `ring:${r}`,
        at: [r * 0.707, 0.2, r * 0.707],
        rank: 8,
        kind: 'ring',
        label: say(r, 'dist'),
      })),
      {
        id: 'north',
        at: [0, 0.2, -(trajectory.rings[1] ?? 100)],
        rank: 7,
        kind: 'ring',
        label: 'North',
      },
    ];
    return list;
  }, [whole, pos[0], pos[1], pos[2], trajectory, times, units]); // eslint-disable-line react-hooks/exhaustive-deps

  const padLookTarget: Vec3 = [
    pos[0],
    pos[1] + (canopy ? Math.max(length, chuteR * 2) * 0.5 : length * 0.5),
    pos[2],
  ];

  return (
    <>
      <fog attach="fog" args={[HAZE, haze, haze * 7]} />
      <Sky />
      <GroundField haze={haze} y={ride ? -pos[1] : 0} offsetX={ride ? pos[0] : 0} offsetZ={ride ? pos[2] : 0} />
      <hemisphereLight args={['#dcecf7', '#8d8f77', 1.2]} />
      <directionalLight position={[-30, 60, 40]} intensity={2.0} />
      <FlightClipPlane top={trajectory.top} ride={ride} />
      {cameraMode === 'pad' && (
        <FromThePadCamera
          look={padLookTarget}
          top={trajectory.top}
          size={canopy ? Math.max(length, chuteR * 3.5) : length}
          baseFov={baseFov}
        />
      )}
      <FlightOverlayDriver
        host={pinHost}
        pins={overlayPins}
        rocketAt={rocketWorldPos}
        rocketSize={canopy ? Math.max(length, chuteR * 2) : length}
        onJumpToEvent={onJumpToEvent}
      />

      <group position={worldShift}>
        <LaunchPad railTip={trajectory.railTip} radius={bounds.radius} whole={whole} />
        <RangeRings rings={trajectory.rings} />

        {/* Phase-colored 3D trajectory path */}
        {trajectory.legs.map((leg) => (
          <Line
            key={leg.name}
            points={leg.points}
            color={leg.color}
            lineWidth={whole ? 3.2 : 1.9}
            transparent
            opacity={whole ? 0.96 : 0.48}
            renderOrder={3}
            depthWrite={false}
          />
        ))}

        {/* Curved ground track showing downwind drift path on the field */}
        {trajectory.groundTrack.length > 1 && (
          <Line
            points={trajectory.groundTrack.map((p): Vec3 => [p[0], 0.14, p[2]])}
            color="#0a8f72"
            lineWidth={whole ? 1.8 : 1.2}
            transparent
            opacity={whole ? 0.45 : 0.25}
            renderOrder={2}
            depthWrite={false}
          />
        )}

        {/* Direct dashed drift vector from pad to landing */}
        {trajectory.down && (
          <Line
            points={[[0, 0.22, 0], [trajectory.landing[0], 0.22, trajectory.landing[2]]]}
            color="#0a8f72"
            lineWidth={whole ? 2.1 : 1.3}
            dashed
            dashSize={Math.max(2, trajectory.top * 0.02)}
            gapSize={Math.max(1.4, trajectory.top * 0.014)}
            transparent
            opacity={whole ? 0.88 : 0.4}
            renderOrder={2}
            depthWrite={false}
          />
        )}

        {/* Vertical event drop lines from high events down to ground */}
        {whole && trajectory.marks
          .filter((m) => m.altitude > trajectory.top * 0.02)
          .map((m) => {
            const p = positionAtTime(times, trajectory.path, m.t);
            return (
              <Line
                key={m.key}
                points={[p, [p[0], 0.08, p[2]]]}
                color="#2b3238"
                lineWidth={1}
                dashed
                dashSize={Math.max(1.5, trajectory.top * 0.012)}
                gapSize={Math.max(1.5, trajectory.top * 0.012)}
                transparent
                opacity={0.42}
                renderOrder={2}
                depthWrite={false}
              />
            );
          })}

        {/* Optional Monte Carlo dispersion scatter & 90% ring */}
        {spread && spread.points.length > 0 && <SpreadDots points={spread.points} />}
        {r90 && <Line points={r90} color="#d3261b" lineWidth={2.2} renderOrder={3} />}

        {/* Drifting motor exhaust smoke */}
        {puffs.length > 0 && (
          <Smoke
            puffs={puffs}
            t={time}
            size={Math.max(0.12, snapshot?.layout.refR ?? 0.05) * 2.2}
            wind={trajectory.wind}
          />
        )}

        {/* Rocket with airframe separation, shock cords, exhaust flame, and scaled drogue/main canopy */}
        <group position={pos}>
          {scene && breakup && snapshot && breakup.pieces.map((piece, i) => (
            <group key={piece.id} position={scene.pieces[i].at} quaternion={scene.pieces[i].turn}>
              <PieceModel piece={piece} snapshot={snapshot} motor={i === breakup.pieces.length - 1 ? motor : undefined} />
              {plume && i === breakup.pieces.length - 1 && (
                <group position={[0, (piece.from + piece.to) / 2 - aft - 0.04, 0]}>
                  <Flame
                    radius={((motor?.diameter ?? bounds.radius) / 2) * 1.9}
                    length={Math.max(length * 0.34, (motor?.diameter ?? 0.05) * 10)}
                    power={plume.intensity}
                    t={time}
                  />
                </group>
              )}
            </group>
          ))}
          {scene?.cords.map(([a, b], i) => (
            <Line key={i} points={[a, b]} color="#e8b23a" lineWidth={whole ? 1 : 1.8} renderOrder={4} />
          ))}
          {chute && scene?.knot && (
            <group position={scene.knot} quaternion={chuteTurn}>
              <CanopyModel geometry={chute.geometry} state={chute.state} envelopeRadiusM={0} theme={theme} />
            </group>
          )}
        </group>
      </group>
    </>
  );
}
