import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { C } from '../kit/theme';
import { useFreshness } from '../hooks';
import { FreshnessBadge } from '../kit/Status';
import { WhyStale } from '../shell/Shell';
import { useCommittedRun, type StageId } from '../store';
import { useProjectStore } from '../../state/project';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { DragCalibrationChip } from '../evidence/CalibrationChip';

/** A dock's first-use height: fixed pixels, or a share of the room the stage gives it. */
export type DockDefault = number | ((availableHeight: number) => number);

/** The height a scaled or fixed default asks for, given the stage's free height. */
export function defaultDockHeight(initial: DockDefault, availableHeight: number): number {
  return typeof initial === 'function' ? initial(availableHeight) : initial;
}

/** The separator height the user last set, or null when the first-use default still applies. */
export function storedDockHeight(storageKey: string): number | null {
  try {
    const value = Number(localStorage.getItem(`ws.dock.${storageKey}`));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch { return null; }
}

/** Pending dock-tab selection requested before a stage mounts (e.g. from Command Palette). */
let pendingDockTab: { storageKey: string; tabId: string } | null = null;

/** Switch a stage's dock to a specific tab (works whether the stage is already mounted or about to mount). */
export function requestDockTab(storageKey: string, tabId: string): void {
  pendingDockTab = { storageKey, tabId };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ws:dock-tab', { detail: { storageKey, tabId } }));
  }
}

/**
 * Center column: a main area over a resizable tabbed dock.
 *
 * A scaled `initial` follows the room the stage gives the dock until the user
 * drags the separator (or uses its arrow keys); from then on the stored height
 * always wins. A window resize therefore cannot leave a dock sized for a tall
 * window inside a short one.
 *
 * The tab bar scrolls sideways when its tabs are wider than the dock (the
 * selected tab is kept in view), and Expand gives the dock the whole stage
 * except the main area's 160 px minimum, for reading a Trade study or a Monte
 * Carlo setup whole. Expand is a view state: it never changes the stored height.
 */
export function WithDock({ main, tabs, initial = 260, storageKey, hideMain = false, tabBarRight }: {
  main: ReactNode;
  tabs: { id: string; label: ReactNode; body: ReactNode }[];
  initial?: DockDefault;
  storageKey: string;
  hideMain?: boolean;
  tabBarRight?: ReactNode;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  const [stored, setStored] = useState<number | null>(() => storedDockHeight(storageKey));
  const [h, setH] = useState(() => stored ?? (typeof initial === 'number' ? initial : 0));
  const hRef = useRef(h);
  hRef.current = h;
  const [dragging, setDragging] = useState(false);
  useLayoutEffect(() => {
    if (stored !== null) return;
    const el = root.current;
    if (!el) return;
    const apply = () => {
      const next = defaultDockHeight(initial, el.clientHeight);
      setH((prev) => (Math.abs(next - prev) < 1 ? prev : next));
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, [initial, stored]);
  const [tab, setTab] = useState(() => {
    if (pendingDockTab?.storageKey === storageKey && tabs.some((t) => t.id === pendingDockTab!.tabId)) {
      const id = pendingDockTab.tabId;
      pendingDockTab = null;
      return id;
    }
    return tabs[0]?.id;
  });
  useEffect(() => {
    const onTabRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ storageKey?: string; tabId?: string }>).detail;
      if (detail?.storageKey === storageKey && detail.tabId && tabs.some((t) => t.id === detail.tabId)) {
        pendingDockTab = null;
        setTab(detail.tabId);
      }
    };
    window.addEventListener('ws:dock-tab', onTabRequest);
    return () => window.removeEventListener('ws:dock-tab', onTabRequest);
  }, [storageKey, tabs]);
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const active = list.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
  const start = useRef<{ y: number; h: number } | null>(null);
  const maxHeight = () => {
    const avail = root.current?.clientHeight;
    return Math.max(120, (avail && avail > 0 ? avail : innerHeight) - 166);
  };
  const clampHeight = (v: number) => Math.max(120, Math.min(maxHeight(), Math.round(v)));
  const save = (v: number) => {
    setStored(v);
    try { localStorage.setItem(`ws.dock.${storageKey}`, String(v)); } catch { /* ignore */ }
  };
  const finishDrag = () => {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    save(hRef.current);
  };
  const resetHeight = () => {
    const avail = root.current?.clientHeight ?? 0;
    const reset = defaultDockHeight(initial, avail);
    setExpanded(false);
    setStored(null);
    hRef.current = reset;
    setH(reset);
    try { localStorage.removeItem(`ws.dock.${storageKey}`); } catch { /* ignore */ }
  };
  const ariaMax = Math.max(120, Math.round((root.current?.clientHeight || 600) - 166));
  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {!hideMain && (
        <>
          <div className="relative min-h-[160px] flex-1">{main}</div>
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize bottom panel"
            aria-valuenow={Math.round(h)}
            aria-valuemin={120}
            aria-valuemax={ariaMax}
            tabIndex={0}
            title="Drag to resize · double-click to reset"
            className="group relative flex h-[6px] shrink-0 cursor-row-resize items-center justify-center hover:bg-[var(--c-hover)] focus-visible:bg-[var(--c-hover)] outline-none"
            style={{ borderTop: `1px solid ${C.line}`, background: dragging ? C.hover : undefined }}
            onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); setExpanded(false); setDragging(true); start.current = { y: e.clientY, h: hRef.current }; }}
            onPointerMove={(e) => {
              if (!start.current) return;
              const next = clampHeight(start.current.h - (e.clientY - start.current.y));
              hRef.current = next;
              setH(next);
            }}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onDoubleClick={resetHeight}
            onKeyDown={(e) => {
              const next = e.key === 'ArrowUp' ? clampHeight(hRef.current + 16) : e.key === 'ArrowDown' ? clampHeight(hRef.current - 16) : null;
              if (next !== null) { e.preventDefault(); setExpanded(false); hRef.current = next; setH(next); save(next); }
              else if (e.key === 'Home') { e.preventDefault(); resetHeight(); }
            }}
          >
            <span aria-hidden="true" className="h-[2px] w-8 rounded-full opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" style={{ background: C.lineStrong }} />
          </div>
        </>
      )}
      {/* The stored height is a preference; on short windows the main area keeps its 160 px minimum. */}
      <Tabs.Root
        value={tab}
        onValueChange={setTab}
        data-dock-expanded={expanded || hideMain ? 'true' : undefined}
        className={hideMain ? 'flex min-h-0 flex-1 flex-col' : 'flex shrink-0 flex-col'}
        style={hideMain ? { background: C.panel } : { height: expanded ? '100%' : h, maxHeight: 'calc(100% - 166px)', minHeight: 120, background: C.panel }}
      >
        <div className="flex shrink-0 items-center" style={{ borderBottom: `1px solid ${C.line}` }}>
          <Tabs.List ref={list} className="thin-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden px-2">
            {tabs.map((t) => (
              <Tabs.Trigger key={t.id} value={t.id} className="relative shrink-0 px-2.5 py-2 text-[12px] whitespace-nowrap hover:bg-[var(--c-hover)]" style={{ color: tab === t.id ? C.fg : C.muted }}>
                {t.label}{tab === t.id && <span className="absolute right-2 bottom-0 left-2 h-[2px] rounded-full" style={{ background: C.accent }} />}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          {tabBarRight}
          {!hideMain && (
            <button type="button" onClick={() => setExpanded((v) => !v)} aria-pressed={expanded} aria-label={expanded ? 'Restore panel size' : 'Expand panel'} title={expanded ? 'Restore panel size' : 'Expand panel to the full stage height'}
              className="mr-1.5 shrink-0 rounded p-1.5 hover:bg-[var(--c-hover)]">
              {expanded ? <Minimize2 size={13} color={C.muted} /> : <Maximize2 size={13} color={C.muted} />}
            </button>
          )}
        </div>
        {tabs.map((t) => <Tabs.Content key={t.id} value={t.id} className="min-h-0 flex-1 overflow-auto thin-scroll">{t.body}</Tabs.Content>)}
      </Tabs.Root>
    </div>
  );
}

/** Stage title row with freshness badge; clicking a stale badge opens the dependency view. */
export function StageHeader({ stage, title, sub, right, inlineSub = false, fill }: { stage: StageId; title: string; sub?: ReactNode; right?: ReactNode; inlineSub?: boolean; /** Takes the rest of the header row and truncates, never wrapping to a new row. */ fill?: ReactNode }) {
  const { state, reasons } = useFreshness(stage);
  // Stages that show flight results say when the stored run was computed with a drag calibration.
  const candidateSelected = useProjectStore((state) => isCandidateFlightModel(resolveFlightModel(state.project.flightModel)));
  const committed = useCommittedRun();
  const calibration = candidateSelected ? undefined : committed?.run?.dragCalibration;
  const showsFlight = stage === 'flight' || stage === 'recovery' || stage === 'verify' || stage === 'build';
  const badge = <FreshnessBadge state={state} detail={state === 'stale' ? `${reasons.length} input${reasons.length > 1 ? 's' : ''} changed` : undefined} onClick={state === 'stale' ? () => undefined : undefined} />;
  return (
    <div data-stage-header tabIndex={-1} className="flex min-h-[42px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 outline-none" style={{ borderBottom: `1px solid ${C.line}`, background: C.panel }}>
      <span className="text-[13.5px] font-medium">{title}</span>
      {state === 'stale' ? <WhyStale trigger={<span>{badge}</span>} /> : badge}
      {sub && <span className={inlineSub ? "min-w-0 text-[12px] leading-snug" : "w-full order-last min-w-0 text-[12px] leading-snug 2xl:order-none 2xl:w-auto 2xl:truncate"} style={{ color: C.muted }}>{sub}</span>}
      {fill && (
        <div className={state === 'stale' ? 'order-last w-full min-w-0 pt-0.5' : 'min-w-[260px] flex-1 basis-[260px] overflow-hidden'}>
          {fill}
        </div>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2">{showsFlight && calibration && <DragCalibrationChip calibration={calibration} />}{right}</span>
    </div>
  );
}
