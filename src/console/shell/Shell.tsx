import { isDesktop } from '../../desktop/external';
import { FeedbackDialog, openFeedback } from './FeedbackDialog';
import { WorkspaceDetail, modeIds, workspaceModes } from './WorkspaceDetail';
import { GUIDE_URL } from '../../lib/links';
import { useId, useState, type MouseEvent, type ReactNode } from 'react';
import { Popover, Dialog } from 'radix-ui';
import { Command } from 'cmdk';
import {
  Target, Flame, Wind, Activity, ShieldCheck, Package, Undo2, Redo2, Search, Play, Loader2, PanelLeft, PanelRight, ChevronRight, ChevronDown,
  Rows3, CircleDot, Keyboard, MessageSquare, LayoutTemplate, X, Sun, Moon, Layers, Bookmark, SlidersHorizontal, Compass, PencilRuler, FlaskConical, CloudSun,
  HelpCircle, BookOpen, AlertTriangle, ArrowRight, PlayCircle,
} from 'lucide-react';
import type { RocketComponent } from '../../core/types';
import { useSizingPreview } from './sizingGesture';
import { useWS, STAGES, PRESETS, presetKeyOf, runName, currentCandidateReadiness, runPreflight, type StageId, type StageRef } from '../store';
import { useProjectStore } from '../../state/project';
import { saveProjectToLibrary } from '../../state/projectIo';
import { useSessionStore } from '../../state/session';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { useChanges, useFreshness, useLiftoffStability, useCommittedLiftoffStability } from '../hooks';
import { resolveStage } from '../../state/session';
import { MARGIN_MAX, MARGIN_MIN } from '../data/adapter';
import { DEPENDS, RESULTS_OF, type Change } from '../diff';
import { setFrontend } from '../../frontends/select';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { InlineText, Kbd, Segmented } from '../kit/Fields';
import { ResultValue, DeltaChip } from '../kit/Value';
import { ValidityBadge } from '../kit/Status';
import { ProjectMenu, SaveControl, VehicleNameField } from './ProjectChrome';
import { useVerificationVerdict, VerificationCountsSummary } from '../stages/VerificationSummary';
import { openStartChooser, replaceDesign } from './StartChooser';
import { requestDockTab } from '../stages/common';
import { openFeatureExplorer, openHelpCenter, TOTAL_GUIDED_STEPS, useOnboardingStore } from './onboardingState';
import { resumeGuidedExample, startGuidedExample } from './Onboarding';

export const STAGE_ICON: Record<StageId, typeof Target> = { design: PencilRuler, aero: Wind, flight: Activity, verify: ShieldCheck, build: Package };
import { PART_ICON } from './partsIcons';
import { shortcutLabel } from '../../lib/platform';
export { PART_ICON } from './partsIcons';

/* ───────────── top bar ───────────── */

/** The brand mark: a delta silhouette over a rail line. */
export function BrandMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
      <path d="M9 1.5 L14.2 14.6 L9 11.6 L3.8 14.6 Z" fill={C.accent} />
      <path d="M9 1.5 L9 11.6 L3.8 14.6 Z" fill="currentColor" opacity="0.18" />
      <line x1="2.5" y1="16.6" x2="15.5" y2="16.6" stroke={C.lineStrong} strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

/** One-line run state for the breadcrumb pill. */
export function useRunStatus(): { tone: 'ok' | 'changed' | 'idle' | 'running' | 'bad'; text: string; long: string } {
  const s = useWS();
  const changes = useChanges();
  const flightFreshness = useFreshness('flight');
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const sizing = useSizingPreview(state => state.edit !== null);
  const essentials = useOnboardingStore((st) => st.interfaceMode === 'essentials');
  if (sizing) return { tone: 'changed', text: 'Resizing…', long: 'Previewing the new size. Release to apply.' };
  if (s.running) return { tone: 'running', text: 'Running…', long: 'Running the 6-DOF simulation' };
  if (s.runError) return { tone: 'bad', text: 'Run failed', long: `Run failed: ${s.runError}` };
  if (candidateSelected) {
    if (!s.committed?.candidate) return { tone: 'idle', text: 'Candidate · not run', long: 'Candidate selection · not run' };
    return flightFreshness.state === 'stale'
      ? { tone: 'changed', text: 'Candidate stale', long: 'Candidate result stale: selection or inputs changed' }
      : { tone: 'ok', text: 'Candidate · experimental', long: 'Candidate result · experimental' };
  }
  const run = s.committed?.run;
  if (!s.committed || !run) return { tone: 'idle', text: 'Not run yet', long: 'Current design · not run yet' };
  const name = runName(run);
  if (changes.length) {
    return {
      tone: 'changed',
      text: essentials ? `Design changed · ${name} out of date` : `${changes.length} change${changes.length > 1 ? 's' : ''} since ${name}`,
      long: `Current design: ${changes.length} change${changes.length > 1 ? 's' : ''} since ${name}. Press Run simulation to update.`,
    };
  }
  return { tone: 'ok', text: `${name} · current`, long: `${name} · matches current design` };
}

/** Whether Run can start, what it is called, and why not when it cannot. */
export function useRunControl() {
  const s = useWS();
  const readiness = runPreflight();
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const candidateReadiness = candidateSelected ? currentCandidateReadiness() : null;
  const ready = candidateSelected
    ? candidateReadiness !== null && candidateReadiness.issues.length === 0
    : readiness.runnable;
  const runLabel = s.running ? 'Running…' : candidateSelected ? 'Run candidate' : 'Run simulation';
  const blocker = !s.native ? 'this browser cannot run the engine'
    : !ready ? (candidateSelected ? candidateReadiness?.issues[0]?.message ?? 'the candidate inputs are incomplete' : readiness.issues[0]?.message ?? 'the inputs are incomplete')
      : null;
  const runTitle = `Run the ${candidateSelected ? 'candidate' : '6-DOF'} simulation  ${shortcutLabel('run')}${blocker ? ` (can't run: ${blocker})` : ''}`;
  return { ready, runLabel, blocker, runTitle };
}

export function TopBar({ onPalette, onToggleLeft, onToggleRight }: { onPalette: (event: MouseEvent<HTMLButtonElement>) => void; onToggleLeft?: () => void; onToggleRight?: () => void }) {
  const s = useWS();
  const toggleLeft = onToggleLeft ?? (() => s.set({ leftOpen: !s.leftOpen }));
  const toggleRight = onToggleRight ?? (() => s.set({ rightOpen: !s.rightOpen }));
  const presetKey = presetKeyOf(s.design.vehicle);
  const copyOf = presetKey === null ? null : PRESETS.find((p) => p.id === presetKey)?.label ?? null;
  const { ready, runLabel, blocker, runTitle } = useRunControl();
  const status = useRunStatus();
  const interfaceMode = useOnboardingStore((st) => st.interfaceMode);
  const toneColor = status.tone === 'ok' ? C.ok : status.tone === 'changed' ? C.changed : status.tone === 'running' ? C.accent : status.tone === 'bad' ? C.bad : C.dim;
  const iconBtn = 'ws-icon-btn grid h-8 w-8 shrink-0 place-items-center rounded-md transition-colors disabled:opacity-30';
  return (
    <header data-topbar className="thin-scroll flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden px-2 min-[900px]:gap-2 min-[900px]:px-2.5" style={{ borderBottom: `1px solid ${C.line}`, background: 'var(--c-chrome)' }}>
      {/* 1 · Brand + parts toggle */}
      <span className="flex shrink-0 items-center gap-1">
        <span className="flex items-center gap-2 pr-1.5 pl-1 text-[13.5px] font-semibold tracking-[-0.01em]" style={{ color: C.fg }}>
          <BrandMark /><span className="hidden lg:inline">Astraea</span>
        </span>
        <button data-panel-toggle="left" onClick={toggleLeft} aria-expanded={s.leftOpen} aria-label="Toggle parts panel" className={iconBtn} title="Parts panel  [">
          <PanelLeft size={16} strokeWidth={1.6} />
        </button>
      </span>
      <span aria-hidden="true" className="h-5 w-px shrink-0" style={{ background: C.line }} />

      {/* 2 · Mission / vehicle breadcrumb + primary Save */}
      <nav aria-label="Project" className="flex shrink-0 items-center gap-1.5 text-[12.5px] min-[720px]:min-w-0 min-[720px]:shrink lg:min-w-[220px]">
        <span className="hidden min-w-0 items-center gap-1 xl:flex" style={{ color: C.dim }}>
          <InlineText value={s.design.mission.name} ariaLabel="Mission name" onCommit={(name) => s.setMission({ name }, 'Rename mission')} className="w-auto max-w-[200px] truncate py-0.5 text-[12.5px]" style={{ color: C.dim, fieldSizing: 'content' } as React.CSSProperties} />
          <ChevronRight size={12} aria-hidden="true" className="shrink-0" />
        </span>
        <VehicleNameField />
        <SaveControl />
        {copyOf && interfaceMode !== 'essentials' && <span className="hidden shrink-0 text-[11px] 2xl:inline" style={{ color: C.dim }} title={`This design started as an editable copy of the ${copyOf} example. Your edits don't change the example.`}>copy of {copyOf}</span>}
      </nav>

      {/* 3 · Command palette */}
      <button onClick={onPalette} data-palette-trigger aria-label={`Command palette  ${shortcutLabel('search')}`} title={`Search, or type a value  ${shortcutLabel('search')}`}
        className="mx-auto flex h-8 w-auto min-w-[36px] shrink-0 items-center gap-2 rounded-md px-2.5 text-[12px] transition-colors hover:border-[var(--c-line-strong)] xl:w-[min(280px,22vw)]"
        style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.dim }}>
        <Search size={13} className="shrink-0" /><span className="hidden truncate xl:inline">Search or type <span className="font-geist-mono" style={{ color: C.muted }}>span 200</span></span><span className="ml-auto hidden xl:inline"><Kbd>{shortcutLabel('search')}</Kbd></span>
      </button>

      {/* 4 · Project menu + undo / redo */}
      <span className="flex shrink-0 items-center gap-1">
        <ProjectMenu />
        <span className="hidden items-center rounded-md sm:flex" style={{ border: `1px solid ${C.line}` }}>
          <button onClick={() => s.undo()} disabled={!s.canUndo} aria-label="Undo" title={s.canUndo ? `Undo  ${shortcutLabel('undo')}` : `Undo  ${shortcutLabel('undo')} (nothing to undo)`} className="ws-icon-btn grid h-[30px] w-[30px] place-items-center rounded-l-md disabled:opacity-30"><Undo2 size={14} strokeWidth={1.7} /></button>
          <span aria-hidden="true" className="h-4 w-px" style={{ background: C.line }} />
          <button onClick={() => s.redo()} disabled={!s.canRedo} aria-label="Redo" title={s.canRedo ? `Redo  ${shortcutLabel('redo')}` : `Redo  ${shortcutLabel('redo')} (nothing to redo)`} className="ws-icon-btn grid h-[30px] w-[30px] place-items-center rounded-r-md disabled:opacity-30"><Redo2 size={14} strokeWidth={1.7} /></button>
        </span>
      </span>

      {/* 5 · Run freshness status + primary Run */}
      <WhyStale trigger={
        <button data-run-status={status.tone} className="inline-flex h-6 max-w-[140px] shrink-0 items-center gap-1.5 rounded-full px-2 text-[11.5px] transition-colors hover:bg-[var(--c-hover)] min-[720px]:min-w-0 min-[720px]:max-w-[160px] min-[720px]:shrink min-[960px]:max-w-[240px] min-[960px]:px-2.5" title={status.long}
          style={{ color: status.tone === 'changed' ? C.changed : C.muted, border: `1px solid ${status.tone === 'changed' ? `color-mix(in srgb, ${C.changed} 40%, transparent)` : C.line}` }}>
          {status.tone === 'running' ? <Loader2 size={11} className="animate-spin" /> : <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: toneColor }} />}
          <span className="truncate">{status.text}</span>
        </button>
      } />
      <span className="relative inline-flex shrink-0 flex-col items-end">
        <button data-tour-target="run-sim" onClick={() => { s.set({ stage: 'flight' }); void s.run(); }} disabled={s.running || !ready || !s.native} aria-describedby={blocker && !s.running ? 'run-blocker' : undefined}
          className="ws-primary inline-flex h-8 shrink-0 items-center gap-2 rounded-md px-3.5 text-[12.5px] font-semibold whitespace-nowrap disabled:opacity-40" title={runTitle}>
          {s.running ? <Loader2 size={13} className="animate-spin" /> : <Play size={11} fill="currentColor" />}<span className="sr-only min-[900px]:not-sr-only">{runLabel}</span><span aria-hidden className="min-[900px]:hidden">Run</span>
          <span className="sr-only rounded px-1 font-geist-mono text-[10px] opacity-70 2xl:not-sr-only" style={{ border: '1px solid color-mix(in srgb, currentColor 30%, transparent)' }}>{shortcutLabel('run')}</span>
        </button>
        {/* Why Run is unavailable is said next to it, not only in a tooltip. */}
        {blocker && !s.running && <span id="run-blocker" role="status" className="ws-pop pointer-events-none absolute top-full right-0 z-30 mt-1.5 max-w-[300px] truncate rounded-md px-2 py-1 text-[10.5px]" style={{ background: C.raised, color: C.changed, border: `1px solid ${C.line}` }} title={blocker}>Can't run: {blocker}</span>}
      </span>

      {/* 6 · Help menu & Inspector toggle */}
      <HelpMenu />
      <button data-panel-toggle="right" onClick={toggleRight} aria-expanded={s.rightOpen} aria-label="Toggle inspector" className={iconBtn} title="Inspector  ]"><PanelRight size={16} strokeWidth={1.6} /></button>
    </header>
  );
}

/** Visible Help menu in the top bar: Guided example, Learning Center, Start screen, Shortcuts, and workspace detail disclosure. */
export function HelpMenu({ roomy = false }: { roomy?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const units = useSessionStore((st) => st.units);
  const setUnits = useSessionStore((st) => st.setUnits);
  const tourStatus = useOnboardingStore((st) => st.tourStatus);
  const tourStep = useOnboardingStore((st) => st.tourStep);
  const interfaceMode = useOnboardingStore((st) => st.interfaceMode);
  const canResumeLesson = tourStatus === 'in_progress' || (tourStatus === 'dismissed' && tourStep > 0);
  const menuBtn = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[12.5px] transition-colors hover:bg-[var(--c-hover)]';

  return (
    <>
    <button type="button" onClick={openFeedback} title="Tell us what was confusing, missing or good"
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] transition-colors hover:bg-[var(--c-hover)]${roomy ? '' : ' md:max-[1499px]:hidden'}`} style={{ border: `1px solid ${C.line}`, color: C.fg }}>
      <MessageSquare size={14} strokeWidth={1.7} color={C.muted} aria-hidden="true" />
      <span className={roomy ? 'sr-only min-[1600px]:not-sr-only' : 'sr-only min-[1500px]:not-sr-only'}>Feedback</span>
    </button>
    <FeedbackDialog />
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-help-trigger=""
          aria-label="Help menu"
          aria-expanded={open}
          title="Help, guided example & glossary"
          className="relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] transition-colors hover:bg-[var(--c-hover)]"
          style={{ border: `1px solid ${C.line}`, color: C.fg }}
        >
          <HelpCircle size={15} strokeWidth={1.7} color={C.muted} aria-hidden="true" />
          <span className="hidden min-[900px]:inline">Help</span>
          {tourStatus === 'in_progress' && (
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full"
              style={{ background: C.accent }}
            />
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Help menu"
          sideOffset={8}
          align="end"
          collisionPadding={8}
          className="ws-pop z-50 w-[316px] max-w-[calc(100vw-16px)] rounded-xl p-1.5 shadow-2xl"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-medium tracking-wide uppercase" style={{ color: C.dim }}>
            Help &amp; Guidance
          </div>
          <a className={menuBtn} href={isDesktop() ? GUIDE_URL : '/guide/'} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
            <PlayCircle size={14} color={C.accent} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">How to use Astraea</span>
              <span className="block text-[11px]" style={{ color: C.muted }}>90-second video and step-by-step guide</span>
            </span>
          </a>
          {canResumeLesson ? (
            <button
              type="button"
              className={menuBtn}
              onClick={() => { setOpen(false); resumeGuidedExample(); }}
            >
              <Compass size={14} color={C.accent} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Resume guided example</span>
                <span className="block text-[11px]" style={{ color: C.muted }}>
                  Step {Math.min(tourStep + 1, TOTAL_GUIDED_STEPS)} of {TOTAL_GUIDED_STEPS}
                </span>
              </span>
            </button>
          ) : (
            <button
              type="button"
              className={menuBtn}
              onClick={() => { setOpen(false); startGuidedExample({ restart: tourStatus === 'completed' }); }}
            >
              <Compass size={14} color={C.accent} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Guided example</span>
                <span className="block text-[11px]" style={{ color: C.muted }}>
                  {tourStatus === 'completed' ? 'Replay the interactive walkthrough' : 'Interactive 6-step practice walkthrough'}
                </span>
              </span>
            </button>
          )}
          <button
            type="button"
            className={menuBtn}
            onClick={() => { setOpen(false); openFeatureExplorer('modes'); }}
          >
            <Target size={14} color={C.accent} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">Explore advanced features</span>
              <span className="block text-[11px]" style={{ color: C.muted }}>5-chapter spotlight tour (Labs, Monte Carlo, logs)</span>
            </span>
          </button>
          <button
            type="button"
            className={menuBtn}
            onClick={() => { setOpen(false); openHelpCenter(); }}
          >
            <BookOpen size={14} color={C.muted} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">Learning center &amp; glossary</span>
              <span className="block text-[11px]" style={{ color: C.muted }}>Search terms, frames &amp; workflow guides</span>
            </span>
          </button>
          <button
            type="button"
            className={menuBtn}
            onClick={() => { setOpen(false); openStartChooser(); }}
          >
            <LayoutTemplate size={14} color={C.muted} className="shrink-0" aria-hidden="true" />
            <span>Start screen (examples &amp; import)</span>
          </button>
          <button
            type="button"
            className={menuBtn}
            onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('ws:shortcuts')); }}
          >
            <Keyboard size={14} color={C.muted} className="shrink-0" aria-hidden="true" />
            <span className="flex-1">Keyboard shortcuts</span>
            <Kbd>?</Kbd>
          </button>
          <div className="mt-1.5 pt-2 px-2.5 pb-1.5" style={{ borderTop: `1px solid ${C.line}` }}>
            <div className="mb-2 flex items-center justify-between gap-2 text-[11px]" style={{ color: C.muted }}>
              <span>Display units</span>
              <Segmented
                ariaLabel="Display units (Help menu)"
                size="sm"
                value={units}
                onChange={setUnits}
                options={[{ value: 'metric', label: 'mm · m' }, { value: 'imperial', label: 'in · ft' }]}
              />
            </div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: C.muted }}>
              <span>Workspace detail</span>
              <span className="font-medium" style={{ color: C.fg }}>{workspaceModes[interfaceMode].label}</span>
            </div>
            <WorkspaceDetail />
          </div>
          <Popover.Arrow style={{ fill: C.panel }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    </>
  );
}

/* ───────────── why is this stale (read-only dependency view) ───────────── */

const LEN_FIELDS = new Set([
  'length', 'baseDiameter', 'wallThickness', 'outerDiameter', 'innerDiameter',
  'foreDiameter', 'aftDiameter', 'rootChord', 'tipChord', 'span', 'sweepLength',
  'thickness', 'axialOffset', 'diameter', 'packedLengthM', 'packedDiameterM',
  'nozzleExitDiameter', 'tipRadius', 'leadingEdgeBevel', 'trailingEdgeBevel',
  'leadingEdgeRadius', 'railGuideDiameter', 'railGuideHeight', 'launchLugDiameter',
  'widthM', 'heightM', 'stripLengthM', 'stripWidthM',
]);

export function fmtVal(c: Change, v: unknown, units: 'metric' | 'imperial', motors: Record<string, { designation: string }>): string {
  if (c.field === 'transonicBoattailModel') {
    return v === 'classic_oracle' ? 'Classic parity' : 'Astraea 1.1 RANS';
  }
  if (c.field === 'maxIgnitionTiltDeg') {
    if (v === undefined || v === null) return 'off';
    if (typeof v === 'number') {
      const s = show(v, 'angle', units, 1);
      return `${s.text}${s.unit}`;
    }
  }
  if (v === undefined || v === null) return '—';
  if (c.field === 'motorId') return motors[String(v)]?.designation ?? String(v);
  if (c.field === 'forceTurbulentFlow' || c.field === 'nozzleBackPressureThrust') return v ? 'On' : 'Off';
  if (c.field === 'flightDragSource') return v === 'calibrated' ? 'Built-up' : v === 'legacy' ? 'Legacy' : 'Default';
  if (c.field === 'windTable') return Array.isArray(v) ? `${v.length} layers` : 'Surface wind';
  if (c.field === 'points' && Array.isArray(v)) return `${v.length} points`;
  if (typeof v !== 'number') return String(v);
  if (c.field === 'temperatureC') {
    if (units === 'imperial') return `${((v * 9) / 5 + 32).toFixed(0)} °F`;
    return `${Number.isInteger(v) ? v : v.toFixed(1)} °C`;
  }
  if (c.field === 'shapeParameter' || c.field === 'ogiveRadiusRatio' || c.field === 'cd') {
    return show(v, 'raw', units, 2).text;
  }
  if (c.field === 'finCount') {
    return show(v, 'raw', units, 0).text;
  }
  if (c.field === 'ignitionDelayS' || c.field === 'separationDelayS') {
    const s = show(v, 'time', units, 2);
    return `${s.text} ${s.unit}`;
  }
  if (['railElevationDeg', 'railAzimuthDeg', 'windAzimuthDeg', 'finCantAngleDeg'].includes(c.field)) {
    const s = show(v, 'angle', units);
    return `${s.text}${s.unit}`;
  }
  const k = c.field === 'windSpeedSurface' ? 'speed'
    : ['altitudeM', 'launchAltitudeASL', 'mainDeployAltitudeAGL', 'railLength'].includes(c.field) ? 'dist'
    : c.field === 'mass' || c.field === 'massOverride' ? 'mass'
    : c.field === 'shearPa' ? 'modulus'
    : LEN_FIELDS.has(c.field) ? 'len'
    : 'raw';
  const s = show(v, k, units, k === 'raw' ? 2 : undefined);
  return `${s.text}${s.unit ? ' ' + s.unit : ''}`;
}

export function stageForChange(c: Change): StageRef {
  if (c.partId) return 'airframe';
  if (['transonicBoattailModel', 'surfaceFinish', 'forceTurbulentFlow', 'nozzleExitDiameter', 'nozzleBackPressureThrust', 'flightDragSource', 'shearPa'].includes(c.field)) {
    return 'aero';
  }
  if (c.field === 'motorId' || c.field === 'motorCurve') return 'motor';
  if (['altitudeM', 'temperatureC', 'launchAltitudeASL', 'railLength', 'railElevationDeg', 'railAzimuthDeg', 'windSpeedSurface', 'windAzimuthDeg', 'finCantAngleDeg'].includes(c.field)) {
    return 'mission';
  }
  if (c.field === 'windTable') return 'flight';
  if (c.field === 'mainDeployAltitudeAGL') return 'recovery';
  if (c.field === 'dragCalibration') return 'verify';
  return 'airframe';
}

export function WhyStale({ trigger }: { trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  const changes = useChanges();
  const units = useWS((s) => s.units);
  const motors = useWS((s) => s.motors);
  const selectedId = useWS((s) => s.selectedId);
  const firstPartId = useWS((s) => s.design.vehicle.components[0]?.id ?? null);
  const set = useWS((s) => s.set);
  const committed = useWS((s) => s.committed);
  const stages: StageRef[] = ['flight', 'recovery', 'verify', 'build'];
  const navigateToChange = (c: Change) => {
    const targetStage = stageForChange(c);
    if (c.partId) {
      set({ selectedId: c.partId, stage: 'airframe' });
    } else if (resolveStage(targetStage) === 'design' && !selectedId && firstPartId) {
      set({ stage: targetStage, selectedId: firstPartId });
    } else {
      set({ stage: targetStage });
    }
    setOpen(false);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content sideOffset={8} align="start" collisionPadding={8} className="ws-pop z-50 w-[500px] max-w-[calc(100vw-16px)] rounded-lg" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
          <div className="px-4 pt-3 pb-2">
            <div className="text-[13px] font-medium">What changed since the last run</div>
            <div className="text-[11.5px]" style={{ color: C.muted }}>{committed ? (committed.candidate ? 'Experimental candidate result committed. Read-only: this explains staleness, it does not change anything.' : `${committed.run ? runName(committed.run) : 'Last run'}, ${committed.run ? new Date(committed.run.at).toLocaleTimeString() : 'time unknown'}. Read-only: this explains what is out of date; it does not change anything.`) : 'No committed run yet.'}</div>
          </div>
          <div className="max-h-[200px] overflow-auto px-2 thin-scroll">
            {changes.length === 0 && <div className="px-2 py-3 text-[12px]" style={{ color: C.muted }}>Nothing. All results match the design.</div>}
            {changes.map((c) => (
              <button key={c.id} type="button" onClick={() => navigateToChange(c)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded px-2 py-1.5 text-left text-[12px] hover:bg-[var(--c-hover)]">
                <span className="flex min-w-0 items-center gap-2"><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: C.changed }} /><span className="truncate">{c.label}</span><span className="shrink-0 text-[10.5px]" style={{ color: C.dim }}>{c.input}</span></span>
                <span className="shrink-0 text-right font-geist-mono text-[11.5px]" style={{ color: C.muted }}>{fmtVal(c, c.from, units, motors)} → <span style={{ color: C.changed }}>{fmtVal(c, c.to, units, motors)}</span></span>
              </button>
            ))}
          </div>
          <div className="mt-1 px-4 py-3" style={{ borderTop: `1px solid ${C.line}` }}>
            <div className="mb-2 text-[10.5px] tracking-wide uppercase" style={{ color: C.dim }}>Depends on</div>
            {stages.map((st) => {
              const deps = DEPENDS[st]!;
              const hit = new Set(changes.filter((c) => deps.includes(c.input)).map((c) => c.input));
              return (
                <div key={st} className="grid grid-cols-[86px_1fr] items-start gap-2 py-1 text-[12px]">
                  <span className="flex items-center gap-1.5" style={{ color: hit.size ? C.changed : C.muted }}><span className="h-1.5 w-1.5 rounded-full" style={{ background: hit.size ? C.changed : C.ok }} />{st === 'recovery' ? 'Recovery' : STAGES.find((x) => x.id === st)?.label ?? st}</span>
                  <span className="flex flex-wrap gap-1">
                    {deps.map((d) => <span key={d} className="rounded px-1.5 text-[10.5px]" style={{ color: hit.has(d) ? C.changed : C.dim, border: `1px solid ${hit.has(d) ? `color-mix(in srgb, ${C.changed} 45%, transparent)` : C.line}` }}>{d}</span>)}
                    <span className="w-full text-[11px]" style={{ color: C.dim }}>{RESULTS_OF[st]}</span>
                  </span>
                </div>
              );
            })}
            <div className="mt-1 text-[11px]" style={{ color: C.dim }}>Design and Aero results update live and are never stale.</div>
          </div>
          <Popover.Arrow style={{ fill: C.panel }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ───────────── workspace rail ───────────── */

export function StageRail({ inert }: { inert?: boolean }) {
  const { failing } = useVerificationVerdict();
  const stage = useWS((s) => s.stage);
  const set = useWS((s) => s.set);

  return (
    <nav inert={inert} aria-label="Workspaces" data-stage-rail className="thin-scroll flex min-h-0 w-[60px] shrink-0 flex-col items-stretch gap-0.5 overflow-x-hidden overflow-y-auto py-2" style={{ borderRight: `1px solid ${C.line}`, background: 'var(--c-chrome)' }}>
      {STAGES.map((st) => <RailItem failing={st.id === 'verify' && failing} key={st.id} id={st.id} label={st.label} blurb={st.blurb} k={st.key} active={stage === st.id} onClick={() => set({ stage: st.id })} />)}
    </nav>
  );
}
function RailItem({ failing, id, label, blurb, k, active, onClick }: { failing: boolean; id: StageId; label: string; blurb: string; k: string; active: boolean; onClick: () => void }) {
  const { state } = useFreshness(id);
  const I = STAGE_ICON[id];
  const dot = state === 'stale' ? C.changed : state === 'failed' || failing ? C.bad : state === 'running' ? C.accent : null;
  // The dot's meaning in words, so colour is never the only signal.
  const dotId = useId();
  const dotText = state === 'stale' ? 'out of date' : state === 'failed' ? 'run failed' : failing ? 'a check failed' : state === 'running' ? 'running' : null;
  return (
    <button onClick={onClick} data-stage={id} aria-keyshortcuts={k} aria-current={active ? 'page' : undefined} aria-describedby={dotText ? dotId : undefined} title={`${label} · ${blurb}  ${k}${dotText ? ` · ${dotText}` : ''}`}
      className="group relative mx-1.5 flex shrink-0 flex-col items-center gap-[5px] rounded-lg pt-2.5 pb-2 text-[10.5px] transition-colors hover:text-[var(--c-fg)]"
      style={{ background: active ? `color-mix(in srgb, ${C.accent} 11%, transparent)` : undefined, color: active ? C.fg : C.dim, fontWeight: active ? 500 : 400 }}>
      {active && <span className="absolute top-2.5 bottom-2.5 -left-1.5 w-[2.5px] rounded-full" style={{ background: C.accent }} />}
      <I size={18} strokeWidth={active ? 1.8 : 1.5} color={active ? C.accent : undefined} />
      {label}
      {dot && <span className="absolute top-2 right-2.5 h-1.5 w-1.5 rounded-full" style={{ background: dot, boxShadow: `0 0 0 2px var(--c-chrome)` }} />}
      {dotText && <span id={dotId} hidden>{dotText}</span>}
    </button>
  );
}

/* ───────────── parts tree ───────────── */

export { PartsTree } from './PartsTree';

/* ───────────── status bar ───────────── */

export function StatusBar() {
  const s = useWS();
  const liftoff = useLiftoffStability();
  const cLiftoff = useCommittedLiftoffStability();
  const changes = useChanges();

  const interfaceMode = useOnboardingStore((st) => st.interfaceMode);
  const storagePersistent = useOnboardingStore((st) => st.storagePersistent);
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = candidateSelected ? undefined : s.committed?.run;
  const candidate = s.committed?.candidate;
  return (
    <footer data-statusbar className="flex h-7 shrink-0 items-center gap-2 overflow-hidden px-2 text-[11px] whitespace-nowrap sm:gap-3 sm:px-3 xl:gap-5" style={{ borderTop: `1px solid ${C.line}`, background: 'var(--c-chrome)', color: C.dim }}>
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden sm:gap-3 xl:gap-4">
        {/* Essentials already shows run status beside Run simulation in the top bar. */}
        {(interfaceMode !== 'essentials' || candidate || s.running) && (
          <span className={`${s.running || candidate ? 'flex' : 'hidden lg:flex'} min-w-[120px] shrink items-center gap-1.5`} style={{ color: changes.length ? C.changed : C.muted }}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: s.running ? C.accent : changes.length ? C.changed : C.ok }} />
            <span className="truncate">{s.running ? 'Running 6-DOF…' : candidate ? 'Candidate result · experimental' : changes.length ? (run ? `Differs from ${runName(run)}` : 'Current design · not run') : run ? `${runName(run)} · current` : 'Current design · not run'}</span>
          </span>
        )}
        {!storagePersistent && (
          <button
            type="button"
            onClick={() => openHelpCenter({ topicId: 'saving-and-storage' })}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] hover:bg-[var(--c-hover)]"
            style={{ color: C.changed, border: `1px solid color-mix(in srgb, ${C.changed} 40%, transparent)` }}
            title="Browser storage is temporary in this session — download a file copy to keep your work"
          >
            <AlertTriangle size={10} aria-hidden="true" />
            <span>Temporary session</span>
          </button>
        )}
        {s.runError && <span className="hidden max-w-[30vw] truncate sm:inline" style={{ color: C.bad }} title={s.runError}>Run failed: {s.runError}</span>}
        {liftoff ? (
          <button onClick={() => s.set({ stage: 'design' })} className="flex shrink-0 items-center gap-1.5 hover:text-[var(--c-fg)]" title={`Stability at liftoff with ${liftoff.motorDesignation ?? 'no motor'} loaded (target ${MARGIN_MIN}–${MARGIN_MAX} cal). Empty airframe (no motor): ${Number.isFinite(liftoff.geometry.value) ? liftoff.geometry.value.toFixed(2) + ' cal' : 'unknown'}.`}>
            <span className="sr-only sm:not-sr-only">Stability</span> <ResultValue r={liftoff.margin} size="sm" label="Stability at liftoff (live)" />
            <span className="hidden sm:inline-flex">{cLiftoff && Number.isFinite(cLiftoff.margin.value) && <DeltaChip now={liftoff.margin.value} was={cLiftoff.margin.value} kind="cal" prefix="Δ " />}</span>
            {Number.isFinite(liftoff.margin.value) && (liftoff.margin.value < MARGIN_MIN || liftoff.margin.value > MARGIN_MAX) && <span className="hidden sm:inline" style={{ color: liftoff.margin.value < MARGIN_MIN ? C.bad : C.warn }}>{liftoff.margin.value < MARGIN_MIN ? 'too low' : 'high'}</span>}
          </button>
        ) : (
          <span className="hidden sm:inline" style={{ color: C.muted }} title="The native stability command has not answered for this design">Stability unavailable</span>
        )}
        {run && <>
          <span className="hidden items-center gap-1.5 lg:flex" style={{ opacity: changes.length ? 0.55 : 1 }} title={changes.length ? `From ${runName(run)} before your recent edits` : `From ${runName(run)}`}>
            {changes.length ? `${runName(run)} apogee` : 'Apogee'} <ResultValue r={run.summary.apogee} size="sm" label="Apogee (committed run)" />
          </span>
          {interfaceMode !== 'essentials' && (
            <>
              <span className="hidden items-center gap-1.5 2xl:flex" style={{ opacity: changes.length ? 0.55 : 1 }}>Max <ResultValue r={run.summary.maxMach} size="sm" label="Max Mach" /></span>
              <span className="hidden items-center gap-1.5 2xl:flex" style={{ opacity: changes.length ? 0.55 : 1 }}>Rail exit <ResultValue r={run.summary.railExitSpeed} size="sm" label="Rail exit speed" /></span>
            </>
          )}
          <button onClick={() => s.set({ stage: 'verify' })} className="hidden items-center gap-1.5 hover:text-[var(--c-fg)] min-[1140px]:flex">Checks <VerificationCountsSummary /></button>
          {/* Never show a green "Valid run" badge next to outdated results; earlier validity stays inside Flight. */}
          {changes.length === 0 && <span className="hidden shrink-0 xl:inline-flex"><ValidityBadge v={run.summary.validity} enveloped={run.summary.enveloped} /></span>}
        </>}
      </div>
      <span className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-3">
        <button type="button" onClick={() => setFrontend('flightline')} title="Open this project in the new version. Switch back any time from Display."
          className="hidden h-6 items-center rounded px-1.5 hover:bg-[var(--c-hover)] md:inline-flex" style={{ border: `1px solid ${C.line}`, color: C.fg }}>
          Try Flightline
        </button>
        {/* Laptop widths have no room for this label in the header, so it sits here, readable, instead of as a bare icon there. */}
        <button type="button" onClick={openFeedback} title="Tell us what was confusing, missing or good"
          className="hidden h-6 items-center gap-1 rounded px-1.5 hover:bg-[var(--c-hover)] md:max-[1499px]:inline-flex" style={{ border: `1px solid ${C.line}`, color: C.fg }}>
          <MessageSquare size={12} strokeWidth={1.7} color={C.muted} aria-hidden="true" />Feedback
        </button>
        <Popover.Root>
          <Popover.Trigger asChild>
            <button type="button" data-tour-target="workspace-mode" aria-label={`Workspace detail · ${workspaceModes[interfaceMode].label}`}
              className="hidden h-6 items-center gap-1 rounded px-1.5 hover:bg-[var(--c-hover)] md:inline-flex"
              style={{ border: `1px solid ${C.line}`, color: C.muted }}>
              {workspaceModes[interfaceMode].label}
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="top" align="end" sideOffset={8} collisionPadding={8}
              aria-label="Workspace detail" className="ws-pop z-50 w-[320px] max-w-[calc(100vw-16px)] rounded-lg p-3 shadow-xl"
              style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
              <WorkspaceDetail />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <button
          type="button"
          data-theme-toggle=""
          aria-pressed={s.theme === 'light'}
          aria-label={s.theme === 'light' ? 'Switch to dark theme' : 'Switch to light launch-field theme'}
          title={s.theme === 'light' ? 'Light / Launch-Field theme active — switch to dark theme' : 'Dark theme active — switch to Light / Launch-Field theme'}
          onClick={() => s.setTheme(s.theme === 'light' ? 'dark' : 'light')}
          className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] hover:bg-[var(--c-hover)]"
          style={{ border: `1px solid ${C.line}`, color: C.muted }}
        >
          {s.theme === 'light' ? <Moon size={11} aria-hidden="true" /> : <Sun size={11} aria-hidden="true" />}
          <span className="hidden sm:inline">{s.theme === 'light' ? 'Dark' : 'Light'}</span>
        </button>
        <Segmented ariaLabel="Display units" size="sm" value={s.units} onChange={(v) => s.set({ units: v })} options={[{ value: 'metric', label: 'mm · m' }, { value: 'imperial', label: 'in · ft' }]} />
        {interfaceMode !== 'essentials' && (
          <span className="hidden min-[1640px]:inline" style={{ color: C.dim }}>{s.native ? 'Astraea engine · 6-DOF' : 'Engine unavailable in this browser'}{run && ` · ${run.durationMs.toFixed(0)} ms`}</span>
        )}
        <button onClick={(event) => window.dispatchEvent(new CustomEvent('ws:shortcuts', { detail: event.currentTarget }))} aria-label="Keyboard shortcuts" className="hidden hover:text-[var(--c-fg)] md:inline-flex"><Keyboard size={12} /></button>
      </span>
    </footer>
  );
}

/* ───────────── shortcuts ───────────── */

export function Shortcuts({ open, setOpen, onCloseAutoFocus }: { open: boolean; setOpen: (o: boolean) => void; onCloseAutoFocus?: (event: Event) => void }) {
  const rows: [string, string][] = [
    [shortcutLabel('save'), 'Save project'],
    [shortcutLabel('search'), 'Command palette and typed commands'],
    [shortcutLabel('run'), 'Run simulation and commit'],
    [`${shortcutLabel('undo')} / ${shortcutLabel('redo')}`, 'Undo / redo'],
    ['1 – 5', 'Go to workspace (Design, Aero, Flight, Verify, Build)'],
    ['[  ]', 'Toggle parts panel / inspector'],
    ['← →', 'Step the flight scrubber (⇧ = 1 s)'],
    ['Esc', 'Close drawer, or clear selection'],
    ['?', 'This list'],
  ];
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content onCloseAutoFocus={onCloseAutoFocus} className="ws-pop fixed top-1/2 left-1/2 z-50 w-[440px] max-w-[calc(100vw-16px)] -translate-x-1/2 -translate-y-1/2 rounded-xl p-5" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
          <div className="mb-2 flex items-center"><Dialog.Title className="text-[14px] font-medium">Keyboard</Dialog.Title><Dialog.Close className="ml-auto rounded p-1 hover:bg-[var(--c-hover)]" aria-label="Close"><X size={14} /></Dialog.Close></div>
          <Dialog.Description className="sr-only">Keyboard shortcuts</Dialog.Description>
          {rows.map(([k, d]) => <div key={k} className="flex items-center justify-between gap-3 py-1.5 text-[12.5px]" style={{ borderBottom: `1px solid ${C.line}` }}><span style={{ color: C.muted }}>{d}</span><span className="shrink-0"><Kbd>{k}</Kbd></span></div>)}
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => { setOpen(false); openHelpCenter(); }}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
            >
              <BookOpen size={12} color={C.accent} aria-hidden="true" />
              Open Help &amp; Learning Center
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/* ───────────── command palette with typed commands ───────────── */

interface TypedSpec {
  words: string[];
  field: string;
  types: RocketComponent['type'][];
  label: string;
  kind?: 'len' | 'int' | 'raw';
  clamp?: [number, number];
  extraPatch?: Partial<RocketComponent>;
}

const TYPED: TypedSpec[] = [
  { words: ['span', 'height'], field: 'span', types: ['trapezoidfinset', 'ellipticalfinset'], label: 'Span' },
  { words: ['root', 'chord'], field: 'rootChord', types: ['trapezoidfinset', 'ellipticalfinset'], label: 'Root chord' },
  { words: ['tip'], field: 'tipChord', types: ['trapezoidfinset'], label: 'Tip chord' },
  { words: ['tip', 'tipradius'], field: 'tipRadius', types: ['nosecone'], label: 'Nose tip radius', clamp: [0, 0.5] },
  { words: ['power'], field: 'shapeParameter', types: ['nosecone'], label: 'Power exponent n', kind: 'raw', clamp: [0, 1], extraPatch: { shape: 'powerlaw' } as Partial<RocketComponent> },
  { words: ['ogive'], field: 'ogiveRadiusRatio', types: ['nosecone'], label: 'Ogive radius ratio k', kind: 'raw', clamp: [1, 10], extraPatch: { shape: 'secantogive' } as Partial<RocketComponent> },
  { words: ['sweep'], field: 'sweepLength', types: ['trapezoidfinset'], label: 'Sweep' },
  { words: ['thick', 'thickness'], field: 'thickness', types: ['trapezoidfinset', 'ellipticalfinset', 'freeformfinset'], label: 'Thickness' },
  { words: ['count', 'fins'], field: 'finCount', types: ['trapezoidfinset', 'ellipticalfinset', 'freeformfinset'], label: 'Fin count', kind: 'int' },
  { words: ['length', 'len'], field: 'length', types: ['nosecone', 'bodytube', 'transition', 'masscomponent'], label: 'Length' },
  { words: ['chute', 'diameter'], field: 'diameter', types: ['parachute'], label: 'Diameter' }
];

export function parseTyped(q: string, ctx: { selected: RocketComponent | undefined; components: RocketComponent[]; units: 'metric' | 'imperial' }) {
  const m = q.trim().toLowerCase().match(/^([a-z]+)\s+(-?[\d.]+)$/);
  if (!m) return null;
  const specs = TYPED.filter((t) => t.words.includes(m[1]));
  if (specs.length === 0) return null;
  // Prefer a spec matching the currently selected component (e.g. `tip 3` on a nosecone sets tipRadius, on fins sets tipChord).
  let spec = ctx.selected ? specs.find((t) => t.types.includes(ctx.selected!.type)) : undefined;
  let target = spec ? ctx.selected : undefined;
  if (!spec || !target) {
    for (const candidate of specs) {
      const hit = ctx.components.find((c) => candidate.types.includes(c.type));
      if (hit) { spec = candidate; target = hit; break; }
    }
  }
  if (!spec || !target) return null;
  const n = parseFloat(m[2]);
  if (!Number.isFinite(n)) return null;
  const kind = spec.kind ?? 'len';
  let si = kind === 'int' ? Math.round(n) : kind === 'raw' ? n : ctx.units === 'metric' ? n / 1000 : n / 39.3701;
  if (spec.clamp) si = Math.max(spec.clamp[0], Math.min(spec.clamp[1], si));
  const unit = kind === 'int' || kind === 'raw' ? '' : ctx.units === 'metric' ? ' mm' : ' in';
  const shownNum = kind === 'raw' ? Number(si.toFixed(3)) : kind === 'int' ? si : n;
  return { target, field: spec.field, si, extraPatch: spec.extraPatch, text: `${target.name} · ${spec.label} → ${shownNum}${unit}` };
}

/** A place a front end can open by name from search. */
export interface PalettePlace { id: string; label: string; about: string; keywords?: string }

export function Palette({ open, setOpen, openShortcuts, onCloseAutoFocus, places, onPlace }: { places?: readonly PalettePlace[]; onPlace?: (id: string) => void; open: boolean; setOpen: (o: boolean) => void; openShortcuts: () => void; onCloseAutoFocus?: (event: Event) => void }) {
  const s = useWS();
  const [q, setQ] = useState('');
  const selected = s.design.vehicle.components.find((c) => c.id === s.selectedId);
  const typed = parseTyped(q, { selected, components: s.design.vehicle.components, units: s.units });
  const motorHit = Object.values(s.motors).filter((m) => q.length >= 2 && m.designation.toLowerCase().includes(q.trim().toLowerCase()));
  const close = () => { setOpen(false); setQ(''); };
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const candidateReadiness = candidateSelected ? currentCandidateReadiness() : null;
  const readiness = runPreflight();
  const ready = candidateSelected
    ? candidateReadiness !== null && candidateReadiness.issues.length === 0
    : readiness.runnable;
  const labsMode = useSessionStore((st) => st.labsMode);
  const interfaceMode = useOnboardingStore((st) => st.interfaceMode);
  const tourStatus = useOnboardingStore((st) => st.tourStatus);
  const canResumeLesson = tourStatus === 'in_progress';
  const canRun = !s.running && ready && s.native;
  const isStaged = (s.design.vehicle.staging?.stages.length ?? 0) >= 2;
  const currentTransonic = s.design.vehicle.transonicBoattailModel ?? 'rans_matrix_a';
  const nextTransonic = currentTransonic === 'classic_oracle' ? 'rans_matrix_a' : 'classic_oracle';
  const saveToLibrary = async () => {
    const { status } = await saveProjectToLibrary(useProjectStore.getState().project.vehicle.name, { expect: null });
    useSessionStore.getState().notify(status.message, status.kind === 'error' ? 'error' : 'info');
  };
  const item = 'flex cursor-pointer items-center gap-2.5 rounded px-2.5 py-1.5 text-[12.5px] data-[selected=true]:bg-[var(--c-hover)] data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-40';
  const group = '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[10.5px] [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-con-dim';
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(''); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content onCloseAutoFocus={onCloseAutoFocus} className="ws-pop fixed top-[14vh] left-1/2 z-50 w-[580px] max-w-[calc(100vw-32px)] -translate-x-1/2 overflow-hidden rounded-xl" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Dialog.Description className="sr-only">Search commands, stages, parts and motors, or type a command such as span 200.</Dialog.Description>
          <Command label="Search commands" shouldFilter={!typed} loop>
            <div className="flex items-center gap-2 px-3" style={{ borderBottom: `1px solid ${C.line}` }}>
              <Search size={14} color={C.dim} />
              <Command.Input value={q} onValueChange={setQ} autoFocus placeholder="Search, or type: span 200 · power 0.7 · K550W" className="h-11 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-con-dim" />
            </div>
            <Command.List className="max-h-[380px] overflow-auto p-1.5 thin-scroll">
              <Command.Empty className="px-3 py-6 text-center text-[12.5px]" style={{ color: C.muted }}>No match. Try “span 200”, “power 0.7”, a stage name, or a motor.</Command.Empty>
              {typed && (
                <Command.Group heading="Set value" className={group}>
                  <Command.Item value={`typed ${q}`} className={item} onSelect={() => { s.setComponent(typed.target.id, { ...(typed.extraPatch ?? {}), [typed.field]: typed.si } as Partial<RocketComponent>, typed.text); s.set({ selectedId: typed.target.id }); close(); }}>
                    <CircleDot size={13} color={C.accent} />{typed.text}<span className="ml-auto"><Kbd>↵</Kbd></span>
                  </Command.Item>
                </Command.Group>
              )}
              {motorHit.length > 0 && (
                <Command.Group heading="Motor" className={group}>
                  {motorHit.slice(0, 6).map((m) => (
                    <Command.Item key={m.id} value={`motor ${m.designation} ${m.manufacturer}`} className={item} onSelect={() => { s.setMotor(m.id); close(); }}>
                      <Flame size={13} color={C.dim} />Use {m.manufacturer} {m.designation}<span className="ml-auto font-geist-mono text-[11px]" style={{ color: C.dim }}>{m.totalImpulse.toFixed(0)} N·s</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {!typed && q.trim() !== '' && places && places.length > 0 && (
                <Command.Group heading="Open" className={group}>
                  {places.map((p) => <Command.Item key={p.id} value={`${p.id} ${p.label} ${p.about}${p.keywords ? ` ${p.keywords}` : ''}`} className={item} onSelect={() => { onPlace?.(p.id); close(); }}><ArrowRight size={13} color={C.dim} />{p.label}</Command.Item>)}
                </Command.Group>
              )}
              {!typed && <>
                <Command.Group heading="Commands" className={group}>
                  <Command.Item disabled={!canRun} className={item} onSelect={() => { if (!canRun) return; s.set({ stage: 'flight' }); void s.run(); close(); }}><Play size={13} color={C.dim} />Run simulation<span className="ml-auto"><Kbd>{shortcutLabel('run')}</Kbd></span></Command.Item>
                  <Command.Item className={item} onSelect={() => { s.set({ stage: 'flight' }); s.runMonteCarlo(100); close(); }}><Activity size={13} color={C.dim} />Run Monte Carlo · 100 flights</Command.Item>
                  <Command.Item className={item} onSelect={() => { requestDockTab('flight', 'trade'); s.set({ stage: 'flight' }); close(); }}><SlidersHorizontal size={13} color={C.dim} />Open Trade study</Command.Item>
                  <Command.Item disabled={!s.canUndo} className={item} onSelect={() => { if (!s.canUndo) return; s.undo(); close(); }}><Undo2 size={13} color={C.dim} />Undo<span className="ml-auto"><Kbd>{shortcutLabel('undo')}</Kbd></span></Command.Item>
                  <Command.Item disabled={!s.canRedo} className={item} onSelect={() => { if (!s.canRedo) return; s.redo(); close(); }}><Redo2 size={13} color={C.dim} />Redo<span className="ml-auto"><Kbd>{shortcutLabel('redo')}</Kbd></span></Command.Item>
                  {!isStaged ? (
                    <Command.Item className={item} onSelect={() => { s.addBoosterStage(); s.set({ stage: 'design' }); close(); }}><Layers size={13} color={C.dim} />Add booster stage (2-stage)</Command.Item>
                  ) : (
                    <Command.Item className={item} onSelect={() => { s.removeBoosterStage(); s.set({ stage: 'design' }); close(); }}><Layers size={13} color={C.dim} />Remove booster stage</Command.Item>
                  )}
                  <Command.Item className={item} onSelect={() => { s.addCanards(); s.set({ stage: 'design' }); close(); }}><Compass size={13} color={C.dim} />Add forward canards</Command.Item>
                  <Command.Item className={item} onSelect={() => {
                    s.setVehicle({ transonicBoattailModel: nextTransonic }, nextTransonic === 'classic_oracle' ? 'Use Classic Rogers/RASAero parity' : 'Use Astraea 1.1 RANS-calibrated');
                    close();
                  }}>
                    <Wind size={13} color={C.dim} />Switch transonic/boattail model (RANS ↔ Classic)
                    <span className="ml-auto font-geist-mono text-[10.5px]" style={{ color: C.dim }}>{currentTransonic === 'classic_oracle' ? 'Classic → RANS' : 'RANS → Classic'}</span>
                  </Command.Item>
                  <Command.Item className={item} onSelect={() => { void saveToLibrary(); close(); }}><Bookmark size={13} color={C.dim} />Save to browser library</Command.Item>
                  <Command.Item className={item} onSelect={() => { s.setUnits(s.units === 'metric' ? 'imperial' : 'metric'); close(); }}><Rows3 size={13} color={C.dim} />Switch units to {s.units === 'metric' ? 'in · ft' : 'mm · m'}</Command.Item>
                  <Command.Item className={item} onSelect={() => { s.setTheme(s.theme === 'light' ? 'dark' : 'light'); close(); }}>{s.theme === 'light' ? <Moon size={13} color={C.dim} /> : <Sun size={13} color={C.dim} />}Switch to {s.theme === 'light' ? 'dark theme' : 'light launch-field theme'}</Command.Item>
                  <Command.Item className={item} onSelect={() => { close(); openStartChooser(); }}><LayoutTemplate size={13} color={C.dim} />New rocket, example or import…</Command.Item>
                  <Command.Item className={item} onSelect={() => { s.set({ stage: 'mission' }); close(); }}><CloudSun size={13} color={C.dim} />Open Mission &amp; Weather</Command.Item>
                  <Command.Item className={item} onSelect={() => { s.set({ stage: 'motor' }); close(); }}><Flame size={13} color={C.dim} />Open Motor</Command.Item>
                  <Command.Item className={item} onSelect={() => { close(); openHelpCenter(); }}><BookOpen size={13} color={C.accent} />Help &amp; Learning Center (glossary)</Command.Item>
                  <Command.Item className={item} onSelect={() => { close(); if (canResumeLesson) resumeGuidedExample(); else startGuidedExample(); }}><Target size={13} color={C.accent} />{canResumeLesson ? 'Resume the guided tour / example' : 'Start the guided tour / example'}</Command.Item>
                  <Command.Item value="explore advanced features spotlight tour feature explorer" className={item} onSelect={() => { close(); openFeatureExplorer('modes'); }}><Compass size={13} color={C.accent} />Explore advanced features (5-chapter spotlight)</Command.Item>
                  <Command.Item value="flight log overlay altimeter gpx csv validation compare measured" className={item} onSelect={() => {
                    requestDockTab('verify', 'validation');
                    s.set({ stage: 'verify' });
                    close();
                    window.setTimeout(() => {
                      const toggle = document.querySelector<HTMLButtonElement>('[data-validation-toggle]');
                      if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
                      toggle?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }, 120);
                  }}><FlaskConical size={13} color={C.dim} />Flight log overlay &amp; Validation (altimeter / GPS)</Command.Item>
                  <Command.Item value="drag calibration coast fit cd calibration altimetry" className={item} onSelect={() => {
                    requestDockTab('verify', 'validation');
                    s.set({ stage: 'verify' });
                    close();
                    window.setTimeout(() => {
                      const toggle = document.querySelector<HTMLButtonElement>('[data-validation-toggle]');
                      if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
                      toggle?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }, 120);
                  }}><SlidersHorizontal size={13} color={C.dim} />Drag calibration (1-flight coast fit)</Command.Item>
                  <Command.Item value="monte carlo dispersion landing cloud waiver sigma ellipse" className={item} onSelect={() => { requestDockTab('flight', 'mc'); s.set({ stage: 'flight' }); close(); }}><Activity size={13} color={C.dim} />Open Monte Carlo dispersion &amp; waiver</Command.Item>
                  <Command.Item value="open 3d flight playback pose animation trajectory replay" className={item} onSelect={() => {
                    requestDockTab('flight', '3d-playback');
                    s.set({ stage: 'flight' });
                    close();
                    window.setTimeout(() => {
                      const toggle = document.querySelector<HTMLButtonElement>('[data-toggle-pose]');
                      if (toggle && toggle.getAttribute('aria-pressed') === 'true') toggle.click();
                    }, 120);
                  }}><Play size={13} color={C.dim} />Open 3D flight playback</Command.Item>
                  <Command.Item value="revisions checkpoints variants history compare diff branch" className={item} onSelect={() => { requestDockTab('design', 'history'); s.set({ stage: 'design' }); close(); }}><Bookmark size={13} color={C.dim} />Open Revisions, checkpoints &amp; variants</Command.Item>
                  <Command.Item value="bates grain propellant recipe cea chemistry srad nozzle labs" className={item} onSelect={() => { useSessionStore.getState().setLabsMode(true); requestDockTab('design', 'motor'); s.set({ stage: 'design' }); close(); }}><FlaskConical size={13} color={C.dim} />Open Labs SRAD tools (BATES &amp; Propellant CEA)</Command.Item>
                  <Command.Item value="fin flutter naca tn-4197 airbrakes stability breakdown aero" className={item} onSelect={() => { requestDockTab('aero', 'flutter'); s.set({ stage: 'aero' }); close(); }}><Wind size={13} color={C.dim} />Open Fin flutter &amp; Aero tools</Command.Item>
                  <Command.Item value="export openrocket ork rocksim rkt step stl cad pdr frr evidence status" className={item} onSelect={() => { s.set({ stage: 'build' }); close(); }}><LayoutTemplate size={13} color={C.dim} />Open Build exports (.ork, STEP, STL, PDR &amp; Evidence)</Command.Item>
                  {modeIds.filter(mode => mode !== interfaceMode).map(mode => (
                    <Command.Item key={mode} className={item} onSelect={() => { useOnboardingStore.getState().setInterfaceMode(mode); close(); }}>
                      <SlidersHorizontal size={13} color={C.dim} />Switch workspace detail ({workspaceModes[interfaceMode].label} → {workspaceModes[mode].label})
                    </Command.Item>
                  ))}
                  <Command.Item className={item} onSelect={() => { close(); openShortcuts(); }}><Keyboard size={13} color={C.dim} />Keyboard shortcuts<span className="ml-auto"><Kbd>?</Kbd></span></Command.Item>
                  {interfaceMode !== 'essentials' && (
                    <>
                      <Command.Item className={item} onSelect={() => { useSessionStore.getState().setLabsMode(!labsMode); close(); }}><FlaskConical size={13} color={C.dim} />{labsMode ? 'Turn off Labs (hide experimental SRAD tools)' : 'Turn on Labs (experimental SRAD motor tools)'}<span className="ml-auto text-[10.5px]" style={{ color: labsMode ? C.accent : C.dim }}>{labsMode ? 'On' : 'Off'}</span></Command.Item>
                      <Command.Item className={item} onSelect={() => { const st = useSessionStore.getState(); st.setResearchMode(!st.researchMode); close(); }}><Rows3 size={13} color={C.dim} />{useSessionStore.getState().researchMode ? 'Hide research model options' : 'Show research model options (developers)'}</Command.Item>
                    </>
                  )}
                </Command.Group>
                {interfaceMode === 'essentials' && (
                  <Command.Group heading="Advanced" className={group}>
                    <Command.Item className={item} onSelect={() => { useSessionStore.getState().setLabsMode(!labsMode); close(); }}><FlaskConical size={13} color={C.dim} />{labsMode ? 'Turn off Labs (hide experimental SRAD tools)' : 'Turn on Labs (experimental SRAD motor tools)'}<span className="ml-auto text-[10.5px]" style={{ color: labsMode ? C.accent : C.dim }}>{labsMode ? 'On' : 'Off'}</span></Command.Item>
                    <Command.Item className={item} onSelect={() => { const st = useSessionStore.getState(); st.setResearchMode(!st.researchMode); close(); }}><Rows3 size={13} color={C.dim} />{useSessionStore.getState().researchMode ? 'Hide research model options' : 'Show research model options (developers)'}</Command.Item>
                  </Command.Group>
                )}
                <Command.Group heading="Workspaces" className={group}>
                  {STAGES.map((st) => { const I = STAGE_ICON[st.id]; return <Command.Item key={st.id} value={`stage ${st.label} ${st.blurb}`} className={item} onSelect={() => { s.set({ stage: st.id }); close(); }}><I size={13} color={C.dim} />{st.label}<span className="text-[11px]" style={{ color: C.dim }}>{st.blurb}</span><span className="ml-auto"><Kbd>{st.key}</Kbd></span></Command.Item>; })}
                </Command.Group>
                <Command.Group heading="Parts" className={group}>
                  {s.design.vehicle.components.map((c) => { const I = PART_ICON[c.type]; return <Command.Item key={c.id} value={`part ${c.name}`} className={item} onSelect={() => { s.set({ selectedId: c.id, stage: 'design' }); close(); }}><I size={13} color={C.dim} />{c.name}</Command.Item>; })}
                </Command.Group>
                <Command.Group heading="Templates" className={group}>
                  {PRESETS.map((p) => <Command.Item key={p.id} value={`template ${p.label}`} className={item} onSelect={() => { close(); replaceDesign(`the ${p.label} example`, () => s.loadPreset(p.id)); }}><LayoutTemplate size={13} color={C.dim} />Start from {p.label}</Command.Item>)}
                </Command.Group>
              </>}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
