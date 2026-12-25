import { calibratedApogeeInterval, expectedErrorLine } from '../data/expectedError';
import { useMemo, useState } from 'react';
import { Activity, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { runName, useWS } from '../store';
import { useFreshness, useMediaQuery, useUnits } from '../hooks';
import type { FlightEvent, FlightRun, Result } from '../data/contract';
import { C } from '../kit/theme';
import { Caveat } from '../kit/Caveat';
import { kindOf, show, toSI, type Kind } from '../kit/units';
import { ResultValue, DeltaChip, ConfidenceSummary, ValueUnit } from '../kit/Value';
import { LandingScatter } from '../kit/Charts';
import { Button, FieldRow, InspectorSection, NumberField } from '../kit/Fields';
import { Disclosure } from '../kit/Disclosure';
import { InfoPopover } from '../kit/InfoPopover';
import { ProvenancePill } from '../kit/ProvenancePill';
import { EmptyState, JobProgress, ValidityBadge } from '../kit/Status';
import { DataTable, PanelHeader, Stat, type Column } from '../kit/Table';
import { WithDock, StageHeader } from './common';
import type { Design, WSView } from '../store';
import { FlightPose, FlightTimeline } from './FlightTimeline';
import { WeatherPanel } from './WeatherPanel';
import { SiteEditor } from './SiteEditor';
import { PlaceFinder } from './PlaceFinder';
import { TargetField } from './TargetField';
import { TradeStudyPanel } from './TradeStudy';
import { RecoveryMapPanel } from './RecoveryMapPanel';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { useAnalysisStore } from '../../state/analysis';
import { consoleActions, currentRunKey, runPreflight, currentCandidateReadiness } from '../store';
import { MissionStage } from './Mission';
import { RunSummaryStrip } from './RunSummary';
import { stableStringify } from '../../application/caseResolver';
import { useOnboardingStore } from '../shell/onboardingState';
import { RunReadiness } from '../shell/RunReadiness';
import { DragCalibrationChip } from '../evidence/CalibrationChip';
import { BUILT_UP_DRAG_REFUSED, axialDragText, builtUpDragWasRefused, parseStagedAxialDrag } from '../data/builtUpDrag';
import { displayFlightEvents, excursionLabel } from '../data/adapter';
import { shortcutLabel } from '../../lib/platform';
import { boosterLandingAvailability, landingAvailability } from '../../application/flightLanding';
import { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { CandidateModelPanel, CandidateResultPanel } from './Candidate';
import { CandidateRefusalNotice } from './CandidateRefusalNotice';
import { Note } from '../evidence/studioKit';
import { Checkbox } from '../kit/Controls';
import { flightWindSource, flightWindTable } from '../../application/flightWind';
import { ENGINEERING_SIGMA_KEYS, RECOMMENDED_ENGINEERING_SIGMAS, type EngineeringSigmaKey } from '../../application/workspace';
import { summarizeRejectionReasons } from '../../sim/monteCarlo';
import { apogeeBand, evaluateWaiverContainment, descentRateBand, landingSpeedBand, padContainment } from '../../application/dispersionStats';
import { flightEvidence } from '../data/evidenceLine';

/** Model chooser rendered as a real control; `<details>` keeps the disclosure semantics. */
function FlightModelChooser() {
  return (
    <Disclosure
      className="px-3 py-2 text-[11.5px]"
      style={{ borderBottom: `1px solid ${C.line}` }}
      summaryClassName="inline-flex whitespace-nowrap items-center gap-2 rounded-full py-1 pr-2 pl-2.5 hover:bg-white/5"
      summaryStyle={{ border: `1px solid ${C.lineStrong}`, background: C.raised, color: C.fg }}
      chevron={false}
      summary={<>
        <span style={{ color: C.muted }}>Change flight model…</span>
        <ChevronDown size={12} aria-hidden="true" className="transition-transform group-open:rotate-180" style={{ color: C.dim }} />
      </>}
    >
      <div className="mt-2"><CandidateModelPanel /></div>
    </Disclosure>
  );
}

/** A window shorter than this keeps the canvas by putting the two chrome rows side by side. */
export const SHORT_WINDOW_QUERY = '(max-height: 860px)';

/**
 * A 38% share of the stage leaves the Flight canvas about 370 px on a 1280×800
 * window (from 167 px), with a 400 px cap so a tall window keeps the dock it
 * always had. The floor is the dock's own content: the Monte Carlo tab's five
 * fields and Run button need a 237 px panel, which is a 270 px dock with its tab
 * bar, and the accepted 1280×800 journey requires every one of them on screen.
 * A stored `ws.dock.flight` value always wins over this default.
 */
export const FLIGHT_DOCK_CONTENT_FLOOR = 276;

export function flightDockDefault(available: number): number {
  const share = Math.min(400, Math.max(FLIGHT_DOCK_CONTENT_FLOOR, available * 0.38));
  // The main area keeps its 160 px minimum; the separator and the tab bar are
  // the rest of the 166 px the dock's own max-height already reserves.
  const roomForCanvas = Math.max(120, available - 166);
  return Math.round(Math.max(120, Math.min(share, roomForCanvas)));
}

/**
 * The rows above the canvas: the flight-model chooser and the whole-design
 * readiness line. On a short window they share one row, which is worth about
 * 34 px of canvas; on a tall one they keep their own rows. Both are the same
 * components either way, so nothing is hidden or renamed.
 */
export function FlightChrome({ compact, findings = true }: { compact: boolean; findings?: boolean }) {
  // The experimental flight-model chooser is a research tool: hidden unless
  // research options are on (palette: "Show research model options").
  const research = useSessionStore((s) => s.researchMode);
  if (!research) return <RunReadiness findings={findings} />;
  if (!compact) return <><FlightModelChooser /><RunReadiness findings={findings} /></>;
  return (
    <div data-flight-chrome="row" className="flex shrink-0 items-stretch">
      <div className="min-w-max flex-1 has-[details[open]]:min-w-0"><FlightModelChooser /></div>
      <RunReadiness inline findings={findings} />
    </div>
  );
}

/** Plain names of the run-summary results, for the confidence summary. */
const RESULT_LABEL: Record<string, string> = {
  apogee: 'Apogee', apogeeTime: 'Time to apogee', maxSpeed: 'Max speed', maxMach: 'Max Mach', maxAccelG: 'Max acceleration', maxQ: 'Sampled Max-Q',
  railExitSpeed: 'Rail exit speed', burnoutAltitude: 'Burnout altitude', descentRate: 'Descent rate at touchdown', landingSpeed: 'Total touchdown speed', landingEnergy: 'Landing energy',
  drift: 'Drift', flightTime: 'Flight time', weathercockAngleDeg: 'Incidence at rail exit',
};

function runTransonicModel(run: FlightRun, vehicle?: Design['vehicle']): { isClassic: boolean; label: string; shortLabel: string } {
  const manifestLine = run.manifest.transonicBoattailModel;
  const isClassic = manifestLine !== undefined
    ? manifestLine.includes('classic_oracle')
    : vehicle?.transonicBoattailModel === 'classic_oracle';
  return isClassic
    ? { isClassic: true, label: 'Classic Rogers/RASAero parity', shortLabel: 'Classic parity' }
    : { isClassic: false, label: 'Astraea 1.1 RANS-calibrated', shortLabel: 'RANS-calibrated' };
}

const POSE_KEY = 'ws.flight.pose';

/** Mission & Weather: the goal, the site and the upper-air profile the run flies through. */
export function MissionWeather() {
  return (
    <div data-mission-weather>
      <MissionStage embedded />
      <div style={{ borderTop: `1px solid ${C.line}` }}><WeatherPanel /></div>
    </div>
  );
}

/** The experimental candidate model: its setup, its run, or why it cannot run. */
export function CandidateFlight() {
  const s = useWS();
  const candidate = s.committed?.candidate;
  const run = s.committed?.run;
  const readiness = currentCandidateReadiness();
  return (
    <>
          <CandidateModelPanel />
          {candidate === undefined && run !== undefined && <CandidateRefusalNotice title="Legacy result not selected" message="The committed result below is not shown because it was produced by the legacy model, not the selected candidate model." />}
          {candidate === undefined ? (
            <div className="space-y-2">
              {readiness !== null && readiness.issues.length > 0 && <Note tone="warn" role="status">{readiness.issues.map((issue) => issue.message).join('; ')}</Note>}
              <EmptyState
                icon={<Activity size={22} />}
                title={s.running ? 'Running the candidate trajectory…' : 'No candidate run yet'}
                body={!s.native ? 'The candidate run needs the Astraea engine as WebAssembly in a worker; this browser cannot run it. No legacy substitute is used.' : 'The candidate run is one explicit bounded request. Its output is experimental and unqualified; landing/apogee values are absent unless the engine reports them.'}
                action={<div className="flex gap-2"><Button primary disabled={!s.native || readiness === null || readiness.issues.length > 0 || s.running} onClick={() => void s.run()}>Run candidate</Button>{s.running && <Button onClick={s.cancelRun}>Cancel run</Button>}</div>}
              />
              {s.runError && <Note tone="warn" role="status">{s.runError}</Note>}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex gap-2"><Button small disabled={s.running} onClick={() => void s.run()}>Re-run candidate</Button>{s.running && <Button small onClick={s.cancelRun}>Cancel run</Button>}</div>
              {s.runError && <Note tone="warn" role="status">{s.runError}</Note>}
              <CandidateResultPanel result={candidate} engineIdentity={s.committed?.engineIdentity} />
            </div>
          )}
    </>
  );
}

export function FlightRunError() {
  const s = useWS();
  if (!s.runError) return null;
  return (
          <div role="alert" data-flight-run-error="true" className="shrink-0 px-3 py-2 text-[12px]"
            style={{ color: C.bad, background: `color-mix(in srgb, ${C.bad} 10%, ${C.panel})`, borderBottom: `1px solid color-mix(in srgb, ${C.bad} 35%, transparent)` }}>
            <strong className="font-semibold">Run failed:</strong> {s.runError}
          </div>
  );
}

/** What Flight shows before the first run. */
export function NoFlightYet() {
  const s = useWS();
  return (
        <EmptyState
          icon={<Activity size={22} />}
          title={s.running ? 'Running the 6-DOF simulation…' : 'No flight yet'}
          body={s.native ? 'Run a simulation to see flight events, summary metrics, and checks.' : 'This browser cannot run WebAssembly Workers, so simulation is unavailable.'}
          action={s.running ? <Button onClick={s.cancelRun}>Cancel run</Button> : <Button primary disabled={!s.native || !runPreflight().runnable} onClick={() => void s.run()}>Run simulation</Button>}
        />
  );
}

/** Everything that qualifies the results on screen: a failed run, stale results, an ignition lockout. */
export function FlightNotices({ run }: { run: FlightRun }) {
  const s = useWS();
  const fresh = useFreshness('flight');
  return (
    <>
      <FlightRunError />
      {fresh.state === 'stale' && (
        <div
          role="status"
          data-flight-stale-banner="true"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11.5px]"
          style={{
            color: C.changed,
            background: `color-mix(in srgb, ${C.changed} 9%, ${C.panel})`,
            borderBottom: `1px solid color-mix(in srgb, ${C.changed} 32%, transparent)`,
          }}
        >
          <span>
            {runName(run)} is out of date ({fresh.reasons.length} {fresh.reasons.length === 1 ? 'edit' : 'edits'} since). Press {shortcutLabel('run')} to update.
          </span>
          {!s.running && s.native && runPreflight().runnable && (
            <Button small primary onClick={() => void s.run()}>Run simulation</Button>
          )}
        </div>
      )}
      {run.ignitionLockedOut === true && (
        <div
          role="status"
          data-ignition-lockout="true"
          data-flight-lockout-banner="true"
          className="flex shrink-0 items-center gap-2 px-3 py-1.5 text-[11.5px]"
          style={{
            background: 'rgba(239,68,68,0.12)',
            borderBottom: '1px solid rgba(239,68,68,0.45)',
            color: C.fg,
          }}
        >
          <span className="font-semibold" style={{ color: C.bad }}>Ignition lockout</span>
          <span className="min-w-0 truncate" style={{ color: C.fg }}>
            {run.lockoutReason ?? 'Upper-stage ignition locked out by tilt limit.'}
          </span>
        </div>
      )}
    </>
  );
}

/** How many of the run's results are modeled, extrapolated or unknown. */
export function RunConfidence({ run }: { run: FlightRun }) {
  const resultEntries = Object.entries(run.summary).filter((e): e is [string, Result] => typeof e[1] === 'object' && e[1] !== null);
  const allResults = resultEntries.map(([, r]) => r);
  const resultLabels = resultEntries.map(([key]) => RESULT_LABEL[key] ?? key);
  return <ConfidenceSummary results={allResults} labels={resultLabels} />;
}

export function RunValidity({ run }: { run: FlightRun }) {
  const flightTier = expectedErrorLine(run).startsWith('Average') ? 'benchmarked' : 'engineering-model';
  return <span className="inline-flex items-center gap-2"><ValidityBadge v={run.summary.validity} enveloped={run.summary.enveloped} /><ProvenancePill tier={flightTier} /></span>;
}

export function FlightStage() {
  const s = useWS();
  const essentials = useOnboardingStore(st => st.interfaceMode === 'essentials');
  // Remember the optional 3D pane independently of the initial results tab.
  const [showPose, setShowPoseState] = useState(() => { try { return localStorage.getItem(POSE_KEY) === '1'; } catch { return false; } });
  const setShowPose = (update: (v: boolean) => boolean) => setShowPoseState((v) => { const next = update(v); try { localStorage.setItem(POSE_KEY, next ? '1' : '0'); } catch { /* preference only */ } return next; });
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = s.committed?.run;
  const fresh = useFreshness('flight');
  const compactChrome = useMediaQuery(SHORT_WINDOW_QUERY);
  if (candidateSelected) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <StageHeader stage="flight" title="Flight" sub={<span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'rgba(245,181,68,.12)', color: C.warn }}>Experimental candidate · unqualified</span>} />
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 thin-scroll">
          <CandidateFlight />
        </div>
      </div>
    );
  }
  // Both layouts share the keyed dock. The first result adds siblings above
  // it and must not discard the user's open studies or selected tab.
  if (!run) {
    return (
      <div className="thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
        <StageHeader stage="flight" title="Flight" />
        <FlightChrome compact={compactChrome} />
        <FlightRunError />
        <WithDock key="flight-dock" storageKey="flight" secondaryLabel="studies · Monte Carlo" secondaryOpens="mc" initial={flightDockDefault} main={
          <NoFlightYet />
        } tabs={[{ id: 'mission', label: 'Mission & Weather', body: <MissionWeather /> }, { id: 'mc', secondary: !s.mc, label: 'Monte Carlo', body: <MonteCarlo /> }, { id: 'map', secondary: true, label: 'Recovery map', body: <RecoveryMapPanel /> }, { id: 'trade', secondary: true, label: 'Trade study', body: <TradeStudyPanel /> }]} />
      </div>
    );
  }

  const resultsTab = { id: 'summary', label: 'Results', body: <ResultsTable run={run} compact={essentials} /> };
  return (
    <div className="thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto" data-tour-target="flight-results">
      <StageHeader stage="flight" title="Flight" inlineSub sub={fresh.state === 'current' ? <RunValidity run={run} /> : <span style={{ color: C.changed }}>{runName(run)} · out of date</span>}
        fill={<RunSummaryStrip run={run} stale={fresh.state === 'stale'} />}
        right={s.running ? <Button small onClick={s.cancelRun}>Cancel run</Button> : <RunConfidence run={run} />} />
      <FlightChrome compact={compactChrome} findings={false} />
      <FlightNotices run={run} />
      <WithDock key="flight-dock" storageKey="flight" secondaryLabel="studies · Monte Carlo" secondaryOpens="mc" initial={flightDockDefault}
        hideMain={!showPose}
        tabBarRight={
          <button
            type="button"
            data-toggle-pose=""
            aria-pressed={!showPose}
            onClick={() => setShowPose((v) => !v)}
            className="mr-1.5 inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium hover:bg-white/5"
            style={{ border: `1px solid ${C.line}`, background: C.sunken, color: C.muted }}
            title={showPose ? 'Collapse 3D flight playback pane for full-height charts' : 'Open interactive 3D flight trajectory playback'}
          >
            {showPose ? <EyeOff size={11} aria-hidden="true" /> : <Eye size={11} aria-hidden="true" />}
            <span>{showPose ? 'Hide 3D playback' : '3D playback'}</span>
          </button>
        }
        main={
          <div className="relative h-full" style={{ opacity: fresh.state === 'stale' ? 0.85 : 1 }}>
            <FlightPose run={run} />
          </div>
        }
        tabs={[
          ...(essentials ? [resultsTab] : []),
          { id: 'timeline', label: 'Timeline', body: <FlightTimeline run={run} /> },
          { id: 'events', label: 'Events', body: <Events run={run} /> },
          { id: 'mission', label: 'Mission & Weather', body: <MissionWeather /> },
          { id: 'mc', secondary: !s.mc, label: 'Monte Carlo', body: <MonteCarlo /> },
          { id: 'map', secondary: true, label: 'Recovery map', body: <RecoveryMapPanel /> },
          { id: 'trade', secondary: true, label: 'Trade study', body: <TradeStudyPanel /> },
          ...(!essentials ? [resultsTab] : []),
        ]} />
    </div>
  );
}

/** The engine's event record, in flight order. */
export function Events({ run }: { run: FlightRun }) {
  const components = useWS((s) => (s.committed?.run === run ? s.committed.design.vehicle.components : undefined));
  const rows = useMemo(() => displayFlightEvents(run.events, components), [run.events, components]);
  return (
    <div className="min-h-0">
      <PanelHeader title="Flight events" sub={`${rows.length} markers · max-Q is derived from recorded samples`} />
      <StagingNotices run={run} />
      <DataTable rows={rows} rowKey={(e) => `${e.kind}-${e.t}-${e.label}`} dense
        columns={[
          { key: 't', label: 'Time', width: '90px', render: (e: FlightEvent) => <span className="font-geist-mono">{e.t.toFixed(2)} s</span> },
          { key: 'e', label: 'Event', width: 'minmax(120px,1fr)', render: (e) => e.label },
          { key: 'a', label: 'Altitude', align: 'right', width: '110px', render: (e) => <ValueUnit value={e.altitude} kind="dist" /> },
          { key: 'v', label: 'Speed', align: 'right', width: '110px', render: (e) => <ValueUnit value={e.velocity} kind="speed" /> },
        ]} />
      <BoosterSummaryCard run={run} />
      {run.flutter && <p className="px-3 py-2 text-[11.5px]" style={{ color: C.dim }}>Fin flutter check: {run.flutter.provenance}</p>}
    </div>
  );
}

/** Upper-stage ignition tilt-lockout notice (only rendered on staged runs with tilt lockout). */
function StagingNotices({ run }: { run: FlightRun }) {
  if (run.ignitionLockedOut === undefined && run.lockoutReason === undefined) return null;
  if (run.ignitionLockedOut) {
    return (
      <div
        role="status"
        data-ignition-lockout="true"
        className="mx-3 my-2 rounded px-3 py-2 text-[11.5px]"
        style={{ background: 'rgba(239,68,68,0.10)', border: `1px solid rgba(239,68,68,0.45)`, color: C.fg }}
      >
        <span className="font-semibold" style={{ color: C.bad }}>Upper-stage ignition locked out</span>
        {run.lockoutReason ? ` · ${run.lockoutReason}` : ''}
      </div>
    );
  }
  if (run.ignitionTiltDeg !== undefined) {
    return (
      <div
        role="status"
        data-ignition-tilt-cleared="true"
        className="mx-3 my-2 rounded px-3 py-1.5 text-[11px]"
        style={{ background: 'rgba(61,214,140,0.08)', border: `1px solid rgba(61,214,140,0.3)`, color: C.muted }}
      >
        Upper-stage ignition cleared at <span className="font-geist-mono" style={{ color: C.fg }}>{run.ignitionTiltDeg.toFixed(1)}°</span> zenith tilt.
      </div>
    );
  }
  return null;
}

/** Post-separation jettisoned booster landing summary (only rendered on multi-stage flights). */
function BoosterSummaryCard({ run }: { run: FlightRun }) {
  const b = run.boosterTrajectory;
  if (!b) return null;
  const avail = boosterLandingAvailability(b);
  return (
    <div
      data-booster-summary="true"
      className="mx-3 my-2 rounded p-3 text-[11.5px]"
      style={{ background: C.sunken, border: `1px solid ${C.line}` }}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium" style={{ color: C.fg }}>
          {avail.available ? 'Jettisoned booster landing' : 'Jettisoned booster trajectory (did not reach ground)'}
        </span>
        <span className="text-[10.5px]" style={{ color: avail.available ? C.dim : C.warn }}>
          {b.hasRecovery ? 'Booster parachute recovery' : 'Ballistic / tumble descent'} · separated at T+{b.separationTime.toFixed(2)} s
          {!avail.available ? ` · ${avail.reason}` : ''}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Booster apogee"><ValueUnit value={b.apogeeAltitude} kind="dist" /></Stat>
        <Stat label="Landing distance">{avail.available ? <ValueUnit value={b.landingDistance} kind="dist" /> : `N/A — ${avail.reason}`}</Stat>
        <Stat label="Impact time (T+)">{avail.available ? <span className="font-geist-mono tnum" style={{ color: C.fg }}>{b.impactTime.toFixed(1)} s</span> : `N/A — ${avail.reason}`}</Stat>
        <Stat label="Impact speed">{avail.available ? <ValueUnit value={b.landingVelocity} kind="speed" /> : `N/A — ${avail.reason}`}</Stat>
      </div>
    </div>
  );
}

/**
 * The engine's axial-drag source line: which drag model flew. Rendered whenever
 * the run recorded the engine's line (K3: built-up drag is the default, so every
 * live run says which model flew; a run restored from an older archive has no
 * recorded line and shows none). A refused shape is named before the verbatim
 * engine sentence (the one prose check lives in `builtUpDragWasRefused`).
 */
function AxialDragLine({ physics, manifest, value }: {
  physics: FlightRun['physicsOptions'];
  manifest: Record<string, string>;
  value: string;
}) {
  const staged = parseStagedAxialDrag(value);
  return (
    <div className="px-3 py-2 text-[11px]" data-axial-drag="true">
      {builtUpDragWasRefused(physics, manifest) && (
        <p role="status" className="mb-0.5" style={{ color: C.changed }}>
          {BUILT_UP_DRAG_REFUSED}
        </p>
      )}
      {staged ? (
        <div className="space-y-0.5" style={{ color: C.muted }}>
          <span style={{ color: C.dim }}>Axial drag</span>
          {staged.map((c) => (
            <p key={c.stage} className="pl-2">
              <span className="font-medium" style={{ color: C.fg }}>{c.stage}:</span> {c.body}
            </p>
          ))}
        </div>
      ) : (
        <p style={{ color: C.muted }}>
          <span style={{ color: C.dim }}>Axial drag</span> {value}
        </p>
      )}
    </div>
  );
}

export function ResultsTable({ run, compact = false }: { run: FlightRun; compact?: boolean }) {
  const prev = useWS((s) => s.previous);
  const committedVehicle = useWS((s) => s.committed?.design.vehicle);
  const transonic = runTransonicModel(run, committedVehicle);
  const landing = landingAvailability(run);
  const previousLanding = prev ? landingAvailability(prev) : null;
  const rows: { id: keyof FlightRun['summary']; label: string; better?: 'up' | 'down' }[] = [
    { id: 'apogee', label: 'Apogee' },
    { id: 'apogeeTime', label: 'Time to apogee' },
    { id: 'maxSpeed', label: 'Max speed' },
    { id: 'maxMach', label: 'Max Mach' },
    { id: 'maxAccelG', label: 'Max acceleration' },
    ...(run.summary.maxQ ? [{ id: 'maxQ' as const, label: 'Sampled Max-Q' }] : []),
    { id: 'railExitSpeed', label: 'Rail exit speed', better: 'up' },
    { id: 'burnoutAltitude', label: 'Burnout altitude' },
    ...(run.summary.descentRate ? [{ id: 'descentRate' as const, label: 'Descent rate at touchdown', better: 'down' as const }] : []),
    { id: 'landingSpeed', label: 'Total touchdown speed', better: 'down' },
    { id: 'landingEnergy', label: 'Landing energy', better: 'down' },
    { id: 'drift', label: 'Drift from pad' },
    { id: 'weathercockAngleDeg', label: 'Incidence at rail exit' },
    { id: 'flightTime', label: 'Flight time' },
  ];
  type Row = typeof rows[number];
  const isLanding = (r: Row) => r.id === 'descentRate' || r.id === 'landingSpeed' || r.id === 'landingEnergy';
  const columns: Column<Row>[] = [
    { key: 'l', label: 'Result', width: '1.2fr', render: r => r.label },
    {
      key: 'v', label: runName(run), align: 'right',
      render: r => !landing.available && isLanding(r)
        ? `N/A — ${landing.reason}`
        : <ResultValue r={run.summary[r.id] as Result} label={r.label} />,
    },
  ];
  if (compact && prev) {
    columns.push({
      key: 'previous', label: runName(prev), align: 'right',
      render: r => {
        if (previousLanding && !previousLanding.available && isLanding(r)) {
          return <span title={previousLanding.reason}>N/A</span>;
        }
        const value = prev.summary[r.id] as Result | undefined;
        return value ? <ResultValue r={value} label={`${r.label} (${runName(prev)})`} /> : '—';
      },
    });
  }
  if (!compact || prev) {
    columns.push({
      key: 'd',
      label: compact ? 'Change' : prev ? `Δ vs ${runName(prev).replace(/^Run /, 'run ')}` : 'Δ previous run',
      align: 'right',
      width: '120px',
      render: r => {
        if (prev && isLanding(r)) {
          const unavailable = !landing.available ? landing
            : previousLanding && !previousLanding.available ? previousLanding : null;
          if (unavailable) return <span title={`Landing change unavailable: ${unavailable.reason}. Both runs must report a nominal touchdown, and neither may have stopped on its time limit.`}>N/A</span>;
        }
        const now = run.summary[r.id] as Result;
        const was = prev?.summary[r.id] as Result | undefined;
        if (!was) return prev ? '—' : <span style={{ color: C.dim }}>first run</span>;
        if (compact && !Number.isFinite(now.value - was.value)) return 'N/A';
        if (compact && now.value === was.value) return <span style={{ color: C.dim }}>No change</span>;
        return <DeltaChip now={now.value} was={was.value} kind={kindOf(now.unit)} better={r.better} />;
      },
    });
  }
  columns.push({
    key: 'c', label: 'Basis', width: '1.6fr',
    render: r => {
      const res = run.summary[r.id] as Result;
      if (compact && res.reason) return (
        <details className="text-[11.5px]" style={{ color: C.muted }}>
          <summary className="cursor-pointer py-1" style={{ color: C.accent }} aria-label={`Explain ${r.label}`}>Explain</summary>
          <span data-result-basis className="block break-words pb-2">{res.reason}</span>
        </details>
      );
      return <span data-result-basis className="block break-words text-[11.5px] leading-snug" style={{ color: C.dim }} title={res.reason}>{res.reason}</span>;
    },
  });
  const modelDetails = (
    <>
      <div className="px-3 pt-2 text-[11px]" data-results-transonic-model={transonic.isClassic ? 'classic_oracle' : 'rans_matrix_a'} style={{ color: C.muted }}>
        <span style={{ color: C.dim }}>Transonic &amp; boattail model</span>{' '}
        <span style={{ color: transonic.isClassic ? C.changed : C.fg }}>{transonic.label}</span>
      </div>
      {axialDragText(run.manifest.axialDrag) === undefined
        ? null
        : <AxialDragLine physics={run.physicsOptions} manifest={run.manifest} value={axialDragText(run.manifest.axialDrag) ?? ''} />}
      <EvidenceLine run={run} />
      <p className="px-3 py-2 text-[11.5px]" style={{ color: C.dim }}>
        Sampled Max-Q from display telemetry
        {run.sampledMaxQ
          ? ` (${run.sampledMaxQ.validSampleCount}/${run.sampledMaxQ.sampleCount} samples, peak at ${run.sampledMaxQ.time.toFixed(3)} s, max gap ${run.sampledMaxQ.maxObservedGapS === undefined ? 'unavailable' : `${run.sampledMaxQ.maxObservedGapS.toFixed(3)} s`}).`
          : ' (timing metadata unavailable for this run).'}
        {' '}Sampled estimate only — not a continuous-peak or structural bound.
      </p>
    </>
  );
  return (
    <div>
      <DataTable rows={rows} rowKey={r => r.id} dense columns={columns} />
      <StagingNotices run={run} />
      <BoosterSummaryCard run={run} />
      {compact ? (
        <details className="px-3 py-2 text-[11.5px]" style={{ color: C.dim }}>
          <summary className="cursor-pointer py-0.5 hover:text-[var(--c-fg)]">Model &amp; telemetry details</summary>
          <div className="mt-1 -mx-3">{modelDetails}</div>
        </details>
      ) : modelDetails}
    </div>
  );
}

/** Criterion 4: which coverage checks back this run's configuration. */
export function EvidenceLine({ run }: { run: FlightRun }) {
  const e = flightEvidence(run);
  return (
    <div data-flight-evidence className="px-3 py-2 text-[11.5px] leading-snug" style={{ color: C.dim }}>
      {e.checked.length > 0 && <p><span style={{ color: C.muted }}>Checked for this configuration:</span> {e.checked.join('; ')}.</p>}
      {e.gaps.length > 0 && <p><span style={{ color: C.muted }}>Known gaps:</span> {e.gaps.join('; ')}.</p>}
      <p><span style={{ color: C.muted }}>Not checked:</span> {e.notChecked.join('; ')}.</p>
    </div>
  );
}

/** P10/P50/P90 apogee and landing speed, and containment about the pad against the boundary. */
function DispersionBands({ d, eligible, waiver }: { d: NonNullable<WSView['mc']>['partial'] & object; eligible: { x: number; y: number }[]; waiver: number | undefined }) {
  const units = useUnits();
  const apogee = d.runs ? apogeeBand(d.runs) : null;
  const descent = d.runs ? descentRateBand(d.runs) : null;
  const landing = descent ?? (d.runs ? landingSpeedBand(d.runs) : null);
  const landingLabel = descent ? 'Descent rate' : 'Total touchdown speed';
  const contain = padContainment(eligible, waiver);
  const waiverShown = waiver !== undefined ? show(waiver, 'dist', units, 0) : null;
  return (
    <div data-dispersion-bands className="space-y-2">
      {apogee && <p className="text-[11px]" style={{ color: C.dim }}>Input dispersion only (the σ above). For model + input error on the nominal run, use the calibrated 90 % interval in the results panel.</p>}
      {apogee && (
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Apogee P10"><ValueUnit value={apogee.p10} kind="dist" /></Stat>
          <Stat label="Apogee P50"><ValueUnit value={apogee.p50} kind="dist" /></Stat>
          <Stat label="Apogee P90"><ValueUnit value={apogee.p90} kind="dist" /></Stat>
        </div>
      )}
      {landing && (
        <div className="grid grid-cols-3 gap-3">
          <Stat label={`${landingLabel} P10`}><ValueUnit value={landing.p10} kind="speed" /></Stat>
          <Stat label={`${landingLabel} P50`}><ValueUnit value={landing.p50} kind="speed" /></Stat>
          <Stat label={`${landingLabel} P90`}><ValueUnit value={landing.p90} kind="speed" /></Stat>
        </div>
      )}
      {contain && (
        <div className="grid grid-cols-3 gap-3" data-pad-containment>
          <Stat label="50% land this close to the pad"><ValueUnit value={contain.p50} kind="dist" /></Stat>
          <Stat label="90% land this close to the pad"><ValueUnit value={contain.p90} kind="dist" /></Stat>
          <Stat label="99% land this close to the pad"><ValueUnit value={contain.p99} kind="dist" /></Stat>
        </div>
      )}
      {contain && waiver !== undefined && waiverShown && (() => {
        const verdict = evaluateWaiverContainment({
          runs: d.runs,
          eligiblePoints: eligible,
          counts: d.counts,
          waiverRadiusM: waiver,
        });
        const color = verdict.status === 'inside' ? C.ok : verdict.status === 'outside' ? C.bad : C.warn;
        return (
          <p role="status" data-waiver-verdict={verdict.status} style={{ color }}>
            {verdict.summary}
            {' '}
            {verdict.status === 'inside'
              ? `All ${verdict.requested} runs landed inside the ${waiverShown.text} ${waiverShown.unit} boundary.`
              : verdict.status === 'incomplete'
                ? 'Incomplete sample — review excluded runs before judging waiver containment.'
                : verdict.status === 'partial'
                  ? `P90 is inside ${waiverShown.text} ${waiverShown.unit}, but at least one run breached the boundary.`
                  : `P90 lands outside the ${waiverShown.text} ${waiverShown.unit} boundary.`}
          </p>
        );
      })()}
    </div>
  );
}

export function MonteCarlo() {
  const s = useWS();
  const units = useUnits();
  const config = useProjectStore((state) => state.project.workspace.ensemble);
  const waiver = useProjectStore((state) => state.project.workspace.waiverRadiusM);
  const record = useAnalysisStore((state) => state.records.ensemble);
  const n = config.nRuns;
  const key = `${currentRunKey() ?? 'invalid'}|ensemble:${stableStringify(config)}`;
  const stale = record?.status === 'completed' && record.inputKey !== key;
  const job = s.mc;
  const d = job?.partial;
  const distUnit = units === 'imperial' ? 'ft' : 'm';
  // Strict footprint: only supported nominal terminals are plotted and reduced.
  const eligible = d?.eligibleEndpoints?.map((entry) => entry.point) ?? d?.landings ?? [];
  const statisticsAvailable = d ? (d.statisticsAvailable ?? d.ok > 0) : false;
  const rings = useMemo(() => (d && statisticsAvailable && eligible.length > 0
    ? [{ r: d.r50, label: '50%' }, { r: d.r90, label: '90%' }, { r: d.r99, label: '99%' }]
    : []), [d, eligible.length, statisticsAvailable]);
  const setCount = ENGINEERING_SIGMA_KEYS.filter((k) => (config[k] ?? 0) > 0).length
    + ((config.windUvSigmaMps ?? 0) > 0 ? 1 : 0)
    + ((config.windGustFloorMps ?? 0) > 0 ? 1 : 0);
  const rejectionSummary = useMemo(() => summarizeRejectionReasons(d?.runs), [d?.runs]);
  const waiverDisp = waiver !== undefined ? Number(show(waiver, 'dist', units, 0).value.toFixed(0)) : '';
  return (
    <div className="grid min-h-full grid-cols-[minmax(0,1fr)_minmax(280px,380px)]">
      <div className="sticky top-0 flex h-[236px] min-h-0 items-center justify-center p-2" style={{ borderRight: `1px solid ${C.line}` }}>
        {d && eligible.length > 0
          ? <LandingScatter landings={eligible} mean={d.mean} rings={rings} boundaryM={waiver} />
          : <EmptyState title={d ? 'No supported footprint' : 'No dispersion yet'} body={d ? 'No flight landed normally inside what the model supports, so there is no landing area to draw. The counts below show what happened.' : 'Monte Carlo re-flies the current design many times with varied wind direction, rail angle and motor impulse, and shows where it lands.'} />}
      </div>
      <div className="min-h-0 space-y-3 p-3">
        <PanelHeader title="Landing dispersion" sub="Repeatable: the same seed gives the same flights" right={<ProvenancePill tier="engineering-model" />} />
        <div className="grid grid-cols-3 gap-2" data-mc-controls="true">
          {(['nRuns', 'seed', 'windAzimuthDegSigma', 'railAngleDegSigma', 'impulsePctSigma'] as const).map((field) => <label key={field} className="flex min-w-0 flex-col gap-0.5 text-[11px]"><span className="truncate" title={field}>{MC_FIELD_LABELS[field]}</span><input aria-label={`Monte Carlo ${field}`} type="number" min={field === 'nRuns' ? 1 : 0} max={field === 'nRuns' ? 1000 : undefined} value={config[field]} onChange={(e) => {
            if (!Number.isFinite(e.target.valueAsNumber)) return;
            consoleActions.setWorkspace({ ensemble: { ...config, [field]: e.target.valueAsNumber } }, `MC ${field}`);
          }} className="w-full min-w-0 rounded p-1" style={{ background: C.sunken }} /></label>)}
          <div><Button primary small disabled={job?.state === 'running'} onClick={() => s.runMonteCarlo(n)}>Run {n} flights</Button></div>
        </div>
        <p className="text-[11px] leading-snug" style={{ color: C.muted }}>σ is how much each thing typically varies (one standard deviation).</p>
        {setCount === 0 && (
          <p data-mc-narrow className="text-[11.5px] leading-snug" style={{ color: C.warn }}>
            Wind speed, drag and mass are not being varied, so the real landing area is wider than this. Choose “Use typical values” below, then run again.
          </p>
        )}
        {d?.counts && (
          <div data-mc-outcome-counts className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
            <span>Flights run <b className="font-geist-mono">{d.counts.requested}</b></span>
            <span>Landed normally <b className="font-geist-mono">{d.counts.supportedNominalTerminal}</b></span>
            <span>Landed, model unsure <b className="font-geist-mono">{d.counts.unsupportedNominalTouchdown}</b></span>
            <span>Recovery failed <b className="font-geist-mono">{d.counts.nonNominalImpact}</b></span>
            <span>Ran out of time <b className="font-geist-mono">{d.counts.timeLimitEndpoint}</b></span>
            <span>Could not compute <b className="font-geist-mono">{d.counts.computationalFailure}</b></span>
          </div>
        )}
        {rejectionSummary.length > 0 && (
          <div
            data-mc-rejection-reasons="true"
            className="space-y-1 rounded-md p-2 text-[11px]"
            style={{ background: C.sunken, border: `1px solid ${C.line}` }}
          >
            <div className="font-medium" style={{ color: C.fg }}>Why the model was unsure</div>
            {rejectionSummary.map((item) => (
              <div key={`${item.reason}-${item.phase}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: C.muted }}>
                <span title={`${item.reason} (${item.phase})`}>{excursionLabel(item.reason, item.phase)}</span>
                <span>
                  {item.count} flight{item.count === 1 ? '' : 's'}, up to {item.maxDurationS.toFixed(2)} s and {item.maxPeakAlphaDeg.toFixed(1)}°
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-2 rounded-md p-2.5 text-[11px]" data-mc-engineering style={{ background: C.panel, border: `1px solid ${C.line}` }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium" style={{ color: C.fg }}>
              Other things that vary, and your waiver <span className="font-normal" style={{ color: C.dim }}>({setCount} set{waiver !== undefined ? `, ${show(waiver, 'dist', units, 0).text} ${distUnit}` : ''})</span>
            </span>
            <Button small onClick={() => consoleActions.setWorkspace({ ensemble: { ...config, ...Object.fromEntries(ENGINEERING_SIGMA_KEYS.map((k) => [k, RECOMMENDED_ENGINEERING_SIGMAS[k].value])) } }, 'Use recommended dispersions')}>Use typical values</Button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {ENGINEERING_SIGMA_KEYS.map((field) => {
              const isDist = field === 'mainDeployAltSigmaM';
              const label = isDist ? `Main deploy σ (${distUnit})` : ENGINEERING_LABELS[field];
              const raw = config[field] ?? 0;
              const disp = isDist ? Number(show(raw, 'dist', units, 0).value.toFixed(1)) : raw;
              return (
                <label key={field} className="flex min-w-0 flex-col gap-0.5 text-[11px]" title={RECOMMENDED_ENGINEERING_SIGMAS[field].why}>
                  <span className="truncate">{label}</span>
                  <input aria-label={`Monte Carlo ${field}`} type="number" step="any" min={0} value={disp} onChange={(e) => {
                    if (!Number.isFinite(e.target.valueAsNumber) || e.target.valueAsNumber < 0) return;
                    const siVal = isDist ? toSI(e.target.valueAsNumber, 'dist', units) : e.target.valueAsNumber;
                    const { [field]: _drop, ...rest } = config;
                    consoleActions.setWorkspace({ ensemble: siVal === 0 ? rest : { ...rest, [field]: siVal } }, `MC ${field}`);
                  }} className="w-full min-w-0 rounded p-1" style={{ background: C.sunken }} />
                </label>
              );
            })}
            <label className="flex min-w-0 flex-col gap-0.5 text-[11px]" title="Vertically correlated (u, v) wind uncertainty (m/s), applied at every altitude and combined with the gust floor in quadrature.">
              <span className="truncate">Vector wind σ (m/s)</span>
              <input
                aria-label="Monte Carlo windUvSigmaMps"
                type="number"
                step="any"
                min={0}
                value={config.windUvSigmaMps ?? 0}
                onChange={(e) => {
                  if (!Number.isFinite(e.target.valueAsNumber) || e.target.valueAsNumber < 0) return;
                  const { windUvSigmaMps: _drop, ...rest } = config;
                  consoleActions.setWorkspace(
                    { ensemble: e.target.valueAsNumber === 0 ? rest : { ...rest, windUvSigmaMps: e.target.valueAsNumber } },
                    'MC windUvSigmaMps',
                  );
                }}
                className="w-full min-w-0 rounded p-1"
                style={{ background: C.sunken }}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-0.5 text-[11px]" title="Irreducible surface boundary-layer gust floor (m/s) for vector wind perturbations.">
              <span className="truncate">Gust floor (m/s)</span>
              <input
                aria-label="Monte Carlo windGustFloorMps"
                type="number"
                step="any"
                min={0}
                value={config.windGustFloorMps ?? 0}
                onChange={(e) => {
                  if (!Number.isFinite(e.target.valueAsNumber) || e.target.valueAsNumber < 0) return;
                  const { windGustFloorMps: _drop, ...rest } = config;
                  consoleActions.setWorkspace(
                    { ensemble: e.target.valueAsNumber === 0 ? rest : { ...rest, windGustFloorMps: e.target.valueAsNumber } },
                    'MC windGustFloorMps',
                  );
                }}
                className="w-full min-w-0 rounded p-1"
                style={{ background: C.sunken }}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-0.5 text-[11px]" title="Waiver or recovery-area radius around the pad">
              <span className="truncate">Waiver radius ({distUnit})</span>
              <input aria-label="Landing boundary radius" type="number" min={0} value={waiverDisp} placeholder="none" onChange={(e) => {
                const v = e.target.valueAsNumber;
                consoleActions.setWaiverRadius(Number.isFinite(v) && v > 0 ? toSI(v, 'dist', units) : undefined, 'Landing boundary radius');
              }} className="w-full min-w-0 rounded p-1" style={{ background: C.sunken }} />
            </label>
          </div>
        </div>
        {d?.dragCalibration && <div><DragCalibrationChip calibration={d.dragCalibration} /></div>}
        {job && <JobProgress job={job} onCancel={s.cancelMonteCarlo} onDismiss={s.dismissMonteCarlo} />}
        {stale && <p role="status" style={{ color: C.changed }}>Stale: ensemble or flight inputs changed. Rerun required.</p>}
        {d && statisticsAvailable && (
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Sample 50% radius"><ValueUnit value={d.r50} kind="dist" /></Stat>
            <Stat label="Sample 90% radius"><ValueUnit value={d.r90} kind="dist" /></Stat>
            <Stat label="Sample 99% radius"><ValueUnit value={d.r99} kind="dist" /></Stat>
            <Stat label="Mean east"><ValueUnit value={d.mean.x} kind="dist" /></Stat>
            <Stat label="Mean north"><ValueUnit value={d.mean.y} kind="dist" /></Stat>
            <Stat label="Computational failures"><span className="font-geist-mono">{d.failed}</span></Stat>
          </div>
        )}
        {d && statisticsAvailable && <DispersionBands d={d} eligible={eligible} waiver={waiver} />}
        {d && !statisticsAvailable && (
          <p role="status" style={{ color: C.changed }}>
            No supported nominal terminal sample: dispersion statistics are unavailable (not zero-filled). All requested runs remain in the outcome counts above.
          </p>
        )}
        {d !== undefined && axialDragText(d.axialDrag) !== undefined && (
          <details className="text-[11.5px]" style={{ color: C.muted }}>
            <summary className="cursor-pointer">How drag was worked out for these flights</summary>
            <AxialDragLine physics={d.physicsOptions} manifest={{ axialDrag: axialDragText(d.axialDrag)! }} value={axialDragText(d.axialDrag)!} />
          </details>
        )}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: C.dim }}>
          <span>Input dispersion only — declared scenario spreads, not landing probability.</span>
          <InfoPopover title="Monte Carlo assumptions" label="Monte Carlo assumptions">
            <ul className="list-disc space-y-1 pl-4">
              <li>Each σ is sampled independently (wind, rail angle, thrust scale, drag, dry mass, chute Cd, deploy timing); geometry and atmosphere stay fixed.</li>
              <li>Radii and percentages cover supported nominal landings only; timeouts, non-nominal impacts, and failures stay counted above.</li>
              <li>Cancelling mid-run discards the partial cloud and records a failed attempt.</li>
            </ul>
          </InfoPopover>
        </div>
      </div>
    </div>
  );
}

/** Surface wind vs. the saved layered profile, with what the next run will fly. */
function WindModelControl() {
  const windModel = useProjectStore((state) => state.project.workspace.windModel);
  const snapshots = useProjectStore((state) => state.project.snapshots);
  const source = flightWindSource(snapshots);
  const table = flightWindTable({ windModel }, snapshots);
  return (
    <div className="mb-2 space-y-1 text-[11.5px]" data-wind-model={table ? 'profile' : 'surface'}>
      <Checkbox
        ariaLabel="Fly the saved wind profile"
        checked={windModel === 'profile'}
        onChange={(on) => consoleActions.setWindModel(on ? 'profile' : undefined, on ? 'Fly the saved wind profile' : 'Fly the surface wind')}
      >
        Fly the saved wind profile at every altitude
      </Checkbox>
      <p className="leading-relaxed" style={{ color: windModel === 'profile' && !table ? C.warn : C.dim }}>
        {windModel !== 'profile'
          ? 'Flights use the surface wind below with a 1/7-power shear. Save a forecast sounding or a wind table in Weather to fly layered upper-air wind.'
          : table
            ? `Flying the ${source === 'forecast' ? 'forecast sounding' : 'manual wind table'}: ${table.length} layers from ${table[0][0].toFixed(0)} to ${table[table.length - 1][0].toFixed(0)} m ASL, held constant beyond the ends. Wind direction in Monte Carlo rotates the whole profile; wind speed σ scales it.`
            : 'No wind profile is saved yet, so flights still use the surface wind below. Fetch a sounding or enter a wind table in Weather.'}
      </p>
    </div>
  );
}

/** Engineering dispersion inputs with labels, units and the recommended starting value. */
const ENGINEERING_LABELS: Record<EngineeringSigmaKey, string> = {
  windSpeedPctSigma: 'Wind speed σ (%)',
  dragPctSigma: 'Drag Cd σ (%)',
  dryMassPctSigma: 'Dry mass σ (%)',
  chuteCdPctSigma: 'Parachute Cd σ (%)',
  mainDeployAltSigmaM: 'Main deploy σ (m)',
  drogueDelaySigmaS: 'Drogue delay σ (s)',
};

/** Plain-language labels for the dispersion controls; the archived keys stay internal. */
const MC_FIELD_LABELS: Record<'nRuns' | 'seed' | 'windAzimuthDegSigma' | 'railAngleDegSigma' | 'impulsePctSigma', string> = {
  nRuns: 'Runs',
  seed: 'Seed',
  windAzimuthDegSigma: 'Wind dir. σ (°)',
  railAngleDegSigma: 'Rail elev. σ (°)',
  impulsePctSigma: 'Impulse σ (%)',
};

/** Flight inspector: launch conditions that feed the run. */
export function LaunchInspector() {
  const s = useWS();
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const o = s.design.options;
  const committed = candidateSelected ? undefined : s.committed?.design.options;
  type LaunchKey = Exclude<keyof Design['options'], 'dragCdScale' | 'windTable'>;
  const changed = (k: LaunchKey): boolean => committed !== undefined && committed[k] !== o[k];
  const Field = ({ k, label, kind, min, max, digits }: { k: LaunchKey; label: string; kind: Kind; min: number; max: number; digits?: number }) => (
    <FieldRow label={label} changed={changed(k)} onRevert={() => committed && s.setOptions({ [k]: committed[k] }, 'Revert')}>
      <NumberField value={o[k]} kind={kind} min={min} max={max} digits={digits} onChange={(v) => s.setOptions({ [k]: v }, label)} />
    </FieldRow>
  );
  return (
    <>
      <InspectorSection title="Launch rail">
        <Field k="railLength" label="Rail length (guide travel)" kind="dist" min={0.5} max={20} digits={2} />
        <div className="mt-1">
          <Caveat summary="How far the rocket slides along the rail before it is free.">
            Displacement from the initial position to modeled full release. Existing rail-length values are retained; review this value against your guide geometry. Physical rail length alone does not establish travel to first rotational freedom. Partial guide constraints and tip-off are not modeled.
          </Caveat>
        </div>
        <Field k="railElevationDeg" label="Rail angle from horizontal" kind="angle" min={70} max={90} />
        <Field k="railAzimuthDeg" label="Rail direction (azimuth)" kind="angle" min={0} max={359} />
      </InspectorSection>
      <InspectorSection title="Site and wind">
        <WindModelControl />
        <Field k="windSpeedSurface" label="Surface wind" kind="speed" min={0} max={15} />
        <Field k="windAzimuthDeg" label="Wind from" kind="angle" min={0} max={359} />
        {s.design.vehicle.launchSite?.temperatureC !== undefined && (
          <div className="mt-1.5 flex items-center justify-between text-[11.5px]" style={{ color: C.muted }}>
            <span>Site temperature</span>
            <span className="font-geist-mono tnum" style={{ color: C.fg }}>
              {s.units === 'imperial'
                ? `${(s.design.vehicle.launchSite.temperatureC * 9 / 5 + 32).toFixed(1)} °F`
                : `${s.design.vehicle.launchSite.temperatureC.toFixed(1)} °C`}
            </span>
          </div>
        )}
        <div className="mt-2">
          <PlaceFinder />
          <SiteEditor />
        </div>
      </InspectorSection>
      <InspectorSection title="Recovery">
        <Field k="mainDeployAltitudeAGL" label="Main deploy altitude" kind="dist" min={30} max={1500} />
      </InspectorSection>
    </>
  );
}

/** What this run can and cannot be trusted for: model, expected error, calibration interval and speed scope. */
export function RunScopeNotes({ run }: { run: FlightRun }) {
  const s = useWS();
  const transonic = runTransonicModel(run, s.committed?.design.vehicle);
  const interval = calibratedApogeeInterval(run);
  return (
    <>
            {transonic && (
              <div className="col-span-2 -mt-1 flex items-center justify-between gap-2 text-[11px]" data-flight-transonic-model={transonic.isClassic ? 'classic_oracle' : 'rans_matrix_a'}>
                <span style={{ color: C.dim }}>Transonic model</span>
                <span
                  className="rounded px-1.5 py-0.5 font-medium"
                  style={{
                    color: transonic.isClassic ? C.changed : C.accent,
                    background: `color-mix(in srgb, ${transonic.isClassic ? C.changed : C.accent} 10%, ${C.sunken})`,
                    border: `1px solid color-mix(in srgb, ${transonic.isClassic ? C.changed : C.accent} 30%, transparent)`,
                  }}
                >
                  {transonic.shortLabel}
                </span>
              </div>
            )}
            {interval
              ? <div data-calibrated-interval className="col-span-2 -mt-2 text-[11px] leading-snug" style={{ color: C.muted }} title={`${expectedErrorLine(run)}. ${interval.text}`}>Likely apogee <ValueUnit value={interval.loM} kind="dist" /> to <ValueUnit value={interval.hiM} kind="dist" />, {interval.plain}. <span className="sr-only">{expectedErrorLine(run)}</span></div>
              : <div className="col-span-2 -mt-2 text-[11px] leading-snug" style={{ color: C.muted }}>{expectedErrorLine(run)}</div>}
            {typeof run.summary.maxMach.value === 'number' && run.summary.maxMach.value > DEV_EMPIRICAL_MACH_MAX && (
              <div data-speed-scope-note className="col-span-2 -mt-1 text-[10.5px] leading-snug" style={{ color: C.warn }}>
                Peak Mach {run.summary.maxMach.value.toFixed(2)} exceeds the M ≤ {DEV_EMPIRICAL_MACH_MAX.toFixed(2)} dev empirical scope (blind flight validation ≤ M {BLIND_VALIDATED_MACH_MAX.toFixed(2)}).
              </div>
            )}
            {transonic?.isClassic && typeof run.summary.maxMach.value === 'number' && run.summary.maxMach.value >= 0.9 && run.summary.maxMach.value <= 1.2 && (
              <div data-speed-scope-note className="col-span-2 -mt-1 text-[10.5px] leading-snug" style={{ color: C.muted }}>
                Transonic scope note (Mach 0.9–1.2, Classic parity): designs with large fins near a boattail carry a known 13–15 % high-apogee bias.
              </div>
            )}
    </>
  );
}

export function FlightInspector() {
  const s = useWS();
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = candidateSelected ? undefined : s.committed?.run;
  return (
    <div className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }}>
      <div className="px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}>
        <div className="text-[11px]" style={{ color: C.dim }}>Flight</div>
        <div className="text-[14px] font-medium">Launch conditions</div>
      </div>
      {run && (
        <InspectorSection title={runName(run)}>
          {run.ignitionLockedOut === true && (
            <div
              role="status"
              data-ignition-lockout="true"
              className="mb-2 rounded px-2.5 py-1.5 text-[11px] leading-snug"
              style={{ background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.45)', color: C.fg }}
            >
              <span className="font-semibold" style={{ color: C.bad }}>Ignition lockout</span>
              {run.lockoutReason ? ` · ${run.lockoutReason}` : ''}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Apogee"><ResultValue r={run.summary.apogee} size="lg" label="Apogee" /></Stat>
            <Stat label="Max Mach"><ResultValue r={run.summary.maxMach} size="lg" label="Max Mach" /></Stat>
            <RunScopeNotes run={run} />
            <Stat label="Rail exit"><ResultValue r={run.summary.railExitSpeed} label="Rail exit speed" /></Stat>
            <Stat label="Drift"><ResultValue r={run.summary.drift} label="Drift" /></Stat>
          </div>
        </InspectorSection>
      )}
      <InspectorSection title="Goal">
        <FieldRow label="Target apogee"><TargetField /></FieldRow>
      </InspectorSection>
      <LaunchInspector />
    </div>
  );
}
