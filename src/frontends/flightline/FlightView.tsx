/**
 * The 3D flight, third take. The rocket parts at its own joints and hangs under
 * its parachutes, the motor leaves smoke, and the ground can be the real launch
 * site. Path, times, heights and speeds are the recorded ones; what is only
 * drawn is said on screen.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { Globe2, LoaderCircle, Pause, Play } from 'lucide-react';
import * as THREE from 'three';
import type { FlightRun } from '../../console/data/contract';
import type { Design } from '../../console/design';
import { displayFlightEvents } from '../../console/data/adapter';
import { useSessionStore } from '../../state/session';
import { useProjectStore } from '../../state/project';
import { useUnits } from '../../console/hooks';
import { useWS } from '../../console/store';
import { show } from '../../console/kit/units';
import { Segmented } from '../../console/kit/Fields';
import { canopyStateAt } from '../../console/viewport/canopy';
import { vehicleBounds } from '../../console/viewport/appearance';
import { attitudeToThree, motorAftStation, VehicleModel } from '../../console/viewport/Vehicle3D';
import { useLayoutSnapshot } from '../../console/viewport/layout';
import { CanopyModel } from '../../console/viewport/FlightEffects';
import { flightPhaseLabel, plumeStateAt, sampleTelemetryAt } from '../../console/stages/flightPlayback';
import { CameraRig, FOV, Label, Stage, StudioLight, type Box, type Vec } from '../studio/stage';
import { smoothPath, type LandingSpread } from '../studio/FlightView';
import { Flame, HAZE, PlainField, Sky, Smoke, type Puff } from './effects';
import { arrange, breakupOf, cordsFor, mix, restPose, stationOn, SWING_S, type Piece } from './hang';
import { autoSpeed, curveAt, ease } from './motion';
import { loadGround, towardHills, type Ground } from './realGround';

type View = 'whole' | 'land' | 'ride' | 'ground';
const REAL_KEY = 'fe.realGround';
/** Seconds the parts take to settle after the recorded touchdown. */
const REST_S = 3;
const UP = new THREE.Vector3(0, 1, 0);

/** East, north, up → scene. */
const place = (p: { x: number; y: number; z: number }): Vec => [p.x, p.z, -p.y];
const nice = (v: number) => { const e = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map((k) => k * e).find((k) => k >= v)!; };
const PHASES = [
  { until: 'burnout', name: 'Powered', color: '#f2592b' }, { until: 'apogee_drogue', name: 'Coasting', color: '#1f6fd1' },
  { until: 'main', name: 'Drogue', color: '#a04fd0' }, { until: 'touchdown', name: 'Main', color: '#0a8f72' },
] as const;
const CIRCLE = Array.from({ length: 97 }, (_, i): Vec => [Math.cos((i / 48) * Math.PI), 0, Math.sin((i / 48) * Math.PI)]);

// ── The ground ──────────────────────────────────────────────────────────────

type GroundState = { kind: 'plain' } | { kind: 'loading'; done: number; total: number } | { kind: 'real'; ground: Ground } | { kind: 'failed'; reason: string };
/** The last site stays in memory while Real Ground is on, so changing view does not fetch it again. */
let kept: { key: string; ground: Ground } | null = null;

/** Dispose the cached real-ground GPU resources (geometries, textures, ImageBitmaps). */
export function clearKeptGround(): void {
  const prev = kept;
  kept = null;
  prev?.ground.dispose();
}

function useGround(wanted: boolean, site: { latDeg: number; lonDeg: number }, path: readonly Vec[], spread: LandingSpread | null | undefined): GroundState {
  const [state, setState] = useState<GroundState>({ kind: 'plain' });
  const reach = useMemo(() => {
    const xs = [0, ...path.map((p) => p[0]), ...(spread?.points.map((p) => p.x) ?? [])], ns = [0, ...path.map((p) => -p[2]), ...(spread?.points.map((p) => p.y) ?? [])];
    const step = (v: number, f: (n: number) => number) => f(v / 250) * 250;
    const lo = (v: number[]) => step(v.reduce((a, b) => Math.min(a, b)), Math.floor), hi = (v: number[]) => step(v.reduce((a, b) => Math.max(a, b)), Math.ceil);
    return { minE: lo(xs), maxE: hi(xs), minN: lo(ns), maxN: hi(ns) };
  }, [path, spread]);
  const key = JSON.stringify([site.latDeg, site.lonDeg, reach]);
  useEffect(() => {
    if (!wanted) { clearKeptGround(); setState({ kind: 'plain' }); return; }
    if (kept?.key === key) { setState({ kind: 'real', ground: kept.ground }); return; }
    const stop = new AbortController();
    setState({ kind: 'loading', done: 0, total: 0 });
    loadGround(site, reach, stop.signal, (done, total) => setState({ kind: 'loading', done, total })).then((ground) => {
      if (stop.signal.aborted) { ground.dispose(); return; }
      kept?.ground.dispose();
      kept = { key, ground };
      setState({ kind: 'real', ground });
    }, (e: unknown) => { if (!stop.signal.aborted) setState({ kind: 'failed', reason: e instanceof Error ? e.message : String(e) }); });
    return () => stop.abort();
  }, [wanted, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

function readReal(): boolean { try { return localStorage.getItem(REAL_KEY) === 'yes'; } catch { return false; } }

// ── Pieces drawn once ───────────────────────────────────────────────────────

const PieceModel = memo(function PieceModel({ piece, snapshot, motor }: { piece: Piece; snapshot: NonNullable<ReturnType<typeof useLayoutSnapshot>>; motor: Parameters<typeof VehicleModel>[0]['motor'] }) {
  const vehicle = useMemo(() => ({ ...snapshot.vehicle, components: snapshot.vehicle.components.filter((c) => piece.ids.has(c.id)) }), [snapshot, piece]);
  const L = snapshot.layout.length;
  return <group position={[0, (piece.from + piece.to) / 2 - L, 0]}><VehicleModel vehicle={vehicle} layout={snapshot.layout} motor={motor} look={NO_LOOK} /></group>;
});
const NO_LOOK = {};

const Path = memo(function Path({ legs, width, dim, real }: { legs: { name: string; color: string; points: Vec[] }[]; width: number; dim: number; real: boolean }) {
  return <>{legs.map((l) => (
    <group key={l.name}>
      {real && <Line points={l.points} color="#ffffff" lineWidth={width + 2.4} transparent opacity={dim * 0.75} renderOrder={2} depthWrite={false} />}
      <Line points={l.points} color={l.color} lineWidth={width} transparent opacity={dim} renderOrder={3} depthWrite={false} />
    </group>
  ))}</>;
});

const Rings = memo(function Rings({ rings, real, at }: { rings: number[]; real: boolean; at: (x: number, z: number) => number }) {
  const lines = useMemo(() => rings.map((r) => CIRCLE.map(([x, , z]): Vec => [x * r, at(x * r, z * r) + (real ? 1.5 + r * 0.006 : 0), z * r])), [rings, real, at]);
  return <>{lines.map((points, i) => <Line key={rings[i]} points={points} color={real ? '#ffffff' : '#4d5743'} lineWidth={1.2} transparent opacity={0.55} renderOrder={1} depthWrite={false} />)}</>;
});

function SpreadDots({ points, at }: { points: { x: number; y: number }[]; at: (x: number, z: number) => number }) {
  const geo = useMemo(() => new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(p.x, at(p.x, -p.y) + 1, -p.y))), [points, at]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <points geometry={geo} frustumCulled={false} renderOrder={4}><pointsMaterial color="#d3261b" size={6} sizeAttenuation={false} transparent opacity={0.85} toneMapped={false} depthTest={false} /></points>;
}

/** Whether the rocket is too small on screen to spot, so the ring that marks it can step aside once it is not. */
function SpeckWatch({ at, size, onChange }: { at: Vec; size: number; onChange: (speck: boolean) => void }) {
  const last = useRef<boolean | null>(null);
  useFrame(({ camera, size: view }) => {
    const c = camera as THREE.PerspectiveCamera;
    const far = Math.hypot(c.position.x - at[0], c.position.y - at[1], c.position.z - at[2]);
    const speck = (size / (2 * far * Math.tan((c.fov * Math.PI) / 360))) * view.height < 40;
    if (speck !== last.current) { last.current = speck; onChange(speck); }
  });
  return null;
}

/** Hills can stand between the camera and where it wants to be; lift it over them. */
function StayAboveGround({ at }: { at: (x: number, z: number) => number }) {
  useFrame(({ camera }) => { const low = at(camera.position.x, camera.position.z) + 4; if (camera.position.y < low) { camera.position.y = low; camera.updateMatrixWorld(); } }, -0.5);
  return null;
}

/** Standing on the field by the pad, looking up at the rocket through a zoom lens. */
function FromTheGround({ look, top, size, at }: { look: Vec; top: number; size: number; at: (x: number, z: number) => number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean; target: THREE.Vector3 } | null;
  const view = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const away = Math.max(25, Math.min(300, top * 0.12));
  useEffect(() => {
    if (!controls) return;
    controls.enabled = false;
    camera.setViewOffset(view.width, view.height, 0, 60, view.width, view.height);
    return () => { controls.enabled = true; camera.fov = FOV; camera.clearViewOffset(); camera.updateProjectionMatrix(); };
  }, [camera, controls, view.width, view.height]);
  useEffect(() => { invalidate(); });
  useFrame(() => {
    const x = away * 0.72, z = away * 0.7;
    camera.position.set(x, at(x, z) + 1.8, z);
    camera.lookAt(...look);
    controls?.target.set(...look);
    const far = camera.position.distanceTo(new THREE.Vector3(...look));
    const fov = Math.max(1.2, Math.min(48, (2 * Math.atan((size * 1.6) / far) * 180) / Math.PI));
    if (Math.abs(fov - camera.fov) > 1e-3) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }, -2);
  return null;
}

/** Labels sit over the picture; scrolling on one still zooms. */
function overLabel(e: React.WheelEvent<HTMLDivElement>) {
  if (!(e.target as Element).closest('.st-pins')) return;
  const { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey } = e;
  e.currentTarget.querySelector('canvas')?.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, cancelable: true, bubbles: true }));
}

// ── The view ────────────────────────────────────────────────────────────────

export function FlightView({ run, design, stale, spread }: { run: FlightRun; design: Design; stale: string | null; spread?: LandingSpread | null }) {
  const units = useUnits();
  const theme = useWS().theme;
  const site = useProjectStore((s) => s.project.workspace.site);
  const padAltitudeM = useProjectStore((s) => s.project.vehicle.launchSite?.altitudeM ?? s.project.workspace.site.altitudeASLM);
  const scrub = useSessionStore((st) => st.scrubT);
  const setScrub = (scrubT: number) => useSessionStore.setState({ scrubT });
  const [view, setView] = useState<View>('whole');
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0 | 1 | 4 | 10>(0);
  const [rest, setRest] = useState(1);
  const [speck, setSpeck] = useState(true);
  const [wantReal, setWantReal] = useState(readReal);
  const times = run.series.t;
  const end = times.at(-1) ?? 0;
  const t = Math.min(end, scrub ?? 0);
  const down = run.terminationReason !== 'timeout' && run.events.some((e) => e.kind === 'touchdown');

  const restRef = useRef(1);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const go = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000), from = useSessionStore.getState().scrubT ?? 0;
      last = now;
      if (from < end) {
        const next = Math.min(end, from + dt * (speed || autoSpeed(run.events, from, end)));
        if (next >= end) { restRef.current = 0; setRest(0); }
        setScrub(next);
        if (next >= end && !down) { setPlaying(false); return; }
      } else {
        // Past the recorded end only the settling onto the ground is left to draw.
        restRef.current = Math.min(1, restRef.current + dt / REST_S);
        setRest(restRef.current);
        if (restRef.current >= 1) { setPlaying(false); return; }
      }
      raf = requestAnimationFrame(go);
    };
    raf = requestAnimationFrame(go);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, end, down, run]);
  const jump = (to: number) => { restRef.current = 1; setRest(1); setScrub(to); };

  const snapshot = useLayoutSnapshot(design.vehicle, design.aeroModel);
  const motor = design.motors?.[design.motorId];
  const length = snapshot?.layout.length ?? 1;
  const bounds = useMemo(() => (snapshot ? vehicleBounds(snapshot.vehicle, snapshot.layout) : { halfLength: 0.5, radius: 0.1 }), [snapshot]);
  const breakup = useMemo(() => (snapshot ? breakupOf(snapshot.vehicle, snapshot.layout) : null), [snapshot]);

  const flat = useMemo(() => smoothPath(run.telemetry.map((p) => place(p.position))), [run]);
  const state = useGround(wantReal, site, flat, spread);
  const ground = state.kind === 'real' ? state.ground : null;
  const real = ground !== null;
  const groundAt = useMemo(() => (ground ? (x: number, z: number) => ground.heightAt(x, -z) : () => 0), [ground]);

  const openAt = (kind: string) => run.events.find((e) => e.kind === kind)?.t ?? null;
  const drogueAt = breakup && canopyStateAt(run.events, openAt('apogee_drogue'), design.vehicle.components)?.role === 'drogue' ? openAt('apogee_drogue') : null;
  const mainAt = breakup && canopyStateAt(run.events, openAt('main'), design.vehicle.components)?.role === 'main' ? openAt('main') : null;
  const peakAt = useMemo(() => run.telemetry.reduce((a, b) => (b.altitude > a.altitude ? b : a)).time, [run]);
  const top = useMemo(() => Math.max(1, ...flat.map((p) => p[1])), [flat]);
  // The run lands on level ground. Ease the way down onto the real slope, so the drawn landing sits on it.
  const path = useMemo(() => (ground ? flat.map((p, i): Vec => (times[i] <= peakAt ? p : [p[0], p[1] + groundAt(p[0], p[2]) * ease(1 - p[1] / top), p[2]])) : flat), [flat, ground, groundAt, times, peakAt, top]);
  const at = (time: number) => curveAt(times, path, time);

  const legs = useMemo(() => {
    let from = 0;
    const out: { name: string; color: string; points: Vec[] }[] = [];
    for (const phase of PHASES) {
      const until = phase.until === 'touchdown' ? Infinity : run.events.find((e) => e.kind === phase.until)?.t;
      if (until === undefined || until <= from) continue;
      const points = run.telemetry.flatMap((p, i) => (p.time >= from - 1e-9 && p.time <= until + 1e-9 ? [path[i]] : []));
      const join = out.at(-1)?.points.at(-1);
      if (join) points.unshift(join);
      if (points.length > 1) out.push({ name: phase.name, color: phase.color, points });
      from = until;
    }
    return out;
  }, [run, path]);
  const all = useMemo((): Box => {
    const b = new THREE.Box3().setFromPoints(path.map((p) => new THREE.Vector3(...p)));
    b.expandByPoint(new THREE.Vector3());
    spread?.points.forEach((p) => b.expandByPoint(new THREE.Vector3(p.x, 0, -p.y)));
    const pad = top * 0.06;
    return { min: [b.min.x - pad, Math.min(0, b.min.y), b.min.z - pad], max: [b.max.x + pad, b.max.y, b.max.z + pad] };
  }, [path, spread, top]);

  // Landscape: low, wide, and turned so the highest land stands behind the flight.
  const across = useMemo((): Vec => {
    const b = ground ? towardHills(ground.heightAt) : null;
    return b === null ? [0.6, 0.13, 0.8] : [-Math.sin(b), 0.13, Math.cos(b)];
  }, [ground]);

  // ── This moment ──
  const point = sampleTelemetryAt(run.telemetry, times, t);
  const pos = at(t);
  const canopy = canopyStateAt(run.events, point?.time, design.vehicle.components);
  const phase = flightPhaseLabel(point, run.events, canopy);
  const peak = useMemo(() => run.telemetry.reduce((m, p) => Math.max(m, p.thrust || 0), 0), [run]);
  const plume = plumeStateAt(point, peak);
  const openedAt = Math.min(drogueAt ?? Infinity, mainAt ?? Infinity);
  const turnAtOpen = useMemo(() => { const p = Number.isFinite(openedAt) ? sampleTelemetryAt(run.telemetry, times, openedAt) : undefined; return p ? attitudeToThree(p.q) : new THREE.Quaternion(); }, [run, times, openedAt]);
  const landed = down && t >= end - 0.02;
  const settle = landed ? rest : 0;

  const drift = useMemo(() => { const a = path[Math.max(0, path.length - 20)], z = path[path.length - 1]; const d = new THREE.Vector3(z[0] - a[0], 0, z[2] - a[2]); return d.length() > 0.5 ? d.normalize() : new THREE.Vector3(1, 0, 0); }, [path]);
  let scene: { pieces: { at: THREE.Vector3; turn: THREE.Quaternion }[]; cords: [THREE.Vector3, THREE.Vector3][]; knot: THREE.Vector3 | null } | null = null;
  if (breakup && point) {
    scene = arrange(breakup, { t, drogueAt, mainAt, turn: attitudeToThree(point.q), turnAtOpen });
    if (settle > 0 && scene.knot) {
      const k = settle * settle * (3 - 2 * settle);
      const lying = restPose(breakup, drift, Math.max(0.03, snapshot!.layout.refR), (x, z) => groundAt(pos[0] + x, pos[2] + z) - pos[1]);
      const pieces = scene.pieces.map((p, i) => mix(p, lying[i], k));
      const far = drift.clone().multiplyScalar(length * 1.7);
      far.y = groundAt(pos[0] + far.x, pos[2] + far.z) - pos[1] + 0.05;
      const knot = scene.knot.clone().lerp(far, k);
      scene = { pieces, knot, cords: cordsFor(breakup, { pieces, knot }, canopy?.role ?? 'main') };
    }
  }
  // The parachute streams away from the way it is falling, then stands up as the descent steadies.
  const lift = new THREE.Vector3(0, 1, 0);
  if (canopy && point) {
    const v = new THREE.Vector3(...place(point.velocity));
    if (canopy.role === 'drogue' && v.length() > 1) lift.copy(v.normalize().negate()).lerp(UP, ease(canopy.elapsedS / 4)).normalize();
    if (settle > 0) lift.lerp(new THREE.Vector3(drift.x, 0.06, drift.z), settle ** 1.5).normalize();
  }
  const chuteTurn = new THREE.Quaternion().setFromUnitVectors(UP, lift);
  const chuteR = canopy ? canopy.diameterM / 2 : 0;
  const chute = canopy && { geometry: { radius: chuteR, rimY: chuteR * 3.1 }, state: settle > 0 ? { ...canopy, inflation: canopy.inflation * (1 - 0.35 * settle), verticalStretch: canopy.verticalStretch * (1 - 0.72 * settle), swayX: canopy.swayX * (1 - settle), swayZ: canopy.swayZ * (1 - settle) } : canopy };

  // The camera frames the arrangement once it has settled, not the swing on the way there.
  const stage = landed && settle > 0.02 ? 'rest' : canopy?.role ?? 'whole';
  const frame = useMemo((): { box: THREE.Box3; high: number } => {
    const box = new THREE.Box3();
    const r = (when: number | null) => (canopyStateAt(run.events, when, design.vehicle.components)?.diameterM ?? 0) / 2;
    if (!breakup || !snapshot || stage === 'whole') {
      // Room for the rocket at any tilt it flies, and a little of its flame.
      box.set(new THREE.Vector3(-length * 0.2, -length * 0.16, -length * 0.2), new THREE.Vector3(length * 0.2, length * 1.02, length * 0.2));
      return { box, high: length };
    }
    const landing = path[path.length - 1];
    const role = mainAt !== null && (stage === 'rest' || stage === 'main') ? 'main' : 'drogue';
    const when = (role === 'main' ? mainAt : drogueAt) ?? 0;
    const h = stage === 'rest'
      ? { pieces: restPose(breakup, drift, snapshot.layout.refR, (x, z) => groundAt(landing[0] + x, landing[2] + z) - landing[1]), knot: drift.clone().multiplyScalar(length * 1.7) }
      : arrange(breakup, { t: when + SWING_S, drogueAt, mainAt: role === 'main' ? mainAt : null, turn: turnAtOpen, turnAtOpen });
    breakup.pieces.forEach((p, i) => { for (const end of [p.from, p.to]) box.expandByPoint(stationOn(p, h.pieces[i], end)); });
    box.expandByScalar(bounds.radius);
    if (h.knot) {
      const size = r(when + SWING_S), out = stage === 'rest' ? drift : UP;
      const top = h.knot.clone().addScaledVector(out, size * 4.1);
      box.expandByPoint(top);
      const wide = top.clone().addScaledVector(out, -size);
      box.expandByPoint(wide.clone().addScalar(size * (stage === 'rest' ? 0.65 : 1))).expandByPoint(new THREE.Vector3(wide.x - size, wide.y, wide.z - size));
    }
    return { box, high: stage === 'rest' ? Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5 : box.max.y };
  }, [stage, breakup, snapshot, length, bounds, mainAt, drogueAt, turnAtOpen, run, design, path, drift, groundAt]);
  const close: Box = { min: [0, 1, 2].map((i) => pos[i] + frame.box.min.getComponent(i)) as Vec, max: [0, 1, 2].map((i) => pos[i] + frame.box.max.getComponent(i)) as Vec };

  // ── Smoke, laid along the recorded path while the motor burns ──
  const aft = snapshot ? motorAftStation(snapshot.vehicle, snapshot.layout) ?? length : length;
  const puffs = useMemo(() => {
    const out: Puff[] = [];
    const lit = run.telemetry.filter((p) => p.thrust > 0.25);
    if (lit.length < 2) return out;
    const from = lit[0].time, to = lit[lit.length - 1].time;
    const far = path.reduce((sum, p, i) => (i > 0 && times[i] <= to ? sum + Math.hypot(...p.map((v, a) => v - path[i - 1][a])) : sum), 0);
    const gap = Math.max(bounds.radius * 0.6, far / 900);
    let last: Vec | null = null;
    for (let i = 0; i <= 6000; i++) {
      const when = from + ((to - from) * i) / 6000, p = curveAt(times, path, when);
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < gap) continue;
      last = p;
      out.push({ at: p, born: when });
    }
    return out;
  }, [run, path, times, bounds.radius]);
  const windTo = ((design.options.windAzimuthDeg + 180) * Math.PI) / 180;
  const wind = place({ x: Math.sin(windTo) * design.options.windSpeedSurface, y: Math.cos(windTo) * design.options.windSpeedSurface, z: 0 });

  const el = (design.options.railElevationDeg * Math.PI) / 180, az = (design.options.railAzimuthDeg * Math.PI) / 180;
  const rail: Vec = place({ x: Math.cos(el) * Math.sin(az) * design.options.railLength, y: Math.cos(el) * Math.cos(az) * design.options.railLength, z: Math.sin(el) * design.options.railLength });
  const landing = path.at(-1)!;
  const rings = useMemo(() => { const step = nice(Math.max(20, top * 0.2)); return [1, 2, 3].map((n) => n * step); }, [top]);
  const r90 = useMemo(() => (spread?.r90 == null ? null : CIRCLE.map(([x, , z]): Vec => { const px = spread.mean.x + x * spread.r90!, pz = -spread.mean.y + z * spread.r90!; return [px, groundAt(px, pz) + 1.5, pz]; })), [spread, groundAt]);
  const say = (v: number, kind: Parameters<typeof show>[1]) => { const x = show(v, kind, units); return `${x.text}\u00a0${x.unit}`; };
  const marks = displayFlightEvents(run.events, design.vehicle.components).filter((e, i, l) => l.findIndex((o) => o.kind === e.kind) === i && !['ignition', 'liftoff'].includes(e.kind));
  const rank = (k: string) => (k === 'apogee_drogue' ? 1 : k === 'touchdown' ? 2 : k === 'main' ? 3 : 4);
  const haze = Math.max(9000, top * 4);
  const whole = view === 'whole' || view === 'land';
  const middle: Vec = stage === 'rest' ? [0, 1, 2].map((i) => (close.min[i] + close.max[i]) / 2) as Vec : [pos[0], pos[1] + frame.high * 0.5, pos[2]];

  const slope = ground && down ? groundAt(landing[0], landing[2]) : 0;
  const padOff = ground ? ground.padAslM - padAltitudeM : 0;
  const toggleReal = () => { const next = !(wantReal && state.kind !== 'failed'); setWantReal(false); if (next) requestAnimationFrame(() => setWantReal(true)); try { localStorage.setItem(REAL_KEY, next ? 'yes' : 'no'); } catch { /* remembered only when storage works */ } };
  const asks = `Downloads aerial photos and terrain heights around ${site.latDeg.toFixed(3)}, ${site.lonDeg.toFixed(3)} from public map servers. They can see which area you ask for.`;
  const choose = (v: View) => { setView(v); if (v === 'land' && (!wantReal || state.kind === 'failed')) toggleReal(); };
  const notes = [
    canopy && breakup && (settle > 0 ? 'How the parts settle on the ground is drawn, not simulated.' : 'How the parts hang is drawn, not simulated. Path, height and speed are from the run.'),
  ].filter(Boolean).join(' ');
  const groundNotes = [
    ground && down && Math.abs(slope) >= 1 && `The map puts the landing spot ${say(Math.abs(slope), 'dist')} ${slope > 0 ? 'above' : 'below'} the pad. The simulation lands on level ground.`,
    ground && Math.abs(padOff) > 30 && `The map puts this pad ${say(ground.padAslM, 'dist')} above sea level; Goal & pad says ${say(padAltitudeM, 'dist')}.`,
    ground && ground.missing > 0 && `${ground.missing} map tiles did not load.`,
  ].filter((n): n is string => Boolean(n));

  return (
    <div className="st-fill nf" onWheel={overLabel} data-ground={state.kind} data-flight-stage={stage}>
      <Stage className="st-flight" cube={false} ground far zoomToCursor={whole} label="The simulated flight, from the pad to landing"
        overlay={<>
          {whole && speck && <Label id="now" at={pos} rank={0} className="st-now"><i aria-hidden="true" /></Label>}
          {whole && marks.map((e) => <Label key={e.kind} id={`ev:${e.kind}`} at={at(e.t)} rank={rank(e.kind)} className="st-mark"><button type="button" onClick={() => jump(e.t)}>{e.label} <b>{e.kind === 'touchdown' ? say(e.t, 'time') : say(e.altitude, 'dist')}</b></button></Label>)}
          {whole && rings.map((r) => <Label key={r} id={`ring:${r}`} at={[r * 0.707, groundAt(r * 0.707, r * 0.707), r * 0.707]} rank={8} className="st-ring"><span data-real={real || undefined}>{say(r, 'dist')}</span></Label>)}
          {whole && <Label id="north" at={[0, groundAt(0, -rings[1]), -rings[1]]} rank={7} className="st-ring"><span data-real={real || undefined}>North</span></Label>}
        </>}>
        <fog attach="fog" args={[HAZE, haze, haze * 7]} />
        <StudioLight level={0.9} />
        <Sky />
        {ground ? <primitive object={ground.group} /> : <PlainField haze={haze} />}
        <hemisphereLight args={['#dcecf7', '#8d8f77', 1.2]} />
        <directionalLight position={[-3, 6, 4]} intensity={2} />
        {view === 'ground'
          ? <FromTheGround look={middle} top={top} size={frame.high} at={groundAt} />
          : <CameraRig shot={{ ...(whole ? { key: `${view}|${spread ? 'spread' : ''}|${view === 'land' ? across : ''}`, box: all, dir: view === 'land' ? across : [0.75, 0.3, 1] as Vec } : { key: `ride|${stage}`, box: close, dir: [0.8, stage === 'rest' ? 0.35 : 0.16, 1] as Vec }), fill: view === 'land' ? 0.6 : whole ? 0.86 : 0.92, inset: { top: whole ? 64 : 52, bottom: (whole ? 190 : 120) + (stale ? 25 : 0) }, follow: whole ? undefined : pos }} />}
        {ground && view !== 'ground' && <StayAboveGround at={groundAt} />}
        {whole && <SpeckWatch at={pos} size={length} onChange={setSpeck} />}
        {whole && <Rings rings={rings} real={real} at={groundAt} />}
        <Line points={[[0, 0, 0], rail]} color="#2b3238" lineWidth={whole ? 2 : 4} />
        <Path legs={legs} width={whole ? 3.2 : 1.8} dim={(whole ? 1 : 0.4) * (stale ? 0.5 : 1)} real={real && whole} />
        {whole && marks.filter((e) => e.altitude > top * 0.02).map((e) => { const p = at(e.t); return <Line key={e.kind} points={[p, [p[0], groundAt(p[0], p[2]), p[2]]]} color={real ? '#ffffff' : '#2b3238'} lineWidth={1} dashed dashSize={top * 0.012} gapSize={top * 0.012} transparent opacity={0.45} />; })}
        {down && whole && <Line points={[[0, 1, 0], [landing[0], landing[1] + 1, landing[2]]]} color={real ? '#ffffff' : '#0a8f72'} lineWidth={2} dashed dashSize={top * 0.02} gapSize={top * 0.014} depthTest={false} />}
        {spread && <SpreadDots points={spread.points} at={groundAt} />}
        {r90 && <Line points={r90} color="#d3261b" lineWidth={2.4} />}
        {puffs.length > 0 && <Smoke puffs={puffs} t={t} size={Math.max(0.12, snapshot?.layout.refR ?? 0.05) * 2.2} wind={wind} />}
        <group position={pos}>
          {scene && breakup && snapshot && breakup.pieces.map((piece, i) => (
            <group key={piece.id} position={scene.pieces[i].at} quaternion={scene.pieces[i].turn}>
              <PieceModel piece={piece} snapshot={snapshot} motor={i === breakup.pieces.length - 1 ? motor : undefined} />
              {plume && i === breakup.pieces.length - 1 && (
                <group position={[0, (piece.from + piece.to) / 2 - aft - 0.04, 0]}><Flame radius={((motor?.diameter ?? bounds.radius) / 2) * 1.9} length={Math.max(length * 0.34, (motor?.diameter ?? 0.05) * 10)} power={plume.intensity} t={t} /></group>
              )}
            </group>
          ))}
          {scene?.cords.map(([a, b], i) => <Line key={i} points={[a, b]} color="#e8b23a" lineWidth={whole ? 1 : 1.8} />)}
          {chute && scene?.knot && (
            <group position={scene.knot} quaternion={chuteTurn}><CanopyModel geometry={chute.geometry} state={chute.state} envelopeRadiusM={0} theme={theme} /></group>
          )}
        </group>
      </Stage>

      <div className="nf-top">
        <Segmented ariaLabel="Camera" size="sm" value={view} onChange={(v) => choose(v as View)} options={[{ value: 'whole', label: 'Whole flight' }, { value: 'land', label: 'Landscape', title: `Low across the real hills around the pad. ${asks}` }, { value: 'ride', label: 'Ride along' }, { value: 'ground', label: 'From the pad' }]} />
        <button type="button" className="nf-real" aria-pressed={wantReal && state.kind !== 'failed'} disabled={state.kind === 'loading'} onClick={toggleReal}
          title={asks}>
          {state.kind === 'loading' ? <LoaderCircle size={13} className="nf-spin" aria-hidden="true" /> : <Globe2 size={13} aria-hidden="true" />}
          {state.kind === 'loading' ? `Loading ground${state.total ? ` ${Math.round((state.done / state.total) * 100)}%` : ''}` : 'Real ground'}
        </button>
      </div>
      {state.kind === 'failed' && <div className="nf-notes" role="status"><p>Couldn’t load the real ground, so this is a plain field. {state.reason} Click Real ground to try again.</p></div>}
      {whole && groundNotes.length > 0 && (
        <details className="nf-notes">
          <summary>{groundNotes.length === 1 ? '1 note' : `${groundNotes.length} notes`} about this ground</summary>
          {groundNotes.map((n) => <p key={n}>{n}</p>)}
        </details>
      )}
      {ground && <p className="nf-credit" title={ground.attribution}>{ground.attribution}</p>}

      <div className="st-play">
        {stale && <p role="status" className="st-stale">{stale}</p>}
        <div className="st-play-now">
          <b>{landed ? 'On the ground' : phase?.label ?? 'On the pad'}</b>
          {point && <><span>{say(t, 'time')}</span><span>{say(point.altitude, 'dist')} up</span>{!landed && <span>{say(point.speed, 'speed')}</span>}</>}
          {!down && <span>The simulation stopped before landing.</span>}
        </div>
        <div className="st-play-row">
          <button type="button" className="st-round" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (!playing && t >= end) setScrub(0); setPlaying(!playing); }}>{playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
          <div className="st-track">
            <div aria-hidden="true">{marks.map((e) => <i key={e.kind} style={{ left: `${(e.t / end) * 100}%` }} title={e.label} />)}</div>
            <input type="range" aria-label="Flight time" aria-valuetext={say(t, 'time')} min={0} max={end} step={0.01} value={t} onChange={(e) => { setPlaying(false); jump(e.target.valueAsNumber); }} />
          </div>
          <button type="button" className="ws-ghost fe-text-btn nf-speed" title="Auto plays the launch, the parachutes and the landing in real time, and hurries through the rest" aria-label={speed ? `Playback speed ${speed} times` : 'Playback speed auto'} onClick={() => setSpeed(speed === 0 ? 1 : speed === 1 ? 4 : speed === 4 ? 10 : 0)}>{speed ? `${speed}×` : 'Auto'}</button>
        </div>
        {notes && <p className="nf-drawn">{notes}</p>}
      </div>
    </div>
  );
}
