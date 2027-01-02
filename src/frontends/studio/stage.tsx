/**
 * The 3D stage the Studio viewers share: one canvas, one camera that only moves
 * when asked, and labels that are real HTML (so they can be read, focused and
 * typed into) pinned to points in the scene.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, GizmoHelper, GizmoViewcube, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { create } from 'zustand';
import type { RocketVehicle } from '../../core/types';
import { useSizingPreview } from '../../console/shell/sizingGesture';
import { useWS } from '../../console/store';
import { usePreviewVehicle } from '../../console/hooks';
import { useLayoutSnapshot } from '../../console/viewport/layout';
import { canUseWebGL } from '../../console/viewport/webgl';
import { ensureStageRenderer, releaseStageRenderer } from './stageRenderer';

export type Vec = [number, number, number];
export interface Box { min: Vec; max: Vec }
export const FOV = 28;

/** Distance from which every corner of `box` fits the view with `fill` of it used. `tall` is the share of the height that is clear. */
export function fitDistance(box: Box, dir: THREE.Vector3, aspect: number, fill = 0.8, tall = 1): number {
  const centre = new THREE.Vector3(...box.min).add(new THREE.Vector3(...box.max)).multiplyScalar(0.5);
  const fwd = dir.clone().normalize().negate();
  const up = Math.abs(fwd.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
  const top = new THREE.Vector3().crossVectors(right, fwd);
  const tan = Math.tan((FOV * Math.PI) / 360) * fill;
  const th = tan * aspect, tv = tan * tall;
  let need = 0.05;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(box[i & 1 ? 'max' : 'min'][0], box[i & 2 ? 'max' : 'min'][1], box[i & 4 ? 'max' : 'min'][2]).sub(centre);
    const depth = p.dot(fwd);
    need = Math.max(need, Math.abs(p.dot(right)) / th - depth, Math.abs(p.dot(top)) / tv - depth);
  }
  return need;
}

// ── Labels ──────────────────────────────────────────────────────────────────

/** `free` sits on its point. `top` / `bottom` line up in rows clear of the model, with a leader back to it. */
export type Lane = 'free' | 'top' | 'bottom';
interface Pin { el: HTMLElement; at: Vec; lane: Lane; rank: number }
interface Pins { map: Map<string, Pin>; wake: () => void; setWake: (f: () => void) => void }
const PinContext = createContext<Pins | null>(null);

export function PinProvider({ children }: { children: ReactNode }) {
  const pins = useMemo<Pins>(() => {
    let wake = () => {};
    return { map: new Map(), wake: () => wake(), setWake: (f) => { wake = f; } };
  }, []);
  return <PinContext.Provider value={pins}>{children}</PinContext.Provider>;
}

/** Pins its child to a point. A lower `rank` wins when two free labels would overlap; rank 0 is never hidden. */
export function Label({ id, at, lane = 'free', rank = 0, className = '', style, children }: {
  id: string; at: Vec; lane?: Lane; rank?: number; className?: string; style?: CSSProperties; children: ReactNode;
}) {
  const pins = useContext(PinContext)!;
  const el = useRef<HTMLDivElement>(null);
  const [x, y, z] = at;
  useEffect(() => {
    pins.map.set(id, { el: el.current!, at: [x, y, z], lane, rank });
    pins.wake();
    return () => { pins.map.delete(id); };
  }, [pins, id, x, y, z, lane, rank]);
  return <div ref={el} className={`st-pin ${className}`} data-lane={lane} style={{ visibility: 'hidden', ...style }}>{children}</div>;
}

const ROW = 40;

function PinDriver({ pins }: { pins: Pins }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { pins.setWake(invalidate); invalidate(); return () => pins.setWake(() => {}); }, [pins, invalidate]);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    camera.updateMatrixWorld();
    const placed = [...pins.map.values()].map((p) => {
      v.set(...p.at).project(camera);
      return { p, x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height, seen: v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2, w: p.el.offsetWidth, h: p.el.offsetHeight };
    });
    const show = (el: HTMLElement, on: boolean) => { const next = on ? 'visible' : 'hidden'; if (el.style.visibility !== next) el.style.visibility = next; };
    for (const lane of ['top', 'bottom'] as const) {
      const items = placed.filter((i) => i.p.lane === lane && i.seen).sort((a, b) => a.x - b.x);
      placed.filter((i) => i.p.lane === lane && !i.seen).forEach((i) => show(i.p.el, false));
      const edge = lane === 'top' ? Math.min(...items.map((i) => i.y)) - 34 : Math.max(...items.map((i) => i.y)) + 34;
      // A row is free when the label fits, and no pointer line would run through a label.
      const set: { x0: number; x1: number; x: number; row: number }[] = [];
      for (const i of items) {
        if (i.w === 0) continue;
        const left = Math.max(12, Math.min(size.width - i.w - 12, i.x - i.w / 2));
        const box = { x0: left - 7, x1: left + i.w + 7, x: i.x };
        const blocked = (row: number) => set.some((o) => (o.row === row ? box.x0 < o.x1 && box.x1 > o.x0 : o.row > row ? o.x > box.x0 && o.x < box.x1 : box.x > o.x0 && box.x < o.x1));
        const rows = Math.max(-1, ...set.map((o) => o.row)) + 1;
        let row = 0;
        while (row < rows && blocked(row)) row += 1;
        set.push({ ...box, row });
        const y = lane === 'top' ? Math.max(8, edge - row * ROW - i.h) : Math.min(size.height - i.h - 8, edge + row * ROW);
        i.p.el.style.transform = `translate(${left.toFixed(1)}px, ${y.toFixed(1)}px)`;
        i.p.el.style.setProperty('--stem', `${Math.max(0, lane === 'top' ? i.y - y - i.h : y - i.y).toFixed(1)}px`);
        i.p.el.style.setProperty('--stem-x', `${(i.x - left).toFixed(1)}px`);
        show(i.p.el, true);
      }
    }
    const taken: number[][] = [];
    for (const i of placed.filter((q) => q.p.lane === 'free').sort((a, b) => a.p.rank - b.p.rank)) {
      const box = [i.x - 6, i.y - i.h / 2 - 2, i.x + i.w + 6, i.y + i.h / 2 + 2];
      const clash = i.p.rank > 0 && taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      show(i.p.el, i.seen && !clash);
      if (!i.seen || clash) continue;
      if (i.w > 0) taken.push(box);
      i.p.el.style.transform = `translate(${i.x.toFixed(1)}px, ${i.y.toFixed(1)}px)`;
    }
  });
  return null;
}

// ── Camera ──────────────────────────────────────────────────────────────────

interface Orbit { target: THREE.Vector3; update: () => void; addEventListener: (t: string, f: () => void) => void; removeEventListener: (t: string, f: () => void) => void }
export interface Shot { /** The camera moves only when this changes. */ key: string; box: Box; dir?: Vec; fill?: number; /** Pixels covered by panels, which the framed box stays clear of. */ inset?: { top: number; bottom: number; side?: number }; /** A moving point the camera travels with, keeping its distance and angle. */ follow?: Vec }

/** Eases to a new shot, then leaves the camera alone: edits never move it, and touching it cancels the move. */
export function CameraRig({ shot }: { shot: Shot }) {
  const { camera, size, invalidate } = useThree();
  const controls = useThree((s) => s.controls) as unknown as Orbit | null;
  const latest = useRef(shot);
  latest.current = shot;
  const move = useRef<{ from: THREE.Vector3; t0: THREE.Vector3; d: THREE.Vector3; start: number; ms: number } | null>(null);
  const top = shot.inset?.top ?? 0, bottom = shot.inset?.bottom ?? 0;
  useEffect(() => {
    const c = camera as THREE.PerspectiveCamera;
    c.setViewOffset(size.width, size.height, 0, (bottom - top) / 2, size.width, size.height);
    invalidate();
  }, [camera, size.width, size.height, top, bottom, invalidate]);
  const touched = useRef(false);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!controls) return;
    const start = () => { touched.current = true; move.current = null; };
    controls.addEventListener('start', start);
    return () => controls.removeEventListener('start', start);
  }, [controls]);
  useEffect(() => {
    if (!controls || size.width < 2 || size.height < 2) return;
    const fresh = last.current !== shot.key;
    if (!fresh && touched.current) return;
    const first = last.current === null;
    last.current = shot.key;
    if (fresh) touched.current = false;
    const { dir } = latest.current;
    const d = dir ? new THREE.Vector3(...dir).normalize() : camera.position.clone().sub(controls.target).normalize();
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    move.current = { from: camera.position.clone(), t0: controls.target.clone(), d, start: performance.now(), ms: first || !fresh || calm ? 0 : 520 };
    invalidate();
  }, [shot.key, controls, size.width, size.height, camera, invalidate]);
  // One place moves the camera, so a step is never counted twice and the subject cannot drift out of view.
  const followed = useRef<THREE.Vector3 | null>(null);
  const [fx, fy, fz] = shot.follow ?? [0, 0, 0];
  useEffect(() => { invalidate(); }, [fx, fy, fz, invalidate]);
  useFrame(() => {
    if (!controls) return;
    const m = move.current;
    const now = latest.current.follow ? new THREE.Vector3(...latest.current.follow) : null;
    if (!m && now && followed.current && !now.equals(followed.current)) {
      const step = now.clone().sub(followed.current);
      camera.position.add(step); controls.target.add(step); controls.update();
    }
    followed.current = now;
    if (!m) return;
    const p = m.ms === 0 ? 1 : Math.min(1, (performance.now() - m.start) / m.ms);
    const k = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
    // Aimed afresh every frame, so a rocket that moves meanwhile is still caught.
    const { box, fill, inset } = latest.current;
    const t1 = new THREE.Vector3(...box.min).add(new THREE.Vector3(...box.max)).multiplyScalar(0.5);
    const clear = Math.max(0.3, 1 - ((inset?.top ?? 0) + (inset?.bottom ?? 0)) / size.height);
    const side = Math.min(size.width / 4, inset?.side ?? 0);
    const to = t1.clone().addScaledVector(m.d, fitDistance(box, m.d, (size.width - 2 * side) / size.height, fill, clear));
    // Travel on an arc around the target, so a turn never cuts through the rocket.
    const a = m.from.clone().sub(m.t0), b = to.clone().sub(t1);
    const ra = a.length(), rb = b.length();
    const turn = new THREE.Quaternion().setFromUnitVectors(a.normalize(), b.normalize());
    const dir = a.applyQuaternion(new THREE.Quaternion().slerp(turn, k));
    controls.target.lerpVectors(m.t0, t1, k);
    camera.position.copy(controls.target).addScaledVector(dir, ra * (rb / ra) ** k);
    controls.update();
    if (p >= 1) { move.current = null; camera.position.copy(to); controls.target.copy(t1); controls.update(); }
    invalidate();
  }, -2);
  return null;
}

/** Near and far planes that follow the zoom, from a fin edge to a kilometre-high path. */
export function AdaptiveClip() {
  const controls = useThree((s) => s.controls) as unknown as Orbit | null;
  useFrame(({ camera }) => {
    const c = camera as THREE.PerspectiveCamera;
    const d = controls ? c.position.distanceTo(controls.target) : c.position.length();
    const near = Math.max(0.005, d / 60), far = Math.max(60, d * 400);
    if (Math.abs(near / c.near - 1) > 0.05 || Math.abs(far / c.far - 1) > 0.05) { c.near = near; c.far = far; c.updateProjectionMatrix(); }
  }, -1);
  return null;
}

export function StudioLight({ level = 1 }: { level?: number }) {
  return (
    <Environment resolution={256} frames={1} background={false} environmentIntensity={level}>
      <Lightformer form="rect" intensity={5} color="#ffffff" scale={[9, 1.1, 1]} position={[1.5, 3, 2.4]} />
      <Lightformer form="rect" intensity={2.4} color="#dfe9f2" scale={[1.4, 6, 1]} position={[-4, 1, -2]} />
      <Lightformer form="rect" intensity={1.4} color="#ffffff" scale={[10, 10, 1]} position={[0, 7, 0]} />
      <Lightformer form="rect" intensity={0.8} color="#ffffff" scale={[9, 2, 1]} position={[0, -1.4, 4]} />
    </Environment>
  );
}

export function Stage({ children, overlay, cube = true, ground = false, far = false, zoomToCursor = false, className = '', onMiss, label }: {
  children: ReactNode; overlay?: ReactNode; cube?: boolean; /** Keep the camera above the horizon. */ ground?: boolean; /** Draw from arm's length to the horizon at once, for real ground. */ far?: boolean; zoomToCursor?: boolean; className?: string; onMiss?: () => void; label: string;
}) {
  const [ok, setOk] = useState(() => canUseWebGL());
  const [epoch, setEpoch] = useState(0);
  const light = useWS().theme === 'light';
  const pins = useContext(PinContext)!;
  const hostRef = useRef<HTMLDivElement | null>(null);
  // A drag across empty space turns the camera; only a still click clears the selection.
  const down = useRef({ x: 0, y: 0 });
  const shared = useMemo(() => (ok ? ensureStageRenderer(far) : null), [ok, far, epoch]);
  const unavailable = !ok || shared === null;

  useEffect(() => {
    if (!shared) return;
    const { canvas } = shared;
    const onLost = (e: Event) => {
      e.preventDefault();
      if (canvas.isConnected) setOk(false);
    };
    const onRestored = () => {
      if (canvas.isConnected) {
        setOk(true);
        setEpoch((n) => n + 1);
      }
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    return () => {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
    };
  }, [shared]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !shared || unavailable) return;
    const { canvas } = shared;
    if (canvas.parentElement !== host) host.prepend(canvas);
    return () => {
      if (canvas.parentElement === host) canvas.remove();
    };
  }, [shared, unavailable]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !shared || unavailable) return;
    for (const canvas of Array.from(host.querySelectorAll('canvas'))) {
      if (canvas === shared.canvas) continue;
      canvas.style.visibility = 'hidden';
      canvas.setAttribute('aria-hidden', 'true');
    }
  });

  if (unavailable) {
    return (
      <div className={`st-stage ${className}`} role="alert">
        <div className="st-lost"><p>The 3D view stopped. Your rocket is safe, and every tool still works.</p>
          <button type="button" className="ws-ghost fe-text-btn" onClick={() => { releaseStageRenderer(far); setOk(canUseWebGL(true)); setEpoch((n) => n + 1); }}>Restore the 3D view</button></div>
      </div>
    );
  }
  return (
    <div ref={hostRef} className={`st-stage ${className}`} role="group" aria-label={label} onPointerDownCapture={(e) => { down.current = { x: e.clientX, y: e.clientY }; }}>
      <Canvas key={`${far ? 'far' : 'std'}:${epoch}`} frameloop="demand" dpr={[1, 2]} gl={shared.renderer} eventSource={hostRef} style={{ position: 'absolute', inset: 0 }}
        camera={{ fov: FOV, near: far ? 0.1 : 0.02, far: far ? 400_000 : 100, position: [1, 1.2, 4] }}
        onPointerMissed={(e) => { if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) < 4) onMiss?.(); }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.toneMappingExposure = 1;
        }}>
        {children}
        <OrbitControls makeDefault zoomToCursor={zoomToCursor} enableDamping dampingFactor={0.12} maxPolarAngle={ground ? Math.PI * 0.49 : Math.PI} />
        {!far && <AdaptiveClip />}
        <PinDriver pins={pins} />
        {cube && (
          <GizmoHelper alignment="bottom-right" margin={[58, 58]}>
            <group scale={0.72}>
              <GizmoViewcube color={light ? '#dce3ec' : '#333b43'} textColor={light ? '#0f172a' : '#e6ebf0'} strokeColor={light ? '#475569' : '#6d7985'} hoverColor={light ? '#bae6fd' : '#22616e'} opacity={0.96} />
            </group>
          </GizmoHelper>
        )}
      </Canvas>
      <div className="st-pins">{overlay}</div>
    </div>
  );
}

// ── The rocket on the stage ─────────────────────────────────────────────────

/** The design as drawn right now, following a drag before it is committed. */
const useFit = create<{ n: number }>(() => ({ n: 0 }));
export const refit = (): void => useFit.setState((f) => ({ n: f.n + 1 }));

export function useStageRocket() {
  const s = useWS();
  const vehicle = usePreviewVehicle();
  const sizing = useSizingPreview((p) => p.edit?.project.vehicle);
  const drawn: RocketVehicle = sizing?.id === vehicle.id ? sizing : vehicle;
  const snapshot = useLayoutSnapshot(drawn, s.design.aeroModel);
  const fit = useFit((f) => f.n);
  // The nose stays put while you edit; the rocket is centred again only on Fit.
  const anchor = useRef<{ key: string; length: number } | null>(null);
  const key = `${vehicle.id}|${fit}`;
  if (snapshot && anchor.current?.key !== key) anchor.current = { key, length: snapshot.layout.length };
  const noseX = (anchor.current?.length ?? 1) / 2;
  return { s, snapshot, noseX, fit, sizing: sizing !== undefined, motor: s.motor() ?? undefined };
}
