/** Flight: the pad, the path and the rocket in one place. Ride along with it, or pull back and see the whole flight. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { Pause, Play } from 'lucide-react';
import * as THREE from 'three';
import type { FlightRun } from '../../console/data/contract';
import type { Design } from '../../console/design';
import { useSessionStore } from '../../state/session';
import { useUnits } from '../../console/hooks';
import { useWS } from '../../console/store';
import { show } from '../../console/kit/units';
import { Segmented } from '../../console/kit/Fields';
import { canopyStateAt, canopyGeometry } from '../../console/viewport/canopy';
import { envelopeRadius } from '../../console/viewport/framing';
import { vehicleBounds } from '../../console/viewport/appearance';
import { attitudeToThree, motorAftStation, VehicleModel } from '../../console/viewport/Vehicle3D';
import { useLayoutSnapshot } from '../../console/viewport/layout';
import { CanopyModel, ExhaustPlume } from '../../console/viewport/FlightEffects';
import { flightPhaseLabel, plumeStateAt, sampleTelemetryAt } from '../../console/stages/flightPlayback';
import { CameraRig, Label, Stage, StudioLight, type Box, type Vec } from './stage';

/** East, north, up → scene. */
const place = (p: { x: number; y: number; z: number }): Vec => [p.x, p.z, -p.y];
/**
 * Recorded positions are rounded to a tenth of a metre, which shows as stair
 * steps up close. Average neighbours where the rocket moves slowly enough for
 * the steps to show. Only the drawing uses this; every number stays as recorded.
 */
export function smoothPath(path: Vec[]): Vec[] {
  return path.map((p, i) => {
    const k = Math.min(4, i, path.length - 1 - i);
    if (k === 0 || Math.hypot(...p.map((_, a) => path[i + k][a] - path[i - k][a])) > 6) return p;
    const near = path.slice(i - k, i + k + 1);
    return [0, 1, 2].map((a) => near.reduce((sum, q) => sum + q[a], 0) / near.length) as Vec;
  });
}

const PHASES = [{ until: 'burnout', name: 'Powered', color: '#e8542f' }, { until: 'apogee_drogue', name: 'Coasting', color: '#1c3f66' }, { until: 'main', name: 'Drogue', color: '#8a4fb0' }, { until: 'touchdown', name: 'Main', color: '#0c7a63' }] as const;

const nice = (v: number) => { const e = 10 ** Math.floor(Math.log10(v)); return [1, 2, 5, 10].map((k) => k * e).find((k) => k >= v)!; };

function Sky() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ camera }) => { ref.current?.position.copy(camera.position); ref.current?.scale.setScalar((camera as THREE.PerspectiveCamera).far * 0.9); });
  const material = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false,
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'varying vec3 d; void main(){ float h = normalize(d).y; vec3 low = vec3(.86,.90,.91), high = vec3(.40,.60,.78), ground = vec3(.60,.63,.50); vec3 c = h > 0.0 ? mix(low, high, pow(min(1.0,h*1.25), .6)) : mix(low, ground, min(1.0, -h*55.0)); gl_FragColor = vec4(c, 1.0); }',
  }), []);
  useEffect(() => () => material.dispose(), [material]);
  return <mesh ref={ref} material={material} renderOrder={-10} frustumCulled={false}><sphereGeometry args={[1, 32, 24]} /></mesh>;
}

/** Where many simulated flights landed, east and north of the pad in metres. */
export interface LandingSpread { points: { x: number; y: number }[]; mean: { x: number; y: number }; r90: number | null }

function SpreadDots({ points }: { points: { x: number; y: number }[] }) {
  const geo = useMemo(() => new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(...place({ ...p, z: 0 })))), [points]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <points geometry={geo} frustumCulled={false}><pointsMaterial color="#b3261e" size={6} sizeAttenuation={false} transparent opacity={0.75} toneMapped={false} /></points>;
}

export function FlightView({ run, design, stale, spread }: { run: FlightRun; design: Design; stale: string | null; spread?: LandingSpread | null }) {
  const units = useUnits();
  const theme = useWS().theme;
  const scrub = useSessionStore((st) => st.scrubT);
  const setScrub = (scrubT: number) => useSessionStore.setState({ scrubT });
  const [whole, setWhole] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const times = run.series.t;
  const end = times.at(-1) ?? 0;
  const t = Math.min(end, scrub ?? 0);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const go = (now: number) => {
      const next = Math.min(end, (useSessionStore.getState().scrubT ?? 0) + Math.min(0.1, (now - last) / 1000) * speed);
      last = now;
      setScrub(next);
      if (next >= end) setPlaying(false); else raf = requestAnimationFrame(go);
    };
    raf = requestAnimationFrame(go);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, end]);

  const snapshot = useLayoutSnapshot(design.vehicle, design.aeroModel);
  const motor = design.motors?.[design.motorId];
  const length = snapshot?.layout.length ?? 1;
  const bounds = snapshot ? vehicleBounds(snapshot.vehicle, snapshot.layout) : { halfLength: 0.5, radius: 0.1 };
  const path = useMemo(() => smoothPath(run.telemetry.map((p) => place(p.position))), [run]);
  const at = (time: number): Vec => {
    const next = times.findIndex((v) => v >= time);
    if (next <= 0) return next === 0 ? path[0] : path.at(-1)!;
    const k = (time - times[next - 1]) / (times[next] - times[next - 1]);
    return path[next].map((v, a) => path[next - 1][a] + (v - path[next - 1][a]) * k) as Vec;
  };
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
  const span = useMemo(() => {
    const b = new THREE.Box3().setFromPoints(path.map((p) => new THREE.Vector3(...p)));
    b.expandByPoint(new THREE.Vector3(0, 0, 0));
    // Keep every landing point in the opening shot.
    spread?.points.forEach((p) => b.expandByPoint(new THREE.Vector3(...place({ ...p, z: 0 }))));
    return b;
  }, [path, spread]);
  const top = Math.max(1, span.max.y);
  const pad = top * 0.06;
  const all: Box = { min: [span.min.x - pad, 0, span.min.z - pad], max: [span.max.x + pad, span.max.y, span.max.z + pad] };

  const point = sampleTelemetryAt(run.telemetry, times, t);
  const pos = at(t);
  // The recorded position is one point; stand the drawn rocket on its tail there.
  const centre: Vec = [pos[0], pos[1] + length / 2, pos[2]];
  const canopy = canopyStateAt(run.events, point?.time, design.vehicle.components);
  const env = envelopeRadius(bounds.halfLength, bounds.radius);
  const canopyGeo = useMemo(() => (canopy ? canopyGeometry(canopy.diameterM, env) : null), [canopy?.diameterM, env]); // eslint-disable-line react-hooks/exhaustive-deps
  const peak = useMemo(() => run.telemetry.reduce((m, p) => Math.max(m, p.thrust || 0), 0), [run]);
  const plume = plumeStateAt(point, peak);
  const phase = flightPhaseLabel(point, run.events, canopy);
  const aft = snapshot ? motorAftStation(snapshot.vehicle, snapshot.layout) ?? length : length;
  const canopyTop = canopyGeo ? canopyGeo.rimY + canopyGeo.radius : length * 0.62;
  const half = Math.max(length * 0.5, canopyGeo?.radius ?? 0);
  const close: Box = { min: [centre[0] - half, centre[1] - length * 0.62, centre[2] - half], max: [centre[0] + half, centre[1] + canopyTop, centre[2] + half] };

  const el = (design.options.railElevationDeg * Math.PI) / 180, az = (design.options.railAzimuthDeg * Math.PI) / 180;
  const rail: Vec = place({ x: Math.cos(el) * Math.sin(az) * design.options.railLength, y: Math.cos(el) * Math.cos(az) * design.options.railLength, z: Math.sin(el) * design.options.railLength });
  const landing = path.at(-1)!;
  const down = run.terminationReason !== 'timeout' && run.events.some((e) => e.kind === 'touchdown');
  const rings = useMemo(() => { const step = nice(Math.max(20, top * 0.2)); return [1, 2, 3].map((n) => n * step); }, [top]);
  const circle = useMemo(() => Array.from({ length: 97 }, (_, i): Vec => [Math.cos((i / 48) * Math.PI), 0, Math.sin((i / 48) * Math.PI)]), []);
  const say = (v: number, kind: Parameters<typeof show>[1]) => { const x = show(v, kind, units); return `${x.text} ${x.unit}`; };
  const marks = run.events.filter((e, i, l) => l.findIndex((o) => o.kind === e.kind) === i && !['ignition', 'liftoff'].includes(e.kind));
  const rank = (k: string) => (k === 'apogee_drogue' ? 1 : k === 'touchdown' ? 2 : k === 'main' ? 3 : 4);

  return (
    <div className="st-fill">
      <Stage className="st-flight" cube={false} ground label="The simulated flight, from the pad to landing"
        overlay={<>
          {whole && <Label id="now" at={pos} rank={0} className="st-now"><i aria-hidden="true" /></Label>}
          {marks.map((e) => <Label key={e.kind} id={`ev:${e.kind}`} at={at(e.t)} rank={rank(e.kind)} className="st-mark"><button type="button" onClick={() => setScrub(e.t)}>{e.label} <b>{e.kind === 'touchdown' ? say(e.t, 'time') : say(e.altitude, 'dist')}</b></button></Label>)}
          {whole && rings.map((r) => <Label key={r} id={`ring:${r}`} at={[r * 0.707, 0, r * 0.707]} rank={8} className="st-ring"><span>{say(r, 'dist')}</span></Label>)}
          {whole && <Label id="north" at={[0, 0, -rings[1]]} rank={7} className="st-ring"><span>North</span></Label>}
        </>}>
        <StudioLight level={0.9} />
        <Sky />
        <hemisphereLight args={['#dcecf7', '#8d8f77', 1.2]} />
        <directionalLight position={[-3, 6, 4]} intensity={2} />
        <CameraRig shot={{ ...(whole ? { key: spread ? 'whole|spread' : 'whole', box: all, dir: [0.75, 0.26, 1] as Vec } : { key: `ride|${canopy?.role ?? ''}`, box: close, dir: [0.8, 0.12, 1] as Vec }), fill: 0.86, inset: { top: whole ? 76 : 20, bottom: stale ? 190 : 165 }, follow: whole ? undefined : centre }} />
        {rings.map((r) => <Line key={r} points={circle.map(([x, , z]): Vec => [x * r, 0, z * r])} color="#4d5743" lineWidth={1} transparent opacity={0.45} />)}
        <Line points={[[0, 0, 0], rail]} color="#2b3238" lineWidth={whole ? 2 : 4} />
        {legs.map((l) => <Line key={l.name} points={l.points} color={l.color} lineWidth={whole ? 3.2 : 2} transparent opacity={stale ? 0.45 : 1} />)}
        {marks.filter((e) => e.altitude > top * 0.02).map((e) => { const p = at(e.t); return <Line key={e.kind} points={[p, [p[0], 0, p[2]]]} color="#2b3238" lineWidth={1} dashed dashSize={top * 0.012} gapSize={top * 0.012} transparent opacity={0.35} />; })}
        {down && <Line points={[[0, 0, 0], [landing[0], 0, landing[2]]]} color="#0c7a63" lineWidth={2} dashed dashSize={top * 0.02} gapSize={top * 0.014} />}
        {spread && <SpreadDots points={spread.points} />}
        {spread?.r90 != null && <Line points={circle.map(([x, , z]): Vec => { const m = place({ ...spread.mean, z: 0 }); return [m[0] + x * spread.r90!, 0, m[2] + z * spread.r90!]; })} color="#b3261e" lineWidth={2} />}
        <group position={centre}>
          {canopyGeo && canopy && <CanopyModel geometry={canopyGeo} state={canopy} envelopeRadiusM={env} theme={theme} />}
          {point && snapshot && (
            <group quaternion={attitudeToThree(point.q)}>
              <group position={[0, -length / 2, 0]}><VehicleModel vehicle={snapshot.vehicle} layout={snapshot.layout} motor={motor} look={{}} /></group>
              {plume && <ExhaustPlume aftY={length / 2 - aft - 0.04} nozzleRadius={(motor?.diameter ?? bounds.radius) / 2} plume={plume} />}
            </group>
          )}
        </group>
      </Stage>
      <div className="st-play">
        {stale && <p role="status" className="st-stale">{stale}</p>}
        <div className="st-play-now">
          <b>{phase?.label ?? 'On the pad'}</b>
          {point && <><span>{say(t, 'time')}</span><span>{say(point.altitude, 'dist')} up</span><span>{say(point.speed, 'speed')}</span></>}
          {!down && <span>The simulation stopped before landing.</span>}
          <Segmented ariaLabel="Camera" size="sm" value={whole ? 'whole' : 'ride'} onChange={(v) => setWhole(v === 'whole')} options={[{ value: 'whole', label: 'Whole flight' }, { value: 'ride', label: 'Ride along' }]} />
        </div>
        <div className="st-play-row">
          <button type="button" className="st-round" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (!playing && t >= end) setScrub(0); setPlaying(!playing); }}>{playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
          <div className="st-track">
            <div aria-hidden="true">{marks.map((e) => <i key={e.kind} style={{ left: `${(e.t / end) * 100}%` }} title={e.label} />)}</div>
            <input type="range" aria-label="Flight time" aria-valuetext={say(t, 'time')} min={0} max={end} step={0.01} value={t} onChange={(e) => { setPlaying(false); setScrub(e.target.valueAsNumber); }} />
          </div>
          <button type="button" className="ws-ghost fe-text-btn" aria-label={`Playback speed ${speed} times`} onClick={() => setSpeed(speed === 1 ? 4 : speed === 4 ? 10 : 1)}>{speed}×</button>
        </div>
      </div>
    </div>
  );
}
