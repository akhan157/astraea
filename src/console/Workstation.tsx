import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject, type ReactNode } from 'react';
import { Tooltip } from 'radix-ui';
import { X, Download, BookOpen, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { committedRun, consoleSessionState, STAGES, useConsoleJobs, useWS } from './store';
import { useChanges, useLiftoffStability, useMediaQuery } from './hooks';
import { useVerificationVerdict } from './stages/VerificationSummary';
import { C } from './kit/theme';
import { show } from './kit/units';
import { TopBar, StageRail, PartsTree, StatusBar, Palette, Shortcuts } from './shell/Shell';
import { PartInspector } from './shell/Inspector';
import { Toasts } from './shell/Toasts';
import { WorkspaceContext } from './shell/WorkspaceContext';
import { StartChooser, openStartChooser } from './shell/StartChooser';
import { useRecoveryNote } from '../state/workingSession';
import { saveProjectToFile } from '../state/projectIo';
import { DesignStage } from './stages/Airframe';
import { Onboarding } from './shell/Onboarding';
import { HelpCenter } from './shell/HelpCenter';
import { openHelpCenter, shouldShowWelcomeOnStart, useOnboardingStore } from './shell/onboardingState';
import { AeroModelProvenanceDialog } from './evidence/AeroModelProvenance';
import { DropOverlay, useProjectDrop } from './shell/ProjectChrome';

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

let aeroMod: Promise<typeof import('./stages/Aero')> | null = null;
let flightMod: Promise<typeof import('./stages/Flight')> | null = null;
let verifyMod: Promise<typeof import('./stages/Verify')> | null = null;
let buildMod: Promise<typeof import('./stages/Build')> | null = null;

const loadAero = () => (aeroMod ??= import('./stages/Aero'));
const loadFlight = () => (flightMod ??= import('./stages/Flight'));
const loadVerify = () => (verifyMod ??= import('./stages/Verify'));
const loadBuild = () => (buildMod ??= import('./stages/Build'));

const { Component: AeroStage, preload: preloadAero } = splitStage(loadAero, 'AeroStage');
const { Component: FlightStage, preload: preloadFlight } = splitStage(loadFlight, 'FlightStage');
const { Component: FlightInspector, preload: preloadFlightInsp } = splitStage(loadFlight, 'FlightInspector');
const { Component: VerifyStage, preload: preloadVerify } = splitStage(loadVerify, 'VerifyStage');
const { Component: VerifyInspector, preload: preloadVerifyInsp } = splitStage(loadVerify, 'VerifyInspector');
const { Component: BuildStage, preload: preloadBuild } = splitStage(loadBuild, 'BuildStage');
const { Component: BuildInspector, preload: preloadBuildInsp } = splitStage(loadBuild, 'BuildInspector');

const STAGE_PREFETCHERS = [
  preloadAero,
  preloadFlight, preloadFlightInsp,
  preloadVerify, preloadVerifyInsp,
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

/** Keep the same inspector subtree across breakpoints so an active field
 * retains its draft, selection and focus until the user commits or cancels. */
function PanelDrawer({ side, label, width, onClose, children, inline, panelRef }: {
  side: 'left' | 'right'; label: string; width: number; onClose: () => void; children: ReactNode;
  inline?: { open: boolean; dragging: boolean }; panelRef?: RefObject<HTMLDivElement | null>;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const drawer = !inline;
  useLayoutEffect(() => {
    if (drawer && !panel.current?.contains(document.activeElement)) closeButton.current?.focus();
  }, [drawer]);
  useLayoutEffect(() => {
    const element = panel.current;
    const toggle = document.querySelector<HTMLElement>(`[data-panel-toggle="${side}"]`);
    return () => {
      if (element?.hasAttribute('data-panel-drawer') && element.contains(document.activeElement)) toggle?.focus();
    };
  }, [side]);
  const closed = inline?.open === false;
  return (
    <>
      {drawer && <div aria-hidden="true" onMouseDown={(event) => event.preventDefault()} onClick={onClose} className="absolute inset-0 z-20 bg-black/40" />}
      <aside ref={panel} role={drawer ? 'dialog' : 'presentation'} data-panel-drawer={drawer ? side : undefined}
        data-inspector-panel={inline ? '' : undefined} aria-label={drawer ? label : undefined} aria-hidden={closed || undefined} inert={closed}
        className={inline
          ? `h-full shrink-0 overflow-hidden ${inline.dragging ? 'transition-none' : 'transition-[width,opacity] duration-[160ms] ease-out motion-reduce:transition-none'}`
          : `absolute inset-y-0 z-30 flex flex-col shadow-2xl ${side === 'left' ? 'left-[64px] border-r' : 'right-0 border-l'}`}
        style={inline ? { width: closed ? 0 : width, opacity: closed ? 0 : 1 }
          : { width, maxWidth: 'calc(100% - 64px)', background: C.panel, borderColor: C.lineStrong }}>
        {drawer && <div className="flex h-8 shrink-0 items-center justify-between px-2" style={{ borderBottom: `1px solid ${C.line}` }}>
          <span className="text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>{label}</span>
          <button ref={closeButton} type="button" onClick={onClose} aria-label={`Close ${label.toLowerCase()}`} className="rounded p-1 hover:bg-[var(--c-hover)]"><X size={13} color={C.dim} /></button>
        </div>}
        <div ref={panelRef} className={inline ? 'h-full' : 'min-h-0 flex-1 overflow-hidden'} style={inline ? { width } : undefined}>{children}</div>
      </aside>
    </>
  );
}

export default function Workstation() {
  const s = useWS();
  const restoredWork = useRecoveryNote((state) => state.message?.startsWith('Restored') ?? false);
  const workspace = useRef<HTMLElement>(null);
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const paletteLauncher = useRef<HTMLElement | null>(null);
  const shortcutsLauncher = useRef<HTMLElement | null>(null);
  const openPalette = (launcher: Element | null) => {
    paletteLauncher.current = launcher instanceof HTMLElement && launcher !== document.body ? launcher : null;
    setPalette(true);
  };
  const openShortcuts = (launcher: Element | null) => {
    shortcutsLauncher.current = launcher instanceof HTMLElement ? launcher : null;
    setShortcuts(true);
  };
  const restoreDialogFocus = (event: Event, launcher: RefObject<HTMLElement | null>, fallback: string) => {
    event.preventDefault();
    const previous = launcher.current;
    launcher.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && !(event.target instanceof HTMLElement && event.target.contains(active))) return;
    if (previous?.isConnected && previous !== document.body) previous.focus();
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(fallback)?.focus();
    if (document.activeElement === document.body) workspace.current?.focus();
  };
  const [left, setLeft] = useState(() => storedPaneWidth('ws.pane.left', 250, 200, 420));
  const [right, setRight] = useState(() => storedPaneWidth('ws.pane.right', 320, 270, 480));
  const [draggingRight, setDraggingRight] = useState(false);
  const [smallDismissed, setSmallDismissed] = useState(false);
  // The inspector's own empty rule (item A): Design and Aero show the part
  // inspector; with no selected part it only holds the "Select a part…" line.
  // Verify's placeholder is a diagnostic (no gates yet), so it counts as content.
  const selectedPart = s.design.vehicle.components.find((component) => component.id === s.selectedId);
  const inspectorEmpty = (s.stage === 'design' || s.stage === 'aero') && selectedPart === undefined;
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
  // In Essentials, collapse the parts tree outside Design at every width so
  // Results and Checks keep full room; in Engineering/Research, keep the
  // laptop-only collapse on results stages unless the user toggled it.
  const laptop = useMediaQuery('(max-width: 1439px)');
  const essentialsMode = useOnboardingStore((st) => st.interfaceMode === 'essentials');
  const resultsStage = s.stage === 'flight' || s.stage === 'verify' || s.stage === 'build';
  const collapsePartsForStage = essentialsMode ? s.stage !== 'design' : (laptop && resultsStage);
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
    // Only the content counts. The drawer close button receives focus on open.
    if (!explicitRight.current && st.rightOpen && !inspectorPanel.current?.contains(document.activeElement)) {
      autoCollapse.current.right = true;
      st.set({ rightOpen: false });
    }
  }, [compact]);
  useLayoutEffect(() => {
    if (!narrow) return;
    const st = consoleSessionState();
    if (!explicitLeft.current && st.leftOpen) { autoCollapse.current.left = true; st.set({ leftOpen: false }); }
  }, [narrow]);
  useLayoutEffect(() => {
    if (narrow || explicitLeft.current) return;
    const st = consoleSessionState();
    if (collapsePartsForStage && st.leftOpen) {
      resultsCollapsedLeft.current = true;
      autoCollapse.current.left = true;
      st.set({ leftOpen: false });
    } else if (!collapsePartsForStage && resultsCollapsedLeft.current && !st.leftOpen) {
      resultsCollapsedLeft.current = false;
      autoCollapse.current.left = true;
      st.set({ leftOpen: true });
    }
  }, [collapsePartsForStage, narrow]);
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
    // A first visit opens the start screen (Guided example / Blank / Example / Import / Resume),
    // not a step-by-step tour; the guided example stays available from Help and the palette.
    if (shouldShowWelcomeOnStart()) openStartChooser();
    const sc = (event: Event) => openShortcuts((event as CustomEvent<HTMLElement | null>).detail);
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
      const slider = e.target instanceof HTMLInputElement && e.target.type === 'range';
      const typing = (e.target instanceof HTMLInputElement && !slider) || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      // The guided tour is a non-modal coach that teaches these shortcuts.
      const dialogOpen = () => Array.from(document.querySelectorAll(
        '[role="dialog"]:not([data-panel-drawer], [data-guided-tour]), [role="alertdialog"]',
      )).some(dialog => !dialog.closest('details:not([open]), [hidden], [data-state="closed"]'));
      if (e.key === 'Escape') {
        // A dismissed dialog may already be gone by the time Escape bubbles here.
        if (e.defaultPrevented) return;
        // Escape inside a field belongs to the field (a select closes its
        // dropdown, a number input cancels its own edit).
        if (typing || slider) return;
        setPalette(false); setShortcuts(false);
        const modalOpen = paletteOpen.current || shortcutsOpen.current || dialogOpen();
        if (!modalOpen) {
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
      // Keep the palette toggle, but never edit or run the project behind a dialog.
      const togglePalette = mod && e.key.toLowerCase() === 'k';
      if (paletteOpen.current && togglePalette) { e.preventDefault(); setPalette(false); return; }
      if (e.defaultPrevented || shortcutsOpen.current || paletteOpen.current || dialogOpen()) return;
      if (togglePalette) { e.preventDefault(); openPalette(document.activeElement); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); window.dispatchEvent(new CustomEvent('ws:save')); return; }
      if (mod && e.key === 'Enter') { e.preventDefault(); st.set({ stage: 'flight' }); void st.run(); return; }
      if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); st.redo(); return; }
      if (typing || slider || mod || e.altKey) return;
      if (e.key === '?') openShortcuts(document.activeElement);
      if (e.key === '[') toggleLeft();
      if (e.key === ']') toggleRight();
      const stage = STAGES.find((x) => x.key === e.key);
      if (stage) st.set({ stage: stage.id });
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  const center: Record<typeof s.stage, ReactNode> = {
    design: <DesignStage />, aero: <AeroStage />, flight: <FlightStage />, verify: <VerifyStage />, build: <BuildStage />,
  };
  const inspector: Record<typeof s.stage, ReactNode> = {
    design: <PartInspector />, aero: <PartInspector />, flight: <FlightInspector />, verify: <VerifyInspector />, build: <BuildInspector />,
  };

  const liftoff = useLiftoffStability();
  const changes = useChanges();
  const { entries: gates, verdict } = useVerificationVerdict();
  const storagePersistent = useOnboardingStore((st) => st.storagePersistent);

  if (phone && !smallDismissed) {
    const run = s.committed?.run;
    const failedGates = gates.filter((g) => g.status === 'fail' || g.status === 'invalid');
    const unknownGates = gates.filter((g) => g.status === 'unknown' || g.status === 'needs-run');
    const cautionGates = gates.filter((g) => g.status === 'caution');
    const attentionGates = [...failedGates, ...unknownGates, ...cautionGates].slice(0, 4);
    const apogeeText = run && Number.isFinite(run.summary.apogee.value)
      ? (() => { const f = show(run.summary.apogee.value, 'dist', s.units); return `${f.text} ${f.unit}`; })()
      : 'Not run yet';
    const stabilityText = liftoff && Number.isFinite(liftoff.margin.value)
      ? `${liftoff.margin.value.toFixed(2)} cal`
      : 'Unavailable';
    const verdictLabel = verdict.title;
    const verdictColor = failedGates.length > 0 ? C.bad : unknownGates.length > 0 || cautionGates.length > 0 ? C.changed : C.ok;

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4" style={{ background: C.bg, color: C.fg }}>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="desktop-window-notice"
          className="w-full max-w-sm rounded-xl p-5 shadow-2xl"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}` }}
        >
          <h1 id="desktop-window-notice" className="text-[15px] font-semibold">Astraea is designed for a desktop-size window</h1>
          <p className="mt-1.5 text-[12px] leading-relaxed" style={{ color: C.muted }}>
            The workstation needs room for the parts tree, stage workspace, and inspector. Here is a compact read-only summary of your open rocket:
          </p>

          {/* Compact read-only summary: verdict, key metrics, and failed/unresolved checks */}
          <div className="mt-3.5 space-y-2.5 rounded-lg p-3 text-left text-[12px]" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium" style={{ color: C.fg }}>{s.design.vehicle.name}</span>
              <span
                className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                style={{
                  color: changes.length > 0 ? C.changed : run ? C.ok : C.muted,
                  border: `1px solid ${changes.length > 0 ? `color-mix(in srgb, ${C.changed} 45%, transparent)` : C.line}`,
                }}
              >
                {s.running ? 'Updating…' : changes.length > 0 ? 'Outdated' : run ? 'Current' : 'Not run'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11.5px]">
              <div>
                <span className="block text-[10.5px]" style={{ color: C.dim }}>Stability</span>
                <span className="font-geist-mono font-medium" style={{ color: C.fg }}>{stabilityText}</span>
              </div>
              <div>
                <span className="block text-[10.5px]" style={{ color: C.dim }}>Apogee</span>
                <span className="font-geist-mono font-medium" style={{ color: C.fg }}>{apogeeText}</span>
              </div>
            </div>

            <div className="pt-2" style={{ borderTop: `1px solid ${C.line}` }}>
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: verdictColor }}>
                {failedGates.length > 0 || unknownGates.length > 0 ? (
                  <AlertTriangle size={12} aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={12} aria-hidden="true" />
                )}
                <span>Verify verdict: {verdictLabel}</span>
              </div>
              {attentionGates.length > 0 && (
                <ul className="mt-1.5 space-y-1 text-[11px]" style={{ color: C.muted }}>
                  {attentionGates.map((g) => (
                    <li key={g.key} className="flex items-center justify-between gap-2">
                      <span className="truncate">{g.label}</span>
                      <span
                        className="shrink-0 uppercase font-geist-mono text-[10px]"
                        style={{ color: g.status === 'fail' || g.status === 'invalid' ? C.bad : C.changed }}
                      >
                        {g.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {!storagePersistent && (
              <p className="text-[11px]" style={{ color: C.changed }}>
                Browser storage is temporary — download a copy before closing this tab.
              </p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              autoFocus
              type="button"
              onClick={() => setSmallDismissed(true)}
              className="flex-1 rounded-md px-3 py-1.5 text-[12.5px] font-medium"
              style={{ background: C.accent, color: C.accentFg }}
            >
              Continue anyway
            </button>
            <button
              type="button"
              onClick={() => void saveProjectToFile()}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              <Download size={12} aria-hidden="true" />
              Save file
            </button>
            <button
              type="button"
              onClick={() => { setSmallDismissed(true); openHelpCenter(); }}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              <BookOpen size={12} aria-hidden="true" />
              Help
            </button>
          </div>
        </div>
      </div>
    );
  }

  const leftInline = !narrow && s.leftOpen;
  const leftDrawer = narrow && s.leftOpen;
  const rightDrawer = compact && s.rightOpen;

  return (
    <Tooltip.Provider delayDuration={250}>
      <div data-workstation className="flex h-full min-h-0 flex-1 flex-col overflow-hidden font-geist text-[13px]" style={{ background: C.bg, color: C.fg }}>
        {dragging && <DropOverlay />}
        {!leftDrawer && !rightDrawer && (
          <button type="button" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-30 focus:rounded focus:px-3 focus:py-2"
            style={{ background: C.panel }} onClick={() => workspace.current?.focus()}>
            Skip to workspace
          </button>
        )}
        <TopBar onPalette={(event) => openPalette(event.currentTarget)} onToggleLeft={toggleLeft} onToggleRight={toggleRight} />
        <div className="relative flex min-h-0 flex-1">
          <StageRail inert={leftDrawer || rightDrawer} />
          {leftInline && (
            <aside aria-label="Parts panel" inert={rightDrawer} className="flex shrink-0">
              <div style={{ width: left }}><PartsTree /></div>
              {!rightDrawer && <Splitter width={left} setWidth={setLeft} defaultWidth={250} storageKey="ws.pane.left" label="Resize parts panel" min={200} max={420} />}
            </aside>
          )}
          <main ref={workspace} tabIndex={-1} inert={leftDrawer || rightDrawer} aria-label={STAGES.find((stage) => stage.id === s.stage)?.label} className="relative flex min-w-0 flex-1 flex-col">
            <WorkspaceContext />
            <Onboarding />
            {/* Render only the active stage: visited stages must unmount so
              their R3F viewports release GL contexts instead of lingering
              hidden with live contexts that steal probe and event targets. */}
            <div key={s.stage} className="min-h-0 flex-1 flex-col" style={{ display: 'flex' }}>
              <Suspense fallback={<StageLoading label={STAGES.find((x) => x.id === s.stage)?.label ?? s.stage} />}>
                {center[s.stage]}
              </Suspense>
            </div>
          </main>
          {leftDrawer && <PanelDrawer side="left" label="Parts panel" width={Math.min(left, 320)} onClose={toggleLeft}><PartsTree /></PanelDrawer>}
          <div role={!compact && s.rightOpen ? 'complementary' : undefined}
            aria-label={!compact && s.rightOpen ? 'Inspector' : undefined} className="flex shrink-0">
            {!compact && s.rightOpen && <Splitter width={right} setWidth={setRight} defaultWidth={320} storageKey="ws.pane.right" label="Resize inspector" min={270} max={480} invert onDragChange={setDraggingRight} />}
            {(!compact || rightDrawer) && (
              <PanelDrawer side="right" label="Inspector" width={compact ? Math.min(right, 400) : right} onClose={toggleRight}
                panelRef={inspectorPanel} inline={compact ? undefined : { open: s.rightOpen, dragging: draggingRight }}>
                <Suspense fallback={<StageLoading label="inspector" />}>
                  {inspector[s.stage]}
                </Suspense>
              </PanelDrawer>
            )}
          </div>
        </div>
        <StatusBar />
        <Palette open={palette} setOpen={setPalette}
          openShortcuts={() => openShortcuts(paletteLauncher.current ?? document.querySelector('[data-palette-trigger]'))}
          onCloseAutoFocus={(event) => restoreDialogFocus(event, paletteLauncher, '[data-palette-trigger]')} />
        <Shortcuts open={shortcuts} setOpen={setShortcuts}
          onCloseAutoFocus={(event) => restoreDialogFocus(event, shortcutsLauncher, '[data-help-trigger]')} />
        <HelpCenter onOpenShortcuts={() => openShortcuts(document.querySelector('[data-help-trigger]'))} />
        <AeroModelProvenanceDialog />
        <Toasts />
        <StartChooser canResume={restoredWork} />
      </div>
    </Tooltip.Provider>
  );
}
