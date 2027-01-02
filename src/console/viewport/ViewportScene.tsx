/**
 * Lazy-loaded Three.js / React Three Fiber 3D scene for `Viewport`. Keeping
 * all Three.js, drei, and R3F imports in this module lets the workstation shell
 * paint without waiting for the ~1 MB 3D stack on cold load.
 */
import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Grid, GizmoHelper, GizmoViewcube, Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import type { RocketVehicle } from '../../core/types';
import type { MotorSpec } from '../../propulsion/motorDatabase';
import type { AeroModelSelection } from '../../application/aeroModel';
import { LastRunOutline } from './LastRunOutline';
import { attitudeToThree, motorAftStation, VehicleModel } from './Vehicle3D';
import { useLayoutSnapshot, type LayoutSnapshot, type Look } from './layout';
import { vehicleBounds, type Bounds } from './appearance';
import {
  FIT_FRACTION, FULL_VIEW, cameraBox, convexHull, editNeedsRefit, envelopePoints, envelopeRadius, framePoints, ndcBoxToPixels,
  pixelsToNdcBox, projectedBox, projectedFraction, projectedPoints, rotatePoints, silhouettePoints, upFor, type Rect, type Vector,
} from './framing';
import { viewcubeRect } from './overlays';
import { ensureViewportRenderer, releaseViewportRenderer } from './viewportRenderer';
import { useSizingPreview } from '../shell/sizingGesture';
import { useSessionStore } from '../../state/session';
import { canopyAnimationProfile, canopyGeometry, canopyPoints, type CanopyAnimationState, type OpenCanopy } from './canopy';
import { CanopyModel, ExhaustPlume } from './FlightEffects';
import { FlightWorld, type FlightViewportProps } from './FlightWorld';
import type { PlumeState } from '../stages/flightPlayback';
import {
  deviceDpr,
  FULL_CUBE,
  MAX_QUALITY,
  nextQuality,
  renderDpr,
  type CubeSize,
  type QualityState,
  type ViewPreset,
} from './ViewportQuality';

const FIT_FOV = 32;
/** Degrees the camera must turn before the orbit probe counts a change. */
const ORBIT_TURN_EPSILON = 1;
/** Cube-map resolution for the procedural studio environment (CPU blend once). */
const ENV_RESOLUTION = 256;
/** A frame interval longer than this is an idle gap of the demand loop, not a slow frame. */
const IDLE_GAP_S = 0.1;
/** Frame intervals averaged before the quality level moves. */
const QUALITY_WINDOW = 30;

const DIRECTIONS: Record<'horizontal' | 'upright', Record<ViewPreset, [number, number, number]>> = {
  horizontal: { iso: [0.18, 0.32, 0.82], side: [0, 0, 1], top: [0, 1, 0.001], aft: [-1, 0, 0.001] },
  upright: { iso: [0.62, 0.2, 0.62], side: [0, 0, 1], top: [0.001, 1, 0], aft: [0.001, -1, 0] },
};

interface OrbitLike {
  object: THREE.PerspectiveCamera;
  target: THREE.Vector3;
  update: () => void;
  addEventListener?: (type: 'start' | 'change' | 'end', listener: () => void) => void;
  removeEventListener?: (type: 'start' | 'change' | 'end', listener: () => void) => void;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

const StudioEnvironment = memo(function StudioEnvironment() {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => { invalidate(); }, [invalidate]);
  return (
    <Environment resolution={ENV_RESOLUTION} frames={1} background={false} environmentIntensity={1}>
      <Lightformer form="rect" intensity={4} color="#FFFFFF" scale={[7, 1.2, 1]} position={[2.6, 2.2, 2.4]} />
      <Lightformer form="rect" intensity={2.0} color="#CFE8FF" scale={[1.0, 6, 1]} position={[-3.0, 1.0, -2.6]} />
      <Lightformer form="rect" intensity={1.1} color="#FFFFFF" scale={[9, 9, 1]} position={[0.6, 6, 1.2]} />
      <Lightformer form="rect" intensity={0.45} color="#9FB6CC" scale={[7, 3, 1]} position={[0, -2.6, 2.8]} />
    </Environment>
  );
});

function untoneMapped(mesh: THREE.Mesh | null): void {
  const material = mesh?.material;
  if (material && !Array.isArray(material) && material.toneMapped) {
    material.toneMapped = false;
    material.needsUpdate = true;
  }
}

function QualityMonitor({ level, onChange }: { level: number; onChange: (level: number) => void }) {
  const controls = useThree((state) => state.controls) as unknown as {
    addEventListener?: (type: 'start' | 'end', listener: () => void) => void;
    removeEventListener?: (type: 'start' | 'end', listener: () => void) => void;
  } | null;
  const active = useRef(false);
  const samples = useRef<number[]>([]);
  const state = useRef<QualityState>({ level, fast: 0 });
  if (state.current.level !== level) state.current = { level, fast: 0 };
  useEffect(() => {
    if (!controls?.addEventListener) return;
    const start = () => { active.current = true; samples.current = []; };
    const end = () => { active.current = false; samples.current = []; };
    controls.addEventListener('start', start);
    controls.addEventListener('end', end);
    return () => {
      controls.removeEventListener?.('start', start);
      controls.removeEventListener?.('end', end);
    };
  }, [controls]);
  useFrame((_, delta) => {
    if (!active.current || delta <= 0 || delta > IDLE_GAP_S) return;
    samples.current.push(delta);
    if (samples.current.length < QUALITY_WINDOW) return;
    const mean = samples.current.reduce((sum, value) => sum + value, 0) / samples.current.length;
    samples.current = [];
    const previous = state.current.level;
    state.current = nextQuality(state.current, mean);
    if (state.current.level !== previous) onChange(state.current.level);
  });
  return null;
}

interface FitFrame {
  direction: Vector; distance: number; shift: Vector;
  fov: number; aspect: number; width: number; height: number;
}

function writeFrameReport(el: HTMLElement | null, frame: FitFrame | null, points: readonly Vector[], pose: { w: number; x: number; y: number; z: number } | null, attitudeLabel: string): void {
  if (!el || !frame || points.length < 2) return;
  const posed = pose ? rotatePoints(points, pose) : points;
  const canvas = { width: frame.width, height: frame.height };
  const box = projectedBox(posed, frame.direction, frame.fov, frame.aspect, frame.distance, frame.shift);
  const px = ndcBoxToPixels(box, canvas);
  const screen = projectedPoints(posed, frame.direction, frame.fov, frame.aspect, frame.distance, frame.shift, canvas);
  const hull = convexHull(screen);
  el.setAttribute('data-rocket-bbox', `${px.x0.toFixed(1)},${px.y0.toFixed(1)},${px.x1.toFixed(1)},${px.y1.toFixed(1)}`);
  el.setAttribute('data-rocket-hull', hull.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
  el.setAttribute('data-pose-q', attitudeLabel);
}

function CameraFit({ preset, nonce, fitNonce, vehicleKey, bounds, points, extra, upright, flight = null, overlays, chromeReady, reserveGizmo, cube = FULL_CUBE, frame, attitude, probe }: {
  preset: ViewPreset; nonce: number;
  extra: readonly Vector[];
  fitNonce: number;
  vehicleKey: string;
  bounds: Bounds; points: readonly Vector[]; upright: boolean;
  flight?: FlightViewportProps | null;
  overlays: readonly Rect[]; chromeReady: boolean;
  reserveGizmo: boolean;
  cube?: CubeSize;
  frame: RefObject<FitFrame | null>;
  attitude: RefObject<{ w: number; x: number; y: number; z: number } | null>;
  probe: RefObject<HTMLDivElement | null>;
}) {
  const { camera, controls, size } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera;
    controls: OrbitLike | null;
    size: { width: number; height: number };
  };
  const invalidate = useThree((state) => state.invalidate);
  const lastKey = useRef<string | null>(null);
  const lastFitNonce = useRef(fitNonce);
  const lastContext = useRef<{ width: number; height: number; overlays: readonly Rect[]; chromeReady: boolean; reserveGizmo: boolean; controls: OrbitLike | null } | null>(null);
  const lastWorld = useRef<Vector[] | null>(null);
  const lastRegion = useRef<Rect | null>(null);
  const refits = useRef(0);
  const lastFit = useRef(0);
  const zoom = useRef(1);
  const writing = useRef(false);
  const liveDir = useRef<THREE.Vector3 | null>(null);
  const orbitVersion = useRef(0);
  const orbitTurned = useRef(0);
  const cameraEase = useRef<{
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    startMs: number;
    durationMs: number;
  } | null>(null);

  useFrame(() => {
    const active = cameraEase.current;
    if (!active) return;
    const elapsed = performance.now() - active.startMs;
    const p = Math.min(1, Math.max(0, elapsed / active.durationMs));
    const k = 1 - Math.pow(1 - p, 3);
    camera.position.lerpVectors(active.fromPos, active.toPos, k);
    controls?.target.lerpVectors(active.fromTarget, active.toTarget, k);
    writing.current = true;
    controls?.update();
    writing.current = false;
    camera.updateMatrixWorld();
    if (p >= 1) {
      cameraEase.current = null;
    } else {
      invalidate();
    }
  });

  useEffect(() => {
    const el = probe.current;
    if (el) {
      el.setAttribute('data-orbit-version', String(orbitVersion.current));
      el.setAttribute('data-orbit-turned', orbitTurned.current.toFixed(2));
    }
    if (!controls?.addEventListener) return;
    liveDir.current = controls.object.position.clone().sub(controls.target).normalize();
    const onChange = () => {
      const direction = controls.object.position.clone().sub(controls.target).normalize();
      const previous = liveDir.current;
      liveDir.current = direction;
      if (writing.current) return;
      cameraEase.current = null;
      if (previous) {
        const degrees = THREE.MathUtils.radToDeg(direction.angleTo(previous));
        if (degrees > ORBIT_TURN_EPSILON) {
          orbitVersion.current += 1;
          orbitTurned.current += degrees;
          probe.current?.setAttribute('data-orbit-version', String(orbitVersion.current));
          probe.current?.setAttribute('data-orbit-turned', orbitTurned.current.toFixed(2));
        }
      }
      if (lastFit.current <= 1e-6) return;
      const distance = controls.object.position.distanceTo(controls.target);
      zoom.current = clamp(distance / lastFit.current, 0.4, 3);
    };
    controls.addEventListener('change', onChange);
    return () => controls.removeEventListener?.('change', onChange);
  }, [controls, probe]);

  const wholeFlight = flight !== null && flight.cameraMode === 'whole';
  const padCamera = flight !== null && flight.cameraMode === 'pad';
  const flightKey = flight ? `${flight.cameraMode}|${flight.run.runNumber}|${flight.run.at}` : '';

  useEffect(() => {
    if (padCamera) return;
    if (size.width <= 0 || size.height <= 0) return;
    const activePoints = wholeFlight ? flight.trajectory.hullPoints : points;
    if (activePoints.length < 2) return;
    if (upright && !chromeReady) return;
    const aspect = size.width / size.height;
    if (camera.aspect !== aspect) { camera.aspect = aspect; camera.updateProjectionMatrix(); }

    const key = `${preset}|${nonce}|${upright ? 'upright' : 'horizontal'}|${vehicleKey}|${flightKey}`;
    const snap = lastKey.current !== key;
    const fitRequested = !snap && lastFitNonce.current !== fitNonce;
    const previous = lastContext.current;
    const resized = previous === null || previous.width !== size.width || previous.height !== size.height
      || previous.overlays !== overlays || previous.chromeReady !== chromeReady || previous.reserveGizmo !== reserveGizmo
      || previous.controls !== controls;
    const base = wholeFlight
      ? new THREE.Vector3(flight.trajectory.center[0], flight.trajectory.center[1], flight.trajectory.center[2])
      : new THREE.Vector3(0, upright ? bounds.halfLength : 0, 0);
    const envelope = wholeFlight
      ? activePoints
      : upright
        ? [...envelopePoints(envelopeRadius(bounds.halfLength, bounds.radius)), ...extra]
        : [];
    const world: Vector[] = upright
      ? envelope.map((p) => ({ x: p.x + base.x, y: p.y + base.y, z: p.z + base.z }))
      : [...activePoints];
    const target = base.clone();
    const direction = new THREE.Vector3(...DIRECTIONS[upright ? 'upright' : 'horizontal'][preset]).normalize();
    const orbitTarget = controls?.target ?? base;
    const current = camera.position.clone().sub(orbitTarget);
    const currentDistance = current.length();
    if (!snap && currentDistance > 1e-4) direction.copy(current).normalize();

    const reason: 'snap' | 'fit' | 'resize' | 'edit' = snap ? 'snap' : fitRequested ? 'fit' : resized ? 'resize' : 'edit';
    if (reason === 'edit') {
      const view = lastRegion.current ? pixelsToNdcBox(lastRegion.current, size) : FULL_VIEW;
      const before = lastWorld.current === null ? null : cameraBox(lastWorld.current, camera);
      const after = cameraBox(world, camera);
      if (!editNeedsRefit(before, after, view)) {
        lastWorld.current = world;
        const gizmo = reserveGizmo ? [viewcubeRect(size.width, size.height, cube.margin, cube.size)] : [];
        const fit = upright
          ? framePoints(envelope, direction, camera.fov, size, reserveGizmo ? [...overlays, ...gizmo] : overlays, FIT_FRACTION).distance
          : framePoints(activePoints, direction, camera.fov, size, gizmo, FIT_FRACTION).distance;
        if (fit > 1e-6 && currentDistance > 1e-4) {
          lastFit.current = fit;
          zoom.current = clamp(currentDistance / fit, 0.4, 3);
        }
        const shift = orbitTarget.clone().sub(base);
        frame.current = {
          direction: { x: direction.x, y: direction.y, z: direction.z },
          distance: currentDistance,
          shift: { x: shift.x, y: shift.y, z: shift.z },
          fov: camera.fov,
          aspect,
          width: size.width,
          height: size.height,
        };
        const live = attitude.current;
        const scene = live && !wholeFlight ? attitudeToThree(live) : null;
        writeFrameReport(
          probe.current, frame.current, activePoints,
          scene ? { w: scene.w, x: scene.x, y: scene.y, z: scene.z } : null,
          live ? `${live.w.toFixed(6)},${live.x.toFixed(6)},${live.y.toFixed(6)},${live.z.toFixed(6)}` : '',
        );
        const el = probe.current;
        if (el) {
          el.setAttribute('data-camera-refit', 'hold');
          el.setAttribute('data-camera-length', (bounds.halfLength * 2).toFixed(4));
          const span = projectedFraction(activePoints, direction, camera.fov, aspect, currentDistance);
          el.setAttribute('data-fit-fraction', Math.max(span.x, span.y).toFixed(4));
        }
        invalidate();
        return;
      }
    }

    if (reason !== 'resize') zoom.current = 1;
    let distance: number;
    let region: Rect = { x0: 0, y0: 0, x1: size.width, y1: size.height };
    const shift = new THREE.Vector3();
    let achieved: { x: number; y: number };
    if (upright) {
      const free = reserveGizmo ? [...overlays, viewcubeRect(size.width, size.height, cube.margin, cube.size)] : overlays;
      const framed = framePoints(envelope, direction, camera.fov, size, free, FIT_FRACTION);
      lastFit.current = framed.distance;
      shift.set(framed.shift.x, framed.shift.y, framed.shift.z).multiplyScalar(zoom.current);
      region = framed.region;
      distance = Math.max(framed.distance * zoom.current, 1e-3);
      achieved = framed.span;
    } else {
      const gizmo = reserveGizmo ? viewcubeRect(size.width, size.height, cube.margin, cube.size) : null;
      const baseFramed = framePoints(activePoints, direction, camera.fov, size, [], FIT_FRACTION);
      lastFit.current = baseFramed.distance;
      distance = Math.max(baseFramed.distance * zoom.current, 1e-3);
      achieved = baseFramed.span;
      // Check actual Three.js screen projection against the bottom-right ViewCube.
      // Only when the centered fit collides with the ViewCube (e.g. short Split 3D+2D
      // pane), shrink the horizontal safe region to `[0, gizmo.x0 - 8]` and shift the
      // camera/target right (`+trueRight`) so the rocket moves cleanly left of the cube.
      if (gizmo) {
        const fwd = direction.clone().negate().normalize();
        const upVec = new THREE.Vector3(...upFor(direction)).normalize();
        const trueRight = new THREE.Vector3().crossVectors(fwd, upVec).normalize();
        const trueUp = new THREE.Vector3().crossVectors(trueRight, fwd).normalize();
        const tanV = Math.tan((camera.fov * Math.PI) / 360);
        const tanH = tanV * aspect;
        const projectPx = (dist: number, shiftVec: THREE.Vector3): Rect => {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const pt of activePoints) {
            const dx = pt.x - shiftVec.x;
            const dy = pt.y - shiftVec.y;
            const dz = pt.z - shiftVec.z;
            const depth = dist + dx * fwd.x + dy * fwd.y + dz * fwd.z;
            if (depth <= 1e-6) return { x0: 0, y0: 0, x1: size.width, y1: size.height };
            const nx = (dx * trueRight.x + dy * trueRight.y + dz * trueRight.z) / (depth * tanH);
            const ny = (dx * trueUp.x + dy * trueUp.y + dz * trueUp.z) / (depth * tanV);
            const px = ((nx + 1) / 2) * size.width;
            const py = ((1 - ny) / 2) * size.height;
            if (px < x0) x0 = px;
            if (px > x1) x1 = px;
            if (py < y0) y0 = py;
            if (py > y1) y1 = py;
          }
          return { x0, y0, x1, y1 };
        };
        const initialPx = projectPx(distance, shift);
        const pad = 8;
        const hitsGizmo = initialPx.x1 > gizmo.x0 - pad
          && initialPx.x0 < gizmo.x1 + pad
          && initialPx.y1 > gizmo.y0 - pad
          && initialPx.y0 < gizmo.y1 + pad;
        if (hitsGizmo && gizmo.x0 > 80) {
          const safeX1 = gizmo.x0 - pad;
          region = { x0: 0, y0: 0, x1: safeX1, y1: size.height };
          const maxSpanPx = safeX1 * FIT_FRACTION;
          const curSpanPx = Math.max(1, initialPx.x1 - initialPx.x0);
          if (curSpanPx > maxSpanPx) {
            distance *= curSpanPx / maxSpanPx;
            lastFit.current = distance / zoom.current;
          }
          const scaledPx = projectPx(distance, shift);
          const curCenterX = (scaledPx.x0 + scaledPx.x1) / 2;
          const targetCenterX = safeX1 / 2;
          // Moving camera & target by +trueRight shifts the rocket LEFT on screen.
          const deltaNdcX = ((curCenterX - targetCenterX) / Math.max(size.width, 1)) * 2;
          const worldShift = deltaNdcX * distance * tanH;
          shift.addScaledVector(trueRight, worldShift);
          const finalPx = projectPx(distance, shift);
          achieved = {
            x: (finalPx.x1 - finalPx.x0) / Math.max(size.width, 1),
            y: (finalPx.y1 - finalPx.y0) / Math.max(size.height, 1),
          };
        }
      }
    }

    if (wholeFlight) {
      camera.near = Math.max(0.05, distance / 80);
      camera.far = Math.max(60_000, flight.trajectory.top * 35, distance * 250);
      camera.updateProjectionMatrix();
    } else if (flight) {
      camera.near = 0.01;
      camera.far = Math.max(60_000, flight.trajectory.top * 35);
      camera.updateProjectionMatrix();
    }

    target.add(shift);
    const desiredPos = target.clone().addScaledVector(direction, distance);
    const shouldEase = upright && !wholeFlight && reason === 'edit' && camera.position.distanceTo(desiredPos) > 1e-3;
    if (shouldEase) {
      cameraEase.current = {
        fromPos: camera.position.clone(),
        toPos: desiredPos,
        fromTarget: (controls?.target ?? base).clone(),
        toTarget: target.clone(),
        startMs: performance.now(),
        durationMs: 280,
      };
      camera.up.set(...upFor(direction));
      invalidate();
    } else {
      cameraEase.current = null;
      camera.position.copy(desiredPos);
      camera.up.set(...upFor(direction));
      controls?.target.copy(target);
      writing.current = true;
      controls?.update();
      writing.current = false;
      camera.updateMatrixWorld();
      invalidate();
    }
    lastKey.current = key;
    lastFitNonce.current = fitNonce;
    lastContext.current = { width: size.width, height: size.height, overlays, chromeReady, reserveGizmo, controls };
    lastWorld.current = world;
    lastRegion.current = region;
    refits.current += 1;

    frame.current = {
      direction: { x: direction.x, y: direction.y, z: direction.z },
      distance,
      shift: { x: shift.x, y: shift.y, z: shift.z },
      fov: camera.fov,
      aspect,
      width: size.width,
      height: size.height,
    };
    const live = attitude.current;
    const scene = live && !wholeFlight ? attitudeToThree(live) : null;
    if (upright) {
      writeFrameReport(
        probe.current, frame.current, activePoints,
        scene ? { w: scene.w, x: scene.x, y: scene.y, z: scene.z } : null,
        live ? `${live.w.toFixed(6)},${live.x.toFixed(6)},${live.y.toFixed(6)},${live.z.toFixed(6)}` : '',
      );
    } else if (probe.current && activePoints.length >= 2) {
      const projected = activePoints.map((pt) => {
        const v = new THREE.Vector3(pt.x, pt.y, pt.z).project(camera);
        return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
      });
      const x0 = Math.min(...projected.map((p) => p.x));
      const y0 = Math.min(...projected.map((p) => p.y));
      const x1 = Math.max(...projected.map((p) => p.x));
      const y1 = Math.max(...projected.map((p) => p.y));
      const hull = convexHull(projected);
      probe.current.setAttribute('data-rocket-bbox', `${x0.toFixed(1)},${y0.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)}`);
      probe.current.setAttribute('data-rocket-hull', hull.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
      probe.current.setAttribute('data-pose-q', '');
    }

    const el = probe.current;
    if (el) {
      el.setAttribute('data-camera-dir', `${direction.x.toFixed(4)},${direction.y.toFixed(4)},${direction.z.toFixed(4)}`);
      el.setAttribute('data-camera-distance', distance.toFixed(4));
      el.setAttribute('data-camera-length', (bounds.halfLength * 2).toFixed(4));
      el.setAttribute('data-camera-target', `${target.x.toFixed(4)},${target.y.toFixed(4)},${target.z.toFixed(4)}`);
      el.setAttribute('data-camera-fov', camera.fov.toFixed(2));
      el.setAttribute('data-camera-aspect', aspect.toFixed(4));
      el.setAttribute('data-camera-pose', upright ? 'upright' : 'horizontal');
      el.setAttribute('data-fit-fraction', Math.max(achieved.x, achieved.y).toFixed(4));
      el.setAttribute('data-safe-region', `${region.x0.toFixed(1)},${region.y0.toFixed(1)},${region.x1.toFixed(1)},${region.y1.toFixed(1)}`);
      el.setAttribute('data-viewport-size', `${size.width.toFixed(1)},${size.height.toFixed(1)}`);
      el.setAttribute('data-camera-refit', reason);
      el.setAttribute('data-camera-refits', String(refits.current));
    }
  }, [preset, nonce, fitNonce, vehicleKey, flightKey, wholeFlight, padCamera, flight?.trajectory, bounds.halfLength, bounds.radius, points, extra, upright, overlays, chromeReady, reserveGizmo, cube.margin, cube.size, frame, attitude, camera, controls, size, size.width, size.height, probe, invalidate]);

  return null;
}

function RocketFrameProbe({ frame, points, attitude, rotate = true, probe }: {
  frame: RefObject<FitFrame | null>;
  points: readonly Vector[];
  attitude?: { w: number; x: number; y: number; z: number } | null;
  rotate?: boolean;
  probe: RefObject<HTMLDivElement | null>;
}) {
  useEffect(() => {
    if (!attitude) return;
    const scene = rotate ? attitudeToThree(attitude) : null;
    writeFrameReport(
      probe.current, frame.current, points,
      scene ? { w: scene.w, x: scene.x, y: scene.y, z: scene.z } : null,
      `${attitude.w.toFixed(6)},${attitude.x.toFixed(6)},${attitude.y.toFixed(6)},${attitude.z.toFixed(6)}`,
    );
  }, [frame, points, rotate, attitude, attitude?.w, attitude?.x, attitude?.y, attitude?.z, probe]);
  return null;
}

function toCanopyState(canopy: OpenCanopy | CanopyAnimationState | null): CanopyAnimationState | null {
  if (canopy === null) return null;
  if ('phase' in canopy) return canopy;
  return {
    ...canopy,
    deployedAtS: 0,
    elapsedS: 10,
    ...canopyAnimationProfile(10, canopy.role),
    previousDrogue: null,
  };
}

function GhostVehicleModel({ vehicle, aeroModel, look, length }: { length: number; vehicle: RocketVehicle; aeroModel?: AeroModelSelection; look: Look }) {
  const snapshot: LayoutSnapshot | null = useLayoutSnapshot(vehicle, aeroModel);
  if (snapshot === null) return null;
  if (look.changedParts) {
    // Keep the same axial origin when the live model changes length.
    return <group position={[0, length - snapshot.layout.length, 0]}>
      <LastRunOutline snapshot={snapshot} ids={look.changedParts} />
    </group>;
  }
  return <VehicleModel vehicle={snapshot.vehicle} layout={snapshot.layout} look={look} />;
}

export interface ViewportSceneProps {
  snapshot: LayoutSnapshot | null;
  aeroModel?: AeroModelSelection;
  ghostAeroModel?: AeroModelSelection;
  motor?: MotorSpec;
  ghost?: RocketVehicle | null;
  look?: Look;
  shownCg?: number;
  shownCp?: number;
  attitude?: { w: number; x: number; y: number; z: number } | null;
  canopy: OpenCanopy | CanopyAnimationState | null;
  plume?: PlumeState | null;
  flight?: FlightViewportProps | null;
  flightPinHost?: RefObject<HTMLDivElement | null>;
  showGhost: boolean;
  ghostOpacity?: number;
  preset: ViewPreset;
  nonce: number;
  fitNonce: number;
  cubeSize: CubeSize;
  epoch: number;
  cssArea: number;
  chrome: { rects: Rect[]; ready: boolean };
  shell: RefObject<HTMLDivElement | null>;
  onPick?: (id: string) => void;
  onHover?: (id: string | null) => void;
  onContext?: (id: string, at: { x: number; y: number }) => void;
  onRegisterRecover: (fn: () => boolean) => void;
  onRendererUnavailable: (unavailable: boolean) => void;
}

export default function ViewportScene({
  snapshot, aeroModel, ghostAeroModel, motor, ghost, look, shownCg, shownCp, attitude, canopy, plume = null,
  flight = null, flightPinHost,
  showGhost, ghostOpacity, preset, nonce, fitNonce, cubeSize, epoch, cssArea, chrome, shell,
  onPick, onHover, onContext, onRegisterRecover, onRendererUnavailable,
}: ViewportSceneProps) {
  const theme = useSessionStore((s) => s.theme);
  const light = theme === 'light';
  const canvasHost = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    onRegisterRecover(() => {
      releaseViewportRenderer();
      return ensureViewportRenderer() !== null;
    });
  }, [onRegisterRecover]);

  const shared = useMemo(() => ensureViewportRenderer(), [epoch]);
  const contextLost = shared !== null && shared.renderer.getContext().isContextLost();
  const unavailable = shared === null || contextLost;

  useEffect(() => {
    onRendererUnavailable(unavailable);
  }, [unavailable, onRendererUnavailable]);

  const length = snapshot?.layout.length ?? 1;
  const bounds = snapshot === null ? { halfLength: 0.5, radius: 0.1 } : vehicleBounds(snapshot.vehicle, snapshot.layout);
  const upright = attitude !== undefined && attitude !== null;
  const points = useMemo(() => (snapshot === null ? [] : silhouettePoints(snapshot.vehicle, snapshot.layout, upright)), [snapshot, upright]);
  const canopyState = upright ? toCanopyState(canopy) : null;
  const canopyDiameter = canopyState ? canopyState.diameterM : null;
  const envRadius = envelopeRadius(bounds.halfLength, bounds.radius);
  const canopyGeom = useMemo(
    () => (canopyDiameter === null ? null : canopyGeometry(canopyDiameter, envRadius)),
    [canopyDiameter, envRadius],
  );
  const extra = useMemo(() => (canopyGeom === null ? [] : canopyPoints(canopyGeom)), [canopyGeom]);
  const aftY = useMemo(() => {
    if (!snapshot) return -length / 2;
    const aft = motorAftStation(snapshot.vehicle, snapshot.layout) ?? snapshot.layout.length;
    return length / 2 - aft - 0.04;
  }, [snapshot, length]);
  const nozzleRadius = (motor?.diameter ?? bounds.radius * 0.75) / 2;

  const pose = useRef<THREE.Group>(null);
  const frame = useRef<FitFrame | null>(null);
  const attitudeRef = useRef(attitude ?? null);
  attitudeRef.current = attitude ?? null;

  const [quality, setQuality] = useState(MAX_QUALITY);
  const [native, setNative] = useState(deviceDpr);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let query: MediaQueryList | null = null;
    const watch = () => {
      query?.removeEventListener('change', onChange);
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      query.addEventListener('change', onChange);
    };
    function onChange() { setNative(deviceDpr()); watch(); }
    watch();
    return () => query?.removeEventListener('change', onChange);
  }, []);
  // Track the actual edit, including unit-label scrubs. Unrelated sliders
  // (camera, comparison opacity, playback) keep the normal rendering path.
  const draggingRange = useSizingPreview(s => !upright && s.edit !== null);
  const dpr = draggingRange ? 1 : renderDpr(quality, native, cssArea);
  const requestFrame = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (pose.current && attitude) {
      pose.current.quaternion.copy(attitudeToThree(attitude));
      requestFrame.current?.();
    }
  }, [attitude]);

  useEffect(() => {
    if (canopyState || plume) requestFrame.current?.();
  }, [canopyState, plume]);

  useEffect(() => {
    if (flight) requestFrame.current?.();
  }, [flight, flight?.time, flight?.rest, flight?.cameraMode]);

  useLayoutEffect(() => {
    const host = canvasHost.current;
    if (!host || shared === null || unavailable) return;
    const { canvas } = shared;
    if (canvas.parentElement !== host) host.prepend(canvas);
    return () => {
      if (canvas.parentElement === host) canvas.remove();
    };
  }, [shared, unavailable, canvasHost]);

  useLayoutEffect(() => {
    const host = canvasHost.current;
    if (!host || shared === null || unavailable) return;
    for (const canvas of Array.from(host.querySelectorAll('canvas'))) {
      if (canvas === shared.canvas) continue;
      canvas.style.visibility = 'hidden';
      canvas.setAttribute('aria-hidden', 'true');
    }
  });

  if (unavailable || shared === null) return null;

  const groundY = upright ? -0.002 : -Math.max(0.15, length * 0.12);
  const span = Math.max(length, bounds.radius * 4);
  const wholeFlight = flight !== null && flight.cameraMode === 'whole';
  const probePoints = wholeFlight ? flight.trajectory.hullPoints : points;

  return (
    <div ref={canvasHost} className="absolute inset-0">
      <Canvas key={epoch} gl={shared.renderer} eventSource={canvasHost} style={{ position: 'absolute', inset: 0 }} camera={{ fov: FIT_FOV, near: flight ? 0.05 : 0.01, far: flight ? Math.max(60_000, flight.trajectory.top * 35) : 200, position: [2, 1.5, 2] }}
        frameloop="demand" dpr={dpr} onPointerMissed={() => onPick?.('')}
        onCreated={({ gl, invalidate }) => {
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.toneMappingExposure = 1;
          requestFrame.current = invalidate;
        }}>
        <StudioEnvironment />
        <QualityMonitor level={quality} onChange={setQuality} />
        {flight && flightPinHost ? (
          <Suspense fallback={null}>
            <FlightWorld
              flight={flight}
              snapshot={snapshot}
              bounds={bounds}
              theme={theme}
              baseFov={FIT_FOV}
              pinHost={flightPinHost}
            />
          </Suspense>
        ) : (
          <>
            <hemisphereLight args={['#CFE8FF', '#1A1D22', 0.3]} />
            <directionalLight position={[span * 0.85, (upright ? length * 0.55 : 0) + span * 0.95, span * 0.8]} intensity={1.2} />
            <directionalLight color="#6EE7F7" position={[-span * 0.9, span * 0.35, -span * 0.8]} intensity={0.7} />
            <directionalLight position={[-span * 0.4, -span * 0.3, span * 1.1]} intensity={0.2} />
            <Suspense fallback={null}>
              {attitude ? (
                <group position={[0, length / 2, 0]}>
                  {canopyGeom && canopyState && <CanopyModel geometry={canopyGeom} state={canopyState} envelopeRadiusM={envRadius} theme={theme} />}
                  <group ref={pose}>
                    <group position={[0, -length / 2, 0]}>
                      {snapshot && <VehicleModel vehicle={snapshot.vehicle} layout={snapshot.layout} motor={motor} look={look} cg={shownCg} cp={shownCp} onPick={onPick} onHover={onHover} />}
                    </group>
                    {plume && <ExhaustPlume aftY={aftY} nozzleRadius={nozzleRadius} plume={plume} />}
                  </group>
                </group>
              ) : (
                <group rotation={[0, 0, -Math.PI / 2]} position={[-length / 2, 0, 0]}>
                  {snapshot && <VehicleModel interactive={draggingRange} vehicle={snapshot.vehicle} layout={snapshot.layout} motor={motor} look={look} cg={shownCg} cp={shownCp} onPick={onPick} onHover={onHover} onContext={onContext} />}
                  {showGhost && ghost && <GhostVehicleModel length={length} vehicle={ghost} aeroModel={ghostAeroModel ?? aeroModel} look={{ ghost: true, opacity: ghostOpacity, changedParts: look?.changedParts }} />}
                </group>
              )}
            </Suspense>
            <Grid ref={untoneMapped} position={[0, groundY, 0]} args={[10, 10]} cellSize={0.1} cellThickness={0.5} cellColor={light ? '#CBD5E1' : '#1C2025'} sectionSize={0.5} sectionThickness={0.8} sectionColor={light ? '#94A3B8' : '#262B31'} fadeDistance={length * 4 + 4} infiniteGrid />
          </>
        )}
        <OrbitControls makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={wholeFlight ? Math.PI * 0.49 : Math.PI} />
        <CameraFit preset={preset} nonce={nonce} fitNonce={fitNonce} vehicleKey={snapshot?.vehicle.id ?? ''} bounds={bounds} points={points} extra={extra} upright={upright} flight={flight} overlays={chrome.rects} chromeReady={chrome.ready} reserveGizmo={true} cube={cubeSize} frame={frame} attitude={attitudeRef} probe={shell} />
        <RocketFrameProbe frame={frame} points={probePoints} attitude={attitude} rotate={!wholeFlight} probe={shell} />
        <GizmoHelper alignment="bottom-right" margin={[cubeSize.margin, cubeSize.margin]}>
          <group scale={cubeSize.scale}>
            <GizmoViewcube color={light ? '#E2E8F0' : '#16191D'} textColor={light ? '#0F172A' : '#9FA7B3'} strokeColor={light ? '#475569' : '#4B525C'} hoverColor={light ? '#BAE6FD' : '#22414A'} opacity={0.96} />
          </group>
        </GizmoHelper>
      </Canvas>
    </div>
  );
}
