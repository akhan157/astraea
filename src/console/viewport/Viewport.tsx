/**
 * Lightweight 3D viewport shell. Owns the WebGL availability/loss fallback,
 * toolbar, readout card, right-click part menu, and layout probe attributes,
 * while lazy-loading the Three.js / R3F `ViewportScene` on demand so initial
 * workstation paint does not block on the 3D bundle.
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import { useSizingPreview } from '../shell/sizingGesture';
import type { RocketVehicle } from '../../core/types';
import type { MotorSpec } from '../../propulsion/motorDatabase';
import type { AeroModelSelection } from '../../application/aeroModel';
import { useLayoutSnapshot, type Look } from './layout';
import type { Rect } from './framing';
import { canvasOverlayRects, viewcubeRect } from './overlays';
import { WEBGL_FALLBACK_TITLE, canUseWebGL, useWebGLLoss } from './webgl';
import { C } from '../kit/theme';
import { Segmented } from '../kit/Fields';
import type { CanopyAnimationState, OpenCanopy } from './canopy';
import type { PlumeState } from '../stages/flightPlayback';
import type { FlightViewportProps } from './FlightWorld';
import { consoleActions } from '../store';
import { useProjectStore } from '../../state/project';
import { moveComponentOp, removeComponentOp } from '../../state/componentOps';
import { COMPACT_CUBE, FULL_CUBE, type ViewPreset } from './ViewportQuality';

export { CLIMB_AFTER, MAX_QUALITY, PIXEL_BUDGET, nextQuality, renderDpr, type QualityState, type ViewPreset } from './ViewportQuality';

const ViewportScene = lazy(() => import('./ViewportScene'));

/** matchMedia, false where it is unavailable (jsdom keeps the full layout). */
function useMediaQueryLocal(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Cheap equality for measured overlay rects, at the precision a layout cares about. */
function sameRects(a: readonly Rect[], b: readonly Rect[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i].x0 - b[i].x0) > 0.5 || Math.abs(a[i].y0 - b[i].y0) > 0.5
      || Math.abs(a[i].x1 - b[i].x1) > 0.5 || Math.abs(a[i].y1 - b[i].y1) > 0.5) return false;
  }
  return true;
}

/** Menu item style shared with the parts tree's context menu. */
const MENU_ITEM = 'cursor-pointer rounded px-2 py-1.5 outline-none data-[disabled]:cursor-default data-[disabled]:opacity-40 data-[highlighted]:bg-[var(--c-hover)]';
/** A right press that travels further than this (px) is a pan, not a click. */
const CONTEXT_CLICK_SLOP = 4;

/**
 * Shared renderer recovery hook registered once `ViewportScene` loads.
 * When `ViewportScene` has not been loaded yet, `useWebGLLoss` probes via
 * `canUseWebGL(true)` without pulling Three.js into memory.
 */
let sceneRecoverFn: (() => boolean) | null = null;

/**
 * The 3D view's right-click menu for one part: Select, Move forward / aft and
 * Remove, through the same store actions as the parts tree (one undo step
 * each, and the store announces a removal with Undo). Items an action would
 * refuse are disabled up front; a refusal that still happens (the parts changed
 * under the open menu) is shown with its reason instead of being dropped.
 */
export function PartContextMenu({ trigger, partId, vehicle, onPick, onNotice }: {
  trigger: RefObject<HTMLSpanElement | null>;
  partId: string | null;
  vehicle: RocketVehicle;
  onPick?: (id: string) => void;
  onNotice: (notice: string | null) => void;
}) {
  const components = useProjectStore((state) => state.project.vehicle.components);
  const part = partId === null ? undefined : vehicle.components.find((c) => c.id === partId);
  const name = part?.name ?? 'Part';
  const exists = partId !== null && components.some((c) => c.id === partId);
  const canMove = (delta: -1 | 1) => exists && partId !== null && moveComponentOp(components, partId, delta).ok;
  const canRemove = exists && partId !== null && removeComponentOp(components, partId, null).ok;
  const refused = (op: { ok: true } | { ok: false; reason: string }) => onNotice(op.ok ? null : op.reason);
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>
        <span ref={trigger} aria-hidden className="pointer-events-none absolute inset-0" />
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content aria-label={`${name} actions`} className="z-50 min-w-[180px] rounded-md p-1 text-[12.5px] shadow-2xl" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
          <ContextMenu.Label className="px-2 py-1 text-[11px]" style={{ color: C.dim }}>{name}</ContextMenu.Label>
          <ContextMenu.Item className={MENU_ITEM} disabled={partId === null} onSelect={() => { if (partId !== null) onPick?.(partId); }}>Select</ContextMenu.Item>
          <ContextMenu.Item className={MENU_ITEM} disabled={!canMove(-1)} onSelect={() => { if (partId !== null) refused(consoleActions.moveComponent(partId, -1)); }}>Move forward (toward the nose)</ContextMenu.Item>
          <ContextMenu.Item className={MENU_ITEM} disabled={!canMove(1)} onSelect={() => { if (partId !== null) refused(consoleActions.moveComponent(partId, 1)); }}>Move aft (toward the tail)</ContextMenu.Item>
          <ContextMenu.Separator className="my-1 h-px" style={{ background: C.line }} />
          <ContextMenu.Item className={MENU_ITEM} disabled={!canRemove} onSelect={() => { if (partId !== null) refused(consoleActions.removeComponent(partId)); }}>Remove</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

export function Viewport({ vehicle, aeroModel, ghostAeroModel, motor, ghost, look, markers = false, attitude, canopy = null, plume = null, flight = null, onPresetSelect, onPick, onHover, readout, toolbar, showGhost = true, ghostOpacity, ghostLabel = 'committed run' }: {
  vehicle: RocketVehicle; aeroModel?: AeroModelSelection; ghostAeroModel?: AeroModelSelection; motor?: MotorSpec; ghost?: RocketVehicle | null; look?: Look; markers?: boolean;
  /** Pose the rocket with an engine attitude quaternion (flight scrubber). */
  attitude?: { w: number; x: number; y: number; z: number } | null;
  /** Flight playback: the parachute open at the scrubbed moment (`canopyStateAt` / `canopyAt`), drawn above the posed rocket. */
  canopy?: OpenCanopy | CanopyAnimationState | null;
  /** Flight playback: thrust-driven motor exhaust plume (`plumeStateAt`). */
  plume?: PlumeState | null;
  /** Rich 3D flight world (sky, ground, launch pad, rail, trajectory trail, ground track, smoke, recovery). */
  flight?: FlightViewportProps | null;
  /** Notified when the user picks an ISO/SIDE/NOSE/AFT preset or FIT. */
  onPresetSelect?: () => void;
  onPick?: (id: string) => void; onHover?: (id: string | null) => void; readout?: ReactNode; toolbar?: ReactNode; showGhost?: boolean;
  ghostOpacity?: number; ghostLabel?: string;
}) {
  const [preset, setPreset] = useState<ViewPreset>('iso');
  const [nonce, setNonce] = useState(0);
  const laptop = useMediaQueryLocal('(max-width: 1439px)');
  const cubeSize = laptop ? COMPACT_CUBE : FULL_CUBE;
  const [readoutOpen, setReadoutOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('ws.viewport.readout');
      if (saved === 'closed') return false;
      if (saved === 'open') return true;
    } catch { /* storage unavailable */ }
    if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 720) return false;
    return true;
  });
  const toggleReadout = () => setReadoutOpen((open) => { try { localStorage.setItem('ws.viewport.readout', open ? 'closed' : 'open'); } catch { /* storage unavailable */ } return !open; });
  const [fitNonce, setFitNonce] = useState(0);
  const sizingVehicle = useSizingPreview(s => s.edit?.project.vehicle);
  const drawnVehicle = sizingVehicle?.id === vehicle.id ? sizingVehicle : vehicle;
  const snapshot = useLayoutSnapshot(drawnVehicle, aeroModel);
  const upright = attitude !== undefined && attitude !== null;
  const hasCanopy = upright && canopy !== null;
  const menuEnabled = !upright && onPick !== undefined;
  const rightDown = useRef<{ x: number; y: number } | null>(null);
  const menuTrigger = useRef<HTMLSpanElement | null>(null);
  const [menuPart, setMenuPart] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  const openPartMenu = useCallback((id: string, at: { x: number; y: number }) => {
    const down = rightDown.current;
    rightDown.current = null;
    if (down === null || Math.hypot(at.x - down.x, at.y - down.y) > CONTEXT_CLICK_SLOP) return;
    setMenuPart(id);
    menuTrigger.current?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
  }, []);

  const shownCg = markers ? snapshot?.breakdown.cg.value : undefined;
  const shownCp = markers ? snapshot?.breakdown.cp.value : undefined;
  const layoutState = snapshot === null ? 'empty' : snapshot.vehicle === drawnVehicle ? 'ready' : 'stale';
  const markerState = markers ? (snapshot === null ? 'waiting' : 'present') : 'off';

  const shell = useRef<HTMLDivElement | null>(null);
  const flightPinHost = useRef<HTMLDivElement | null>(null);
  const [rendererUnavailable, setRendererUnavailable] = useState(false);

  const registerRecover = useCallback((fn: () => boolean) => {
    sceneRecoverFn = fn;
  }, []);

  const recoverRenderer = useCallback(() => {
    setRendererUnavailable(false);
    return sceneRecoverFn ? sceneRecoverFn() : canUseWebGL(true);
  }, []);

  const { lost, retry, epoch } = useWebGLLoss(shell, canUseWebGL, recoverRenderer);
  const fallback = lost || rendererUnavailable;

  const [cssArea, setCssArea] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth * window.innerHeight));
  const [chrome, setChrome] = useState<{ rects: Rect[]; ready: boolean }>({ rects: [], ready: false });
  useEffect(() => {
    const shellEl = shell.current;
    if (!shellEl) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setCssArea(shellEl.clientWidth * shellEl.clientHeight);
      const cube = viewcubeRect(shellEl.clientWidth, shellEl.clientHeight, cubeSize.margin, cubeSize.size);
      shellEl.setAttribute('data-gizmo-rect', `${Math.round(cube.x0)},${Math.round(cube.y0)},${Math.round(cube.x1)},${Math.round(cube.y1)}`);
      const rects = canvasOverlayRects(shellEl);
      setChrome((prev) => (sameRects(prev.rects, rects) ? (prev.ready ? prev : { rects: prev.rects, ready: true }) : { rects, ready: true }));
    };
    const schedule = () => { if (frame === 0) frame = requestAnimationFrame(measure); };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
    if (ro) ro.observe(shellEl);
    if (mo) mo.observe(shellEl, { childList: true });
    let node: HTMLElement | null = shellEl.parentElement;
    for (let level = 0; node && level < 3; level++, node = node.parentElement) {
      ro?.observe(node);
      mo?.observe(node, { childList: true });
    }
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [lost, upright, preset, cubeSize.margin, cubeSize.size]);

  return (
    <div className="flex h-full w-full" style={{ background: flight ? '#b9cbd8' : 'var(--c-viewport-bg, radial-gradient(ellipse at 50% 40%, #14171B 0%, #0B0C0E 70%))' }}>
      <div ref={shell} className="relative min-w-0 flex-1" data-layout-state={layoutState} data-layout-length={snapshot?.layout.length ?? ''} data-layout-parts={snapshot === null ? '' : Object.keys(snapshot.layout.parts).length} data-markers={markerState} data-marker-cg={shownCg ?? ''} data-marker-cp={shownCp ?? ''} data-look-selected={look?.selected ?? ''} data-look-hovered={look?.hovered ?? ''}
        data-canopy={hasCanopy && canopy ? canopy.role : ''} data-canopy-diameter={hasCanopy && canopy ? canopy.diameterM : ''}
        data-canopy-phase={hasCanopy && canopy && 'phase' in canopy ? canopy.phase : ''}
        data-canopy-inflation={hasCanopy && canopy && 'inflation' in canopy ? canopy.inflation.toFixed(3) : ''}
        data-flight-world={flight ? flight.cameraMode : ''}
        onPointerDownCapture={(e) => { rightDown.current = e.button === 2 ? { x: e.clientX, y: e.clientY } : null; }}>
        <div className="absolute inset-0">
          {!fallback ? (
            <Suspense fallback={<div className="absolute inset-0 flex items-center justify-center text-[11.5px]" style={{ color: C.dim }}>Loading 3D viewport…</div>}>
              <ViewportScene
                snapshot={snapshot}
                aeroModel={aeroModel}
                ghostAeroModel={ghostAeroModel}
                motor={motor}
                ghost={ghost}
                look={look}
                shownCg={shownCg}
                shownCp={shownCp}
                attitude={attitude}
                canopy={canopy}
                plume={plume}
                flight={flight}
                flightPinHost={flightPinHost}
                showGhost={showGhost}
                ghostOpacity={ghostOpacity}
                preset={preset}
                nonce={nonce}
                fitNonce={fitNonce}
                cubeSize={cubeSize}
                epoch={epoch}
                cssArea={cssArea}
                chrome={chrome}
                shell={shell}
                onPick={onPick}
                onHover={onHover}
                onContext={menuEnabled ? openPartMenu : undefined}
                onRegisterRecover={registerRecover}
                onRendererUnavailable={setRendererUnavailable}
              />
            </Suspense>
          ) : (
            <div role="alert" data-webgl-fallback="true" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="text-[13px] font-semibold" style={{ color: C.fg }}>{WEBGL_FALLBACK_TITLE}</p>
              <p className="max-w-md text-[11.5px]" style={{ color: C.muted }}>
                No WebGL context is available. The parts tree, every inspector field, the metrics and the
                exports keep working — fix the GPU driver or the browser setting, then restore the view.
              </p>
              <button type="button" onClick={retry} className="rounded px-2.5 py-1.5 text-[11.5px]" style={{ border: `1px solid ${C.line}`, color: C.fg }}>
                Restore viewport
              </button>
            </div>
          )}
        </div>
        {flight && (
          <div
            ref={flightPinHost}
            className="pointer-events-none absolute inset-0 overflow-hidden"
            onWheel={(e) => {
              const { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey } = e;
              shell.current?.querySelector('canvas')?.dispatchEvent(
                new WheelEvent('wheel', { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, cancelable: true, bubbles: true }),
              );
            }}
          />
        )}
        <div className="thin-scroll absolute top-2 left-2 flex max-w-[calc(100%-16px)] flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap" data-canvas-overlay="" data-viewport-toolbar="">
          {toolbar}
          {!fallback && <Segmented size="sm" value={preset} onChange={(v) => { onPresetSelect?.(); setPreset(v); setNonce((n) => n + 1); }} options={[{ value: 'iso', label: 'ISO' }, { value: 'side', label: 'SIDE' }, { value: 'top', label: 'NOSE' }, { value: 'aft', label: 'AFT' }]} />}
          {!fallback && (
            <button type="button" onClick={() => { onPresetSelect?.(); setFitNonce((n) => n + 1); }} aria-label="Fit to view" title="Fit to view: frame the whole rocket from the current angle"
              className="shrink-0 rounded px-1.5 py-0.5 font-geist-mono text-[10.5px] hover:bg-[var(--c-hover)]" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.muted }}>
              FIT
            </button>
          )}
        </div>
        {!fallback && showGhost && ghost && !attitude && <div data-canvas-overlay="" className="pointer-events-none absolute bottom-2 left-3 font-geist-mono text-[11px]" style={{ color: C.changed }}>{look?.changedParts ? '━ Last run outline' : `- - - ghost = ${ghostLabel}`}</div>}
        {hasCanopy && canopy && (
          <span role="status" className="sr-only">
            {canopy.role === 'main' ? 'Main' : 'Drogue'} parachute open: {canopy.name}, drawn to its diameter; its position above the rocket is schematic.
          </span>
        )}
        {menuEnabled && !fallback && (
          <PartContextMenu trigger={menuTrigger} partId={menuPart} vehicle={vehicle} onPick={onPick} onNotice={setNotice} />
        )}
        {notice && (
          <div role="status" className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded px-2.5 py-1 text-[11.5px]" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.warn }}>
            {notice}
          </div>
        )}
      </div>
      {readout && (readoutOpen
        ? <div className="relative w-[250px] shrink-0 overflow-y-auto thin-scroll p-2" data-viewport-readout="open">
            <button type="button" onClick={toggleReadout} aria-expanded="true" aria-label="Hide the readout card" title="Hide the readout card" className="absolute top-3 right-3 z-10 rounded p-0.5 hover:bg-[var(--c-hover)]"><ChevronRight size={12} color={C.dim} /></button>
            {readout}
          </div>
        : <button type="button" onClick={toggleReadout} aria-expanded="false" aria-label="Show the readout card" title="Show the readout card" data-viewport-readout="closed"
            className="flex w-7 shrink-0 flex-col items-center gap-2 py-3 text-[10.5px] hover:bg-[var(--c-hover)]" style={{ borderLeft: `1px solid ${C.line}`, color: C.dim }}>
            <ChevronLeft size={12} /><span style={{ writingMode: 'vertical-rl' }}>Readout</span>
          </button>)}
    </div>
  );
}
