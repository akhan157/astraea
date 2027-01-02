/** Everything an Astraea window needs whatever it looks like: dialogs, shortcuts, saving, dropping files, running. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Popover, Tooltip } from 'radix-ui';
import { AlertTriangle, BookOpen, CheckCircle2, Download, Loader2, Monitor, Play, Redo2, Search, Square, Undo2 } from 'lucide-react';
import { committedRun, consoleSessionState, runName, useConsoleJobs, useWS } from '../console/store';
import { useChanges, useLiftoffStability } from '../console/hooks';
import { C } from '../console/kit/theme';
import { Segmented } from '../console/kit/Fields';
import { show } from '../console/kit/units';
import { ResultValue } from '../console/kit/Value';
import { Palette, type PalettePlace, Shortcuts, WhyStale, useRunControl, useRunStatus } from '../console/shell/Shell';
import { Toasts } from '../console/shell/Toasts';
import { StartChooser, openStartChooser } from '../console/shell/StartChooser';
import { HelpCenter } from '../console/shell/HelpCenter';
import { WorkspaceDetail } from '../console/shell/WorkspaceDetail';
import { closeFeatureExplorer, openHelpCenter, shouldShowWelcomeOnStart, useFeatureExplorer, useOnboardingStore } from '../console/shell/onboardingState';
import { AeroModelProvenanceDialog } from '../console/evidence/AeroModelProvenance';
import { DropOverlay, useProjectDrop } from '../console/shell/ProjectChrome';
import { VerificationCountsSummary, useVerificationVerdict } from '../console/stages/VerificationSummary';
import { saveProjectToFile } from '../state/projectIo';
import { useRecoveryNote } from '../state/workingSession';
import { useSessionStore } from '../state/session';
import { shortcutLabel } from '../lib/platform';
import { offeredFrontends, setFrontend, useFrontend, type FrontendId } from './select';
import { useShownRun, type ToolId } from './tools';

const dialogOpen = () => Array.from(document.querySelectorAll('[role="dialog"]:not([data-fe-pane]), [role="alertdialog"]'))
  .some((d) => !d.closest('details:not([open]), [hidden], [data-state="closed"]'));

/** Sent when a place is picked in search; the front end that listed it opens it. */
export const OPEN_PLACE = 'fe:open-place';

export function FrontendShell({ id, children, places }: { places?: readonly PalettePlace[]; id: Exclude<FrontendId, 'current'>; children: (openPalette: () => void) => ReactNode }) {
  const restored = useRecoveryNote((s) => s.message?.startsWith('Restored') ?? false);
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const launcher = useRef<HTMLElement | null>(null);
  const flags = useRef({ palette, shortcuts });
  flags.current = { palette, shortcuts };
  const { dragging } = useProjectDrop();
  // On <html>, because menus and dialogs mount outside this tree.
  useLayoutEffect(() => {
    document.documentElement.dataset.fe = id;
    return () => { delete document.documentElement.dataset.fe; };
  }, [id]);
  const open = (set: (v: boolean) => void) => {
    launcher.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    set(true);
  };
  const giveBackFocus = (event: Event) => {
    event.preventDefault();
    const back: RefObject<HTMLElement | null> = launcher;
    if (back.current?.isConnected && back.current !== document.body) back.current.focus();
    else document.querySelector<HTMLElement>('[data-palette-trigger]')?.focus();
  };
  useEffect(() => { if (!committedRun()) void useConsoleJobs.getState().run(); }, []);
  useEffect(() => {
    if (shouldShowWelcomeOnStart() && (typeof window === 'undefined' || window.innerWidth >= 720)) openStartChooser();
    const onShortcuts = () => open(setShortcuts);
    window.addEventListener('ws:shortcuts', onShortcuts);
    return () => window.removeEventListener('ws:shortcuts', onShortcuts);
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const st = consoleSessionState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const t = e.target;
      const slider = t instanceof HTMLInputElement && t.type === 'range';
      const typing = (t instanceof HTMLInputElement && !slider) || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
      if (flags.current.palette && mod && key === 'k') { e.preventDefault(); setPalette(false); return; }
      if (e.defaultPrevented || flags.current.palette || flags.current.shortcuts || dialogOpen()) return;
      if (e.key === 'Escape') { if (!typing && !slider) st.set({ selectedId: null }); return; }
      if (mod && key === 'k') { e.preventDefault(); open(setPalette); return; }
      if (mod && key === 's') { e.preventDefault(); window.dispatchEvent(new CustomEvent('ws:save')); return; }
      // Run stays where you are: the results are always on screen here.
      if (mod && e.key === 'Enter') { e.preventDefault(); void st.run(); return; }
      if (mod && key === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return; }
      if (mod && key === 'y' && !typing) { e.preventDefault(); st.redo(); return; }
      if (typing || slider || mod || e.altKey) return;
      if (e.key === '?') { open(setShortcuts); return; }
      const stage = (['design', 'aero', 'flight', 'verify', 'build'] as const)[Number(e.key) - 1];
      if (stage) st.set({ stage });
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  return (
    <Tooltip.Provider delayDuration={250}>
      <div data-workstation data-fe-root={id} className="font-geist text-[13px]" style={{ background: C.bg, color: C.fg }}>
        {dragging && <DropOverlay />}
        {children(() => open(setPalette))}
        <GuidedExampleNotice />
        <Palette places={places} onPlace={(place) => window.dispatchEvent(new CustomEvent(OPEN_PLACE, { detail: place }))} open={palette} setOpen={setPalette} openShortcuts={() => setShortcuts(true)} onCloseAutoFocus={giveBackFocus} />
        <Shortcuts open={shortcuts} setOpen={setShortcuts} onCloseAutoFocus={giveBackFocus} />
        <HelpCenter onOpenShortcuts={() => setShortcuts(true)} />
        <AeroModelProvenanceDialog />
        <Toasts />
        <StartChooser canResume={restored} />
      </div>
    </Tooltip.Provider>
  );
}

/** The guided example points at parts of the current workstation, so it runs there. */
function GuidedExampleNotice() {
  const step = useSessionStore((s) => s.onboarding);
  const chapter = useFeatureExplorer((s) => s.chapter);
  if (step === null && chapter === null) return null;
  return (
    <div role="status" className="fe-notice ws-pop">
      <span>The guided example runs in the current workstation. Your rocket stays open.</span>
      <button type="button" className="ws-primary rounded px-3 py-1.5" onClick={() => setFrontend('current')}>Open it there</button>
      <button type="button" className="ws-ghost rounded px-3 py-1.5" onClick={() => { consoleSessionState().set({ onboarding: null }); closeFeatureExplorer(); }}>Stay here</button>
    </div>
  );
}

/**
 * Compact read-only summary guard for viewports narrower than a desktop window (< 720px).
 * Matches Classic Workstation's escape-hatch pattern (`Continue anyway`, `Save file`, `Help`).
 */
export function SmallWindowGuard({ onContinue, label = 'Flightline' }: { onContinue: () => void; label?: string }) {
  const s = useWS();
  const liftoff = useLiftoffStability();
  const changes = useChanges();
  const { entries, verdict } = useVerificationVerdict();
  const storagePersistent = useOnboardingStore((st) => st.storagePersistent);
  const run = s.committed?.run;
  const failedGates = entries.filter((g) => g.status === 'fail' || g.status === 'invalid');
  const unknownGates = entries.filter((g) => g.status === 'unknown' || g.status === 'needs-run');
  const cautionGates = entries.filter((g) => g.status === 'caution');
  const attentionGates = [...failedGates, ...unknownGates, ...cautionGates].slice(0, 4);
  const apogeeText = run && Number.isFinite(run.summary.apogee.value)
    ? (() => { const f = show(run.summary.apogee.value, 'dist', s.units); return `${f.text} ${f.unit}`; })()
    : 'Not run yet';
  const stabilityText = liftoff && Number.isFinite(liftoff.margin.value)
    ? `${liftoff.margin.value.toFixed(2)} cal`
    : 'Unavailable';
  const verdictColor = failedGates.length > 0 ? C.bad : unknownGates.length > 0 || cautionGates.length > 0 ? C.changed : C.ok;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto p-4" style={{ background: C.bg, color: C.fg }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="desktop-window-notice"
        className="w-full max-w-sm rounded-xl p-5 shadow-2xl"
        style={{ background: C.panel, border: `1px solid ${C.lineStrong}` }}
      >
        <h1 id="desktop-window-notice" className="text-[15px] font-semibold">Astraea is designed for a desktop-size window</h1>
        <p className="mt-1.5 text-[12px] leading-relaxed" style={{ color: C.muted }}>
          {label} needs room for the workflow steps, tool panel, and 3D stage. Here is a compact read-only summary of your open rocket:
        </p>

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
              <span>Checks verdict: {verdict.title}</span>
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
            onClick={onContinue}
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
            onClick={() => { onContinue(); openHelpCenter(); }}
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

export function RunButton() {
  const s = useWS();
  const { ready, runLabel, blocker, runTitle } = useRunControl();
  if (s.running) {
    return <button type="button" className="ws-primary fe-run" onClick={s.cancelRun}><Loader2 size={14} className="animate-spin" aria-hidden="true" />Running<Square size={10} fill="currentColor" aria-hidden="true" /><span className="sr-only">Cancel run</span></button>;
  }
  return (
    <span className="relative inline-flex">
      <button type="button" className="ws-primary fe-run" disabled={!ready || !s.native} title={runTitle} aria-describedby={blocker ? 'fe-run-blocker' : undefined} onClick={() => void s.run()}>
        <Play size={12} fill="currentColor" aria-hidden="true" />
        <span className="fe-run-long">{runLabel}</span>
        <span className="fe-run-short" aria-hidden="true">Run</span>
      </button>
      {blocker && <span id="fe-run-blocker" role="status" className="fe-blocker ws-pop">Can’t run: {blocker}</span>}
    </span>
  );
}

export function RunState() {
  const status = useRunStatus();
  const color = { ok: C.ok, changed: C.changed, running: C.accent, bad: C.bad, idle: C.dim }[status.tone];
  return (
    <WhyStale trigger={
      <button type="button" data-run-status={status.tone} className="fe-runstate" title={status.long}>
        <span aria-hidden="true" style={{ background: color }} />{status.text}
      </button>
    } />
  );
}

export function UndoRedo() {
  const s = useWS();
  return (
    <span className="inline-flex">
      <button type="button" className="ws-icon-btn fe-icon" aria-label="Undo" title={`Undo  ${shortcutLabel('undo')}`} disabled={!s.canUndo} onClick={() => s.undo()}><Undo2 size={15} /></button>
      <button type="button" className="ws-icon-btn fe-icon" aria-label="Redo" title={`Redo  ${shortcutLabel('redo')}`} disabled={!s.canRedo} onClick={() => s.redo()}><Redo2 size={15} /></button>
    </span>
  );
}

export function SearchButton({ onOpen, label = 'Search or type a value' }: { onOpen: () => void; label?: string }) {
  return (
    <button type="button" data-palette-trigger className="fe-search ws-ghost" onClick={onOpen} title={`Command palette  ${shortcutLabel('search')}`} aria-label="Command palette">
      <Search size={13} aria-hidden="true" /><span>{label}</span><kbd>{shortcutLabel('search')}</kbd>
    </button>
  );
}

export function UnitsSwitch() {
  const s = useWS();
  return <Segmented ariaLabel="Display units" size="sm" value={s.units} onChange={(units) => s.set({ units })} options={[{ value: 'metric', label: 'mm, m' }, { value: 'imperial', label: 'in, ft' }]} />;
}

export function DisplayMenu({ themeLabel }: { themeLabel: string }) {
  const s = useWS();
  const { run } = useShownRun();
  const frontend = useFrontend((st) => st.id);
  return (
    <Popover.Root>
      <Popover.Trigger asChild><button type="button" className="ws-ghost fe-text-btn" aria-label="Display" title="Display settings (version, theme, units)"><Monitor size={14} aria-hidden="true" /><span className="fe-top-label">Display</span></button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} aria-label="Display settings" className="ws-pop fe-menu z-50">
          <div className="fe-menu-row"><span>Version</span><Segmented ariaLabel="Version" size="sm" value={frontend} onChange={setFrontend} options={offeredFrontends(frontend).map((f) => ({ value: f.id, label: f.label, title: f.title }))} /></div>
          <div className="fe-menu-row"><span>{themeLabel}</span><Segmented ariaLabel={themeLabel} size="sm" value={s.theme} onChange={(t) => s.setTheme(t)} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} /></div>
          <div className="fe-menu-row"><span>Units</span><UnitsSwitch /></div>
          <div><p className="mb-1.5">Detail inside the panels</p><WorkspaceDetail /></div>
          <button type="button" className="ws-ghost fe-text-btn" onClick={(e) => window.dispatchEvent(new CustomEvent('ws:shortcuts', { detail: e.currentTarget }))}>Keyboard shortcuts</button>
          <p style={{ color: C.dim }}>{s.native ? 'Astraea engine, 6-DOF' : 'Engine unavailable in this browser'}{run ? `, last run took ${run.durationMs.toFixed(0)} ms` : ''}</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function TemporarySession() {
  const persistent = useOnboardingStore((s) => s.storagePersistent);
  if (persistent) return null;
  return (
    <button type="button" className="fe-text-btn" style={{ color: C.changed }} onClick={() => openHelpCenter({ topicId: 'saving-and-storage' })} title="Browser storage is temporary in this session. Download a copy to keep your work.">
      <AlertTriangle size={13} aria-hidden="true" />Temporary session
    </button>
  );
}

export interface HeadlineItem { id: string; label: string; value: ReactNode; tool: ToolId; old?: boolean }

/** The numbers a team asks for first. Each front end shows them once and links each to its tool. */
export function useHeadline(): { items: HeadlineItem[]; note: string | null } {
  const { run, candidate } = useShownRun();
  const liftoff = useLiftoffStability();
  const stale = useChanges().length > 0;
  const none = <span style={{ color: C.dim }}>{candidate ? <><span aria-hidden="true">—</span><span className="sr-only">Not shown for the experimental model</span></> : 'Not run'}</span>;
  const items: HeadlineItem[] = [
    { id: 'apogee', label: 'Apogee', value: run ? <ResultValue r={run.summary.apogee} size="lg" label="Apogee" /> : none, tool: 'results', old: stale },
    { id: 'mach', label: 'Top speed', value: run ? <ResultValue r={run.summary.maxMach} size="lg" label="Max Mach" /> : none, tool: 'timeline', old: stale },
    { id: 'stability', label: 'Stability at liftoff', value: liftoff ? <ResultValue r={liftoff.margin} size="lg" label="Stability at liftoff (live)" /> : <span style={{ color: C.dim }}>Unavailable</span>, tool: 'breakdown' },
    { id: 'rail', label: 'Rail exit', value: run ? <ResultValue r={run.summary.railExitSpeed} size="lg" label="Rail exit speed" /> : none, tool: 'launch', old: stale },
    { id: 'descent', label: run && !run.summary.descentRate ? 'Touchdown speed' : 'Descent rate', value: run ? <ResultValue r={run.summary.descentRate ?? run.summary.landingSpeed} size="lg" label="Descent rate at touchdown" /> : none, tool: 'recovery', old: stale },
    { id: 'drift', label: 'Drift', value: run ? <ResultValue r={run.summary.drift} size="lg" label="Drift" /> : none, tool: 'map', old: stale },
    { id: 'checks', label: 'Checks', value: <VerificationCountsSummary />, tool: 'checks' },
  ];
  return { items, note: run && stale ? `Flight numbers are from ${runName(run)}, before your latest edits.` : null };
}

/** A drag handle that also works from the keyboard. */
export function Splitter({ label, axis, value, min, max, onChange, invert }: {
  label: string; axis: 'x' | 'y'; value: number; min: number; max: number; onChange: (v: number) => void; invert?: boolean;
}) {
  const from = useRef<{ at: number; v: number } | null>(null);
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(v)));
  const sign = invert ? -1 : 1;
  return (
    <div role="separator" tabIndex={0} aria-label={label} aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      className="fe-splitter" data-axis={axis}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = { at: axis === 'x' ? e.clientX : e.clientY, v: value }; }}
      onPointerMove={(e) => { if (from.current) onChange(clamp(from.current.v + sign * ((axis === 'x' ? e.clientX : e.clientY) - from.current.at))); }}
      onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}
      onKeyDown={(e) => {
        const d = ({ ArrowRight: 16, ArrowDown: 16, ArrowLeft: -16, ArrowUp: -16 } as Record<string, number>)[e.key];
        if (d) { e.preventDefault(); onChange(clamp(value + sign * d)); }
      }} />
  );
}
