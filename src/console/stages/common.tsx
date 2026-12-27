import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { DetailsToggle, useEssentialsDetails } from './Essentials';
import { C } from '../kit/theme';
import { useFreshness } from '../hooks';
import { FreshnessBadge } from '../kit/Status';
import { WhyStale } from '../shell/Shell';
import { useCommittedRun, type StageRef } from '../store';
import { takePendingDockTab, clearPendingDockTab } from '../../state/session';
import { InfoPopover } from '../kit/InfoPopover';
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

/** Switch a workspace's dock to a tab (works whether it is already mounted or about to mount). */
export { requestDockTab } from '../../state/session';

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
export function WithDock({ main, tabs, secondaryLabel, secondaryOpens, initial = 260, storageKey, hideMain = false, tabBarRight, tabBarLeft, onTabChange }: {
  main: ReactNode;
  tabs: { id: string; label: ReactNode; body: ReactNode; secondary?: boolean }[];
  secondaryLabel?: string;
  /** Tab the Show button lands on, when its label names one. */
  secondaryOpens?: string;
  initial?: DockDefault;
  storageKey: string;
  hideMain?: boolean;
  tabBarRight?: ReactNode;
  /** Quiet content before the tabs (a workspace's dock title). */
  tabBarLeft?: ReactNode;
  onTabChange?: (id: string) => void;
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
  // Follow the default as results become available until a user or navigation
  // request selects a tab. A selection missing from this layout cannot be active.
  const [selection, setTabState] = useState(() => takePendingDockTab(storageKey, tabs.map((t) => t.id)));
  const tab = tabs.find(t => t.id === selection)?.id ?? tabs[0]?.id;
  // Keep the complete registry for pending navigation and command-palette requests.
  const { essentials, detailed, setOpen } = useEssentialsDetails();
  const secondary = tabs.filter((t) => t.secondary);
  const selectedSecondary = secondary.some((t) => t.id === tab);
  const showAll = detailed || selectedSecondary;
  const revealSecondary = useRef(false);
  const visibleTabs = showAll ? tabs : tabs.filter((t) => !t.secondary);
  const setTab = (id: string) => { setTabState(id); onTabChange?.(id); };
  const toggleTabs = () => {
    revealSecondary.current = !showAll;
    if (selectedSecondary) setTab(tabs[0].id);
    else if (!showAll && secondaryOpens !== undefined) setTab(secondaryOpens);
    setOpen(!showAll);
  };
  useEffect(() => { if (tab !== undefined) onTabChange?.(tab); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onTabRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ storageKey?: string; tabId?: string }>).detail;
      if (detail?.storageKey === storageKey && detail.tabId && tabs.some((t) => t.id === detail.tabId)) {
        clearPendingDockTab();
        setTab(detail.tabId);
      }
    };
    window.addEventListener('ws:dock-tab', onTabRequest);
    return () => window.removeEventListener('ws:dock-tab', onTabRequest);
  }, [storageKey, tabs]); // eslint-disable-line react-hooks/exhaustive-deps
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const selector = revealSecondary.current ? '[data-secondary-tab]' : '[role="tab"][data-state="active"]';
    revealSecondary.current = false;
    const active = list.current?.querySelector<HTMLElement>(selector);
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab, showAll]);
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
    // Let the stage scroll when the main pane, separator and dock cannot fit together.
    <div ref={root} className={`flex flex-1 flex-col overflow-hidden ${hideMain ? 'min-h-[120px]' : 'min-h-[286px]'}`}>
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
        <div className="flex shrink-0 flex-nowrap items-center justify-end gap-1.5 overflow-hidden" style={{ borderBottom: `1px solid ${C.line}` }}>
          {tabBarLeft}
          <Tabs.List ref={list} className="thin-scroll flex h-9 min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto overflow-y-hidden px-1.5 pr-2">
            {visibleTabs.map((t) => (
              <Tabs.Trigger key={t.id} value={t.id} data-dock-tab={t.id} data-secondary-tab={t.secondary || undefined} className="relative shrink-0 rounded-t px-2 text-[12px] whitespace-nowrap transition-colors hover:text-[var(--c-fg)]" style={{ color: tab === t.id ? C.fg : C.dim, fontWeight: tab === t.id ? 500 : 400 }}>
                {t.label}{tab === t.id && <span className="absolute right-1.5 bottom-0 left-1.5 h-[2px] rounded-full" style={{ background: C.accent }} />}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          {essentials && secondary.length > 0 && (
            <DetailsToggle open={showAll} label={secondaryLabel ?? 'more tabs'} onToggle={toggleTabs}
              hint={secondary.map((t) => t.label).join(' · ')} />
          )}
          {tabBarRight && (
            <span className="flex min-w-0 shrink items-center pl-2.5" style={{ borderLeft: `1px solid ${C.line}` }}>
              {tabBarRight}
            </span>
          )}
          {!hideMain && (
            <span className="flex shrink-0 items-center pl-1" style={{ borderLeft: `1px solid ${C.line}` }}>
              <button type="button" onClick={() => setExpanded((v) => !v)} aria-pressed={expanded} aria-label={expanded ? 'Restore panel size' : 'Expand panel'} title={expanded ? 'Restore panel size' : 'Expand panel to the full stage height'}
                className="mr-1.5 shrink-0 rounded p-1.5 hover:bg-[var(--c-hover)]">
                {expanded ? <Minimize2 size={13} color={C.muted} /> : <Maximize2 size={13} color={C.muted} />}
              </button>
            </span>
          )}
        </div>
        {visibleTabs.map((t) => <Tabs.Content key={t.id} value={t.id} className="min-h-0 flex-1 overflow-auto thin-scroll">{t.body}</Tabs.Content>)}
      </Tabs.Root>
    </div>
  );
}

/** Workspace title row with freshness badge; clicking a stale badge opens the dependency view. */
export function StageHeader({ stage, title, sub, right, inlineSub = false, fill, info, infoTitle }: {
  stage: StageRef; title: string; sub?: ReactNode; right?: ReactNode; inlineSub?: boolean;
  /** Takes the remaining width and can wrap onto its own row. */
  fill?: ReactNode;
  /** Methodology prose, behind a `?` beside the title. */
  info?: ReactNode;
  infoTitle?: string;
}) {
  const { state, reasons } = useFreshness(stage);
  // Stages that show flight results say when the stored run was computed with a drag calibration.
  const candidateSelected = useProjectStore((state) => isCandidateFlightModel(resolveFlightModel(state.project.flightModel)));
  const committed = useCommittedRun();
  const calibration = candidateSelected ? undefined : committed?.run?.dragCalibration;
  const showsFlight = stage === 'flight' || stage === 'recovery' || stage === 'verify' || stage === 'build';
  const badge = <FreshnessBadge state={state} detail={state === 'stale' ? `${reasons.length} input${reasons.length > 1 ? 's' : ''} changed` : undefined} onClick={state === 'stale' ? () => undefined : undefined} />;
  return (
    <div data-stage-header tabIndex={-1} className="flex min-h-[44px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 outline-none" style={{ borderBottom: `1px solid ${C.line}`, background: C.panel }}>
      <div className="flex items-center gap-1.5">
        <h1 className="text-[14px] font-semibold tracking-[-0.01em]">{title}</h1>
        {info && <InfoPopover title={infoTitle ?? `About ${title}`}>{info}</InfoPopover>}
      </div>
      {state === 'stale' ? <WhyStale trigger={<span>{badge}</span>} /> : badge}
      {sub && <span className={inlineSub ? "min-w-0 max-w-full text-[12px] leading-snug" : "min-w-0 max-w-full truncate text-[12px] leading-snug"} style={{ color: C.dim }}>{sub}</span>}
      {fill && (
        <div className={state === 'stale' ? 'order-last w-full min-w-0 pt-0.5' : 'min-w-0 flex-1 basis-[260px]'}>
          {fill}
        </div>
      )}
      <span className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{showsFlight && calibration && <DragCalibrationChip calibration={calibration} />}{right}</span>
    </div>
  );
}

/** One card: the shared container (hairline border, paper shadow in Launch-Field). */
export function Card({ title, info, infoTitle, right, children, className, bodyClassName, ...rest }: {
  title?: ReactNode; info?: ReactNode; infoTitle?: string; right?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'title'>) {
  return (
    <section {...rest} className={`ws-card ${className ?? ''}`}>
      {(title || right) && (
        <header className="flex min-h-[36px] items-center gap-2 px-3.5 pt-2.5 pb-1.5">
          {title && <span className="ws-eyebrow">{title}</span>}
          {info && <InfoPopover title={infoTitle ?? (typeof title === 'string' ? title : undefined)}>{info}</InfoPopover>}
          {right && <span className="ml-auto flex items-center gap-2">{right}</span>}
        </header>
      )}
      <div className={bodyClassName ?? 'px-3.5 pb-3.5'}>{children}</div>
    </section>
  );
}

/** One instrument readout in a workspace KPI strip: eyebrow label, a large tabular value, one quiet line under it. */
export function Kpi({ label, children, sub, info, tone, ...rest }: {
  label: ReactNode; children: ReactNode; sub?: ReactNode; info?: ReactNode; tone?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children'>) {
  return (
    <div {...rest} className="min-w-0 px-4 py-2.5" data-kpi>
      <div className="ws-eyebrow flex items-center gap-1.5 whitespace-nowrap">{label}{info && <InfoPopover title={typeof label === 'string' ? label : undefined}>{info}</InfoPopover>}</div>
      <div className="mt-1 truncate font-geist-mono text-[19px] leading-none font-medium tracking-[-0.01em] tnum" style={{ color: tone ?? C.fg }}>{children}</div>
      {sub && <div className="mt-1 truncate text-[11px]" style={{ color: C.dim }}>{sub}</div>}
    </div>
  );
}

/** The KPI strip: hairline-divided readouts under a workspace header. */
export function KpiStrip({ children, ...rest }: { children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className="thin-scroll grid shrink-0 grid-cols-[repeat(auto-fit,minmax(150px,1fr))] overflow-x-auto divide-x divide-[var(--c-line)]" data-kpi-strip style={{ borderBottom: `1px solid ${C.line}`, background: C.panel }}>
      {children}
    </div>
  );
}
