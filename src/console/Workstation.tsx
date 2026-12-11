import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Tooltip } from 'radix-ui';
import { X } from 'lucide-react';
import { committedRun, consoleSessionState, STAGES, useConsoleJobs, useWS } from './store';
import { useMediaQuery } from './hooks';
import { C } from './kit/theme';
import { TopBar, StageRail, PartsTree, StatusBar, Palette, Shortcuts } from './shell/Shell';
import { PartInspector } from './shell/Inspector';
import { Toasts } from './shell/Toasts';
import { StartChooser, openStartChooser } from './shell/StartChooser';
import { useRecoveryNote } from '../state/workingSession';
import { AirframeStage } from './stages/Airframe';
import { VerifyStage, VerifyInspector } from './stages/Verify';
import { Caveat } from './kit/Caveat';
import { hasToured, Onboarding } from './shell/Onboarding';
import { AeroModelProvenanceDialog } from './evidence/AeroModelProvenance';
import { DropOverlay, useProjectDrop } from './shell/ProjectChrome';
import { stagedCount, useProjectStore } from '../state/project';
import { ACCURACY_URL } from '../lib/links';
import { BETA_ACCURACY_CLAIM, BETA_BANNER_SHORT } from './evidenceClaims';

// Code-split heavy non-initial stages so first paint only ships the shell +
// Airframe. Airframe's 3D Three.js scene is itself lazy-loaded inside Viewport.
// Once a stage module finishes loading (via idle prefetch or on-demand click),
// we cache the resolved module so stage switches render synchronously with zero
// Suspense flash.
function splitStage<M extends Record<string, unknown>, K extends keyof M>(
  importer: () => Promise<M>,
  exportName: K,
): { preload: () => Promise<M>; Component: React.ComponentType } {
  let mod: M | null = null;
  let pending: Promise<M> | null = null;
  const preload = () => (pending ??= importer().then((m) => { mod = m; return m; }));
  const Lazy = lazy(() => preload().then((m) => ({ default: m[exportName] as React.ComponentType })));
  const Component: React.ComponentType = () => {
    if (mod !== null) {
      const Resolved = mod[exportName] as React.ComponentType;
      return <Resolved />;
    }
    return <Lazy />;
  };
  return { preload, Component };
}

let missionMod: Promise<typeof import('./stages/Mission')> | null = null;
let motorMod: Promise<typeof import('./stages/Motor')> | null = null;
let aeroMod: Promise<typeof import('./stages/Aero')> | null = null;
let flightMod: Promise<typeof import('./stages/Flight')> | null = null;
let recoveryMod: Promise<typeof import('./stages/Recovery')> | null = null;
let buildMod: Promise<typeof import('./stages/Build')> | null = null;

const loadMission = () => (missionMod ??= import('./stages/Mission'));
const loadMotor = () => (motorMod ??= import('./stages/Motor'));
const loadAero = () => (aeroMod ??= import('./stages/Aero'));
const loadFlight = () => (flightMod ??= import('./stages/Flight'));
const loadRecovery = () => (recoveryMod ??= import('./stages/Recovery'));
const loadBuild = () => (buildMod ??= import('./stages/Build'));

const { Component: MissionStage, preload: preloadMission } = splitStage(loadMission, 'MissionStage');
const { Component: MissionInspector, preload: preloadMissionInsp } = splitStage(loadMission, 'MissionInspector');
const { Component: MotorStage, preload: preloadMotor } = splitStage(loadMotor, 'MotorStage');
const { Component: MotorInspector, preload: preloadMotorInsp } = splitStage(loadMotor, 'MotorInspector');
const { Component: AeroStage, preload: preloadAero } = splitStage(loadAero, 'AeroStage');
const { Component: FlightStage, preload: preloadFlight } = splitStage(loadFlight, 'FlightStage');
const { Component: FlightInspector, preload: preloadFlightInsp } = splitStage(loadFlight, 'FlightInspector');
const { Component: RecoveryStage, preload: preloadRecovery } = splitStage(loadRecovery, 'RecoveryStage');
const { Component: BuildStage, preload: preloadBuild } = splitStage(loadBuild, 'BuildStage');
const { Component: BuildInspector, preload: preloadBuildInsp } = splitStage(loadBuild, 'BuildInspector');

const STAGE_PREFETCHERS = [
  preloadMission, preloadMissionInsp,
  preloadMotor, preloadMotorInsp,
  preloadAero,
  preloadFlight, preloadFlightInsp,
  preloadRecovery,
  preloadBuild, preloadBuildInsp,
];

function StageLoading({ label }: { label: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center text-[12px]" style={{ color: C.dim }}>
      Loading {label}…
    </div>
  );
}

function storedPaneWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  } catch { return fallback; }
}

function Splitter({ width, setWidth, defaultWidth, storageKey, label, min, max, invert, onDragChange }: {
  width: number;
  setWidth: (w: number) => void;
  defaultWidth: number;
  storageKey: string;
  label: string;
  min: number;
  max: number;
  invert?: boolean;
  onDragChange?: (dragging: boolean) => void;
}) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;
  const [dragging, setDragging] = useState(false);
  const persist = (v: number) => {
    try { localStorage.setItem(storageKey, String(Math.round(v))); } catch { /* ignore */ }
  };
  const finishDrag = () => {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    onDragChange?.(false);
    persist(widthRef.current);
  };
  const reset = () => {
    widthRef.current = defaultWidth;
    setWidth(defaultWidth);
    try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      className="group relative flex w-[6px] shrink-0 cursor-col-resize items-center justify-center hover:bg-[var(--c-hover)] focus-visible:bg-[var(--c-hover)] outline-none"
      style={{ [invert ? 'borderLeft' : 'borderRight']: `1px solid ${C.line}`, background: dragging ? C.hover : undefined }}
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setDragging(true); onDragChange?.(true); start.current = { x: e.clientX, w: widthRef.current }; }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const next = Math.max(min, Math.min(max, Math.round(start.current.w + (e.clientX - start.current.x) * (invert ? -1 : 1))));
        widthRef.current = next;
        setWidth(next);
      }}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0;
        if (d) {
          e.preventDefault();
          const next = Math.max(min, Math.min(max, Math.round(widthRef.current + d * (invert ? -1 : 1))));
          widthRef.current = next;
          setWidth(next);
          persist(next);
        } else if (e.key === 'Home') {
          e.preventDefault();
          reset();
        }
      }}
    >
      <span aria-hidden="true" className="h-8 w-[2px] rounded-full opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: C.lineStrong }} />
    </div>
  );
}

/** A side panel at widths where it would otherwise squeeze the stage. */
function PanelDrawer({ side, label, width, onClose, children }: { side: 'left' | 'right'; label: string; width: number; onClose: () => void; children: ReactNode }) {
  return (
    <>
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 z-20 bg-black/40" />
      <aside role="dialog" data-panel-drawer={side} aria-label={label} className={`absolute inset-y-0 z-30 flex flex-col shadow-2xl ${side === 'left' ? 'left-[64px] border-r' : 'right-0 border-l'}`}
        style={{ width, maxWidth: 'calc(100% - 64px)', background: C.panel, borderColor: C.lineStrong }}>
        <div className="flex h-8 shrink-0 items-center justify-between px-2" style={{ borderBottom: `1px solid ${C.line}` }}>
          <span className="text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>{label}</span>
          <button onClick={onClose} aria-label={`Close ${label.toLowerCase()}`} className="rounded p-1 hover:bg-[var(--c-hover)]"><X size={13} color={C.dim} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
      </aside>
    </>
  );
}

export default function Workstation() {
  const s = useWS();
  const restoredWork = useRecoveryNote((state) => state.message?.startsWith('Restored') ?? false);
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [left, setLeft] = useState(() => storedPaneWidth('ws.pane.left', 250, 200, 420));
  const [right, setRight] = useState(() => storedPaneWidth('ws.pane.right', 320, 270, 480));
  const [draggingRight, setDraggingRight] = useState(false);
  const [smallDismissed, setSmallDismissed] = useState(false);
  // The inspector's own empty rule (item A): Airframe, Aero and Recovery show
  // the part inspector; with no selected part and nothing staged it only holds
  // the "Select a part…" line. Motor and Verify placeholders are diagnostics
  // (a broken motor reference, no gates yet), so they count as content.
  const airframeDraft = useProjectStore((state) => state.drafts.airframe);
  const stagedAirframe = Object.keys(airframeDraft.components).length + airframeDraft.added.length + airframeDraft.removed.length;
  const selectedPart = s.design.vehicle.components.find((component) => component.id === s.selectedId);
  const inspectorEmpty = (s.stage === 'airframe' || s.stage === 'aero' || s.stage === 'recovery')
    && selectedPart === undefined
    && stagedAirframe === 0;
  // Layout breakpoints: the inspector becomes a drawer before it starts
  // squeezing results, then the parts tree, then the workstation stops
  // pretending a phone-sized window can hold three columns.
  const compact = useMediaQuery('(max-width: 1279px)');
  const narrow = useMediaQuery('(max-width: 1023px)');
  const phone = useMediaQuery('(max-width: 719px)');
  const compactRef = useRef(compact);
  const narrowRef = useRef(narrow);
  compactRef.current = compact;
  narrowRef.current = narrow;
  // Laptop width: results stages (Flight, Verify, Build) need the room more
  // than the parts tree does, so the tree folds away there and comes back on
  // the design stages, unless the user has toggled it themselves.
  const laptop = useMediaQuery('(max-width: 1439px)');
  const resultsStage = s.stage === 'flight' || s.stage === 'verify' || s.stage === 'build';
  const resultsCollapsedLeft = useRef(false);
  // Once the user toggles a panel in this session, width changes leave it alone.
  const explicitLeft = useRef(false);
  const explicitRight = useRef(false);
  // The layout's own collapse is not a user choice. Every other panel-state
  // transition is, so a later resize never undoes it.
  const autoCollapse = useRef({ left: false, right: false });
  const lastOpen = useRef({ left: s.leftOpen, right: s.rightOpen });
  // Panel-state transitions made by the empty rule, not by the user: the
  // breakpoint logic and the manual pins below must ignore them. The pins are
  // what makes manual control win over the auto rule.
  const autoRight = useRef(false);
  const manualOpenEmpty = useRef(false);
  // A user close while the inspector had content holds until the next new
  // selection. A boolean, not the selected id: Mission/Flight/Build have
  // content with nothing selected, and null must not read as "no pin".
  const manualClosed = useRef(false);
  const lastSelection = useRef<string | null>(s.selectedId);
  const inspectorPanel = useRef<HTMLDivElement>(null);
  // Focus can be unmounted before the auto-close effect runs (a preset swap
  // replaces the fields), so remember whether it was last inside the panel.
  const focusWasInside = useRef(false);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      focusWasInside.current = inspectorPanel.current?.contains(event.target as Node) ?? false;
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);
  // The Escape handler is registered once; these mirror its overlay state.
  const paletteOpen = useRef(false);
  const shortcutsOpen = useRef(false);
  useEffect(() => { paletteOpen.current = palette; shortcutsOpen.current = shortcuts; }, [palette, shortcuts]);
  // A file dropped anywhere in the window imports into the unified project.
  const { dragging } = useProjectDrop();

  // One real run on load, so there is a committed baseline to compare against.
  // A run without the native backend fails closed and surfaces its error.
  useEffect(() => { if (!committedRun()) void useConsoleJobs.getState().run(); }, []);

  // Warm the lazy stage chunks on idle after first paint so stage switches are
  // instant and the PWA service worker caches every stage for offline launch-field use.
  useEffect(() => {
    if (import.meta.env.MODE === 'test') return;
    const warm = () => {
      for (const load of STAGE_PREFETCHERS) void load().catch(() => undefined);
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }).requestIdleCallback;
    const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    if (typeof ric === 'function') {
      const id = ric(warm, { timeout: 600 });
      return () => cic?.(id);
    }
    const timer = window.setTimeout(warm, 150);
    return () => window.clearTimeout(timer);
  }, []);

  // Collapse into a drawer at the moment the breakpoint is crossed. Layout
  // effects run before paint, so the wide layout never flashes under the
  // overlay. An explicit toggle in this session always wins.
  useLayoutEffect(() => {
    if (!compact) return;
    const st = consoleSessionState();
    if (!explicitRight.current && st.rightOpen) { autoCollapse.current.right = true; st.set({ rightOpen: false }); }
  }, [compact]);
  useLayoutEffect(() => {
    if (!narrow) return;
    const st = consoleSessionState();
    if (!explicitLeft.current && st.leftOpen) { autoCollapse.current.left = true; st.set({ leftOpen: false }); }
  }, [narrow]);
  useLayoutEffect(() => {
    if (narrow || explicitLeft.current) return;
    const st = consoleSessionState();
    if (laptop && resultsStage && st.leftOpen) {
      resultsCollapsedLeft.current = true;
      autoCollapse.current.left = true;
      st.set({ leftOpen: false });
    } else if ((!resultsStage || !laptop) && resultsCollapsedLeft.current && !st.leftOpen) {
      resultsCollapsedLeft.current = false;
      autoCollapse.current.left = true;
      st.set({ leftOpen: true });
    }
  }, [laptop, resultsStage, narrow]);
  useEffect(() => {
    if (s.leftOpen !== lastOpen.current.left) {
      lastOpen.current.left = s.leftOpen;
      if (autoCollapse.current.left) autoCollapse.current.left = false;
      else explicitLeft.current = true;
    }
    if (s.rightOpen !== lastOpen.current.right) {
      lastOpen.current.right = s.rightOpen;
      if (autoCollapse.current.right) autoCollapse.current.right = false;
      else if (autoRight.current) autoRight.current = false;
      else {
        // A real user action: remember what it means for the auto rule.
        explicitRight.current = true;
        if (s.rightOpen) {
          manualClosed.current = false;
          if (inspectorEmpty) manualOpenEmpty.current = true;
        } else {
          manualOpenEmpty.current = false;
          if (!inspectorEmpty) manualClosed.current = true;
        }
      }
    }
  }, [s.leftOpen, s.rightOpen, inspectorEmpty, s.selectedId]);

  /**
   * Auto rule for the inspector: collapse it when it is empty, and open it
   * inline when a part becomes selected. The drawer never auto-opens because
   * it would cover the canvas. Manual opens while empty and manual closes with
   * content win until the selection changes.
   */
  useEffect(() => {
    const st = consoleSessionState();
    if (s.selectedId !== lastSelection.current) {
      lastSelection.current = s.selectedId;
      manualClosed.current = false;
    }
    if (inspectorEmpty) {
      if (!st.rightOpen || manualOpenEmpty.current) return;
      // Focus must not be lost into a panel that is about to collapse.
      const active = document.activeElement as HTMLElement | null;
      const insidePanel = focusWasInside.current
        || (inspectorPanel.current !== null && active !== null && inspectorPanel.current.contains(active))
        || (active?.closest('aside[aria-label="Inspector"]') ?? null) !== null;
      if (insidePanel) {
        const treeItem = [...document.querySelectorAll<HTMLElement>('[data-component-id]')]
          .find((element) => element.dataset.componentId === s.selectedId);
        (treeItem ?? document.querySelector<HTMLElement>('[data-stage-header]') ?? document.querySelector<HTMLElement>('[aria-label="Toggle inspector"]'))?.focus();
        focusWasInside.current = false;
      }
      autoRight.current = true;
      st.set({ rightOpen: false });
      return;
    }
    manualOpenEmpty.current = false;
    if (st.rightOpen || compact) return;
    if (manualClosed.current) return;
    autoRight.current = true;
    st.set({ rightOpen: true });
  }, [inspectorEmpty, compact, s.selectedId, s.stage]);

  useEffect(() => {
    // A first visit opens the start screen (Blank / Example / Import / Resume),
    // not a step-by-step tour; the tour stays available from the palette.
    if (!hasToured()) openStartChooser();
    const sc = () => setShortcuts(true);
    addEventListener('ws:shortcuts', sc);
    return () => removeEventListener('ws:shortcuts', sc);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleLeft = () => {
    explicitLeft.current = true;
    const st = consoleSessionState();
    const next = !st.leftOpen;
    if (next && (narrowRef.current || compactRef.current) && st.rightOpen) {
      autoCollapse.current.right = true;
      st.set({ leftOpen: true, rightOpen: false });
    } else {
      st.set({ leftOpen: next });
    }
  };
  const toggleRight = () => {
    explicitRight.current = true;
    const st = consoleSessionState();
    const next = !st.rightOpen;
    if (next && (narrowRef.current || compactRef.current) && st.leftOpen) {
      autoCollapse.current.left = true;
      st.set({ rightOpen: true, leftOpen: false });
    } else {
      st.set({ rightOpen: next });
    }
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const st = consoleSessionState();
      const mod = e.metaKey || e.ctrlKey;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (e.key === 'Escape') {
        // Escape inside a field belongs to the field (a select closes its
        // dropdown, a number input cancels its own edit): it must not reach
        // past it and wipe the staged airframe edits.
        if (typing) return;
        const staged = stagedCount('airframe');
        useProjectStore.getState().revertStudio('airframe');
        setPalette(false); setShortcuts(false);
        const modalOpen = paletteOpen.current || shortcutsOpen.current || document.querySelector('[role="dialog"]:not([data-panel-drawer])') !== null;
        if (staged === 0 && !modalOpen) {
          const leftDrawerOpen = narrowRef.current && st.leftOpen;
          const rightDrawerOpen = compactRef.current && st.rightOpen;
          if (leftDrawerOpen || rightDrawerOpen) {
            st.set({
              ...(leftDrawerOpen ? { leftOpen: false } : {}),
              ...(rightDrawerOpen ? { rightOpen: false } : {}),
            });
            return;
          }
          // Second step, only when Escape was not consumed by an overlay or drawer and
          // there was nothing to discard: clear the selection.
          st.set({ selectedId: null });
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); return; }
      if (mod && e.key === 'Enter') { e.preventDefault(); st.set({ stage: 'flight' }); void st.run(); return; }
      if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); st.redo(); return; }
      if (typing || mod || e.altKey) return;
      if (e.key === '?') setShortcuts(true);
      if (e.key === '[') toggleLeft();
      if (e.key === ']') toggleRight();
      const stage = STAGES.find((x) => x.key === e.key);
      if (stage) st.set({ stage: stage.id });
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  const center: Record<typeof s.stage, ReactNode> = {
    mission: <MissionStage />, airframe: <AirframeStage />, motor: <MotorStage />, aero: <AeroStage />,
    flight: <FlightStage />, recovery: <RecoveryStage />, verify: <VerifyStage />, build: <BuildStage />
  };
  const inspector: Record<typeof s.stage, ReactNode> = {
    mission: <MissionInspector />, airframe: <PartInspector />, motor: <MotorInspector />, aero: <PartInspector />,
    flight: <FlightInspector />, recovery: <PartInspector />, verify: <VerifyInspector />, build: <BuildInspector />
  };

  if (phone && !smallDismissed) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-6" style={{ background: C.bg, color: C.fg }}>
        <div role="dialog" aria-modal="true" aria-labelledby="desktop-window-notice" className="w-full max-w-sm rounded-lg p-6 text-center shadow-2xl" style={{ background: C.panel, border: `1px solid ${C.lineStrong}` }}>
          <h1 id="desktop-window-notice" className="text-[15px] font-medium">Astraea is designed for a desktop-size window</h1>
          <p className="mt-2 text-[12.5px] leading-relaxed" style={{ color: C.muted }}>The workstation needs room for the parts tree, the stage workspace and the inspector. Widen the window for the intended layout.</p>
          <button autoFocus onClick={() => setSmallDismissed(true)} className="mt-4 rounded-md px-3 py-1.5 text-[12.5px] font-medium" style={{ background: C.accent, color: C.accentFg }}>Continue anyway</button>
        </div>
      </div>
    );
  }

  const leftInline = !narrow && s.leftOpen;
  const leftDrawer = narrow && s.leftOpen;
  const rightDrawer = compact && s.rightOpen;

  return (
    <Tooltip.Provider delayDuration={250}>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden font-geist text-[13px]" style={{ background: C.bg, color: C.fg }}>
        {dragging && <DropOverlay />}
        <TopBar onPalette={() => setPalette(true)} onToggleLeft={toggleLeft} onToggleRight={toggleRight} />
        <div data-beta-notice className="shrink-0 px-3 py-1 text-[11px] [&>[data-caveat]]:flex [&>[data-caveat]]:flex-wrap [&>[data-caveat]]:items-center [&>[data-caveat]]:gap-x-2 [&>[data-caveat]>button]:shrink-0 [&>[data-caveat]>div]:w-full [&>[data-caveat]>span]:min-w-0 [&>[data-caveat]>span]:max-w-full" style={{ borderBottom: `1px solid ${C.line}` }}>
          <Caveat tone="warn" summary={
            <span className="inline-flex max-w-full min-w-0 items-center gap-2">
              <span className="min-w-0 truncate" title={BETA_ACCURACY_CLAIM}>{BETA_BANNER_SHORT}</span>
              <a href={ACCURACY_URL} target="_blank" rel="noreferrer" className="shrink-0 underline">How accurate is it?</a>
            </span>
          }>
            {BETA_ACCURACY_CLAIM}
          </Caveat>
        </div>
        <div className="relative flex min-h-0 flex-1">
          <StageRail />
          {leftInline && <><div style={{ width: left }} className="shrink-0"><PartsTree /></div><Splitter width={left} setWidth={setLeft} defaultWidth={250} storageKey="ws.pane.left" label="Resize parts panel" min={200} max={420} /></>}
          <main className="relative flex min-w-0 flex-1 flex-col">
            {/* Render only the active stage: visited stages must unmount so
              their R3F viewports release GL contexts instead of lingering
              hidden with live contexts that steal probe and event targets. */}
            <div key={s.stage} className="min-h-0 flex-1 flex-col" style={{ display: 'flex' }}>
              <Suspense fallback={<StageLoading label={STAGES.find((x) => x.id === s.stage)?.label ?? s.stage} />}>
                {center[s.stage]}
              </Suspense>
            </div>
            <Onboarding />
          </main>
          {!compact && <>
            {s.rightOpen && <Splitter width={right} setWidth={setRight} defaultWidth={320} storageKey="ws.pane.right" label="Resize inspector" min={270} max={480} invert onDragChange={setDraggingRight} />}
            {/* Always mounted while wide so width/opacity can animate; closed means zero width, inert and hidden from AT. */}
            <div ref={inspectorPanel} data-inspector-panel aria-hidden={s.rightOpen ? undefined : true} inert={!s.rightOpen}
              className={`h-full shrink-0 overflow-hidden ${draggingRight ? 'transition-none' : 'transition-[width,opacity] duration-[160ms] ease-out motion-reduce:transition-none'}`}
              style={{ width: s.rightOpen ? right : 0, opacity: s.rightOpen ? 1 : 0 }}>
              <div style={{ width: right }} className="h-full">
                <Suspense fallback={<StageLoading label="inspector" />}>
                  {inspector[s.stage]}
                </Suspense>
              </div>
            </div>
          </>}
          {leftDrawer && <PanelDrawer side="left" label="Parts panel" width={Math.min(left, 320)} onClose={toggleLeft}><PartsTree /></PanelDrawer>}
          {rightDrawer && (
            <PanelDrawer side="right" label="Inspector" width={Math.min(right, 400)} onClose={toggleRight}>
              <Suspense fallback={<StageLoading label="inspector" />}>
                {inspector[s.stage]}
              </Suspense>
            </PanelDrawer>
          )}
        </div>
        <StatusBar />
        <Palette open={palette} setOpen={setPalette} openShortcuts={() => setShortcuts(true)} />
        <Shortcuts open={shortcuts} setOpen={setShortcuts} />
        <AeroModelProvenanceDialog />
        <Toasts />
        <StartChooser canResume={restoredWork} />
      </div>
    </Tooltip.Provider>
  );
}
