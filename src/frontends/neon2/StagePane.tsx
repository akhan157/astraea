/**
 * Neon 2's right-hand visual stage. Always occupies at least 50% of the window
 * whenever a tool is open, and fills the window (minus the workflow spine) when
 * no tool is open.
 *
 * Four visual views live here:
 * - Workbench (default): the current 3D/2D engineering viewer with X-ray,
 *   last-run ghost outline, revision comparison, and live stability card.
 * - Resize: direct drag-to-resize grips right on the 3D rocket.
 * - Cutaway: lengthwise cross-section and pull-apart view of internal packing.
 * - Flight 3D: 3D trajectory from rail to touchdown with ride-along playback.
 *
 * Grounded below the canvas is a live Telemetry Dock showing the key flight and
 * safety numbers, with explicit outdated / experimental / not-run status so
 * results are never overstated.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Compass,
  PanelLeftOpen,
  Play,
  Scan,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useDesignCanvas } from '../../console/stages/Airframe';
import { CandidateRefusalNotice } from '../../console/stages/CandidateRefusalNotice';
import { NoFlightYet } from '../../console/stages/Flight';
import { PART_ICON } from '../../console/shell/Shell';
import { useRunControl } from '../../console/shell/Shell';
import { useChanges, useFreshness, useLiftoffStability, useUnits } from '../../console/hooks';
import { runName, useWS } from '../../console/store';
import { show } from '../../console/kit/units';
import { Segmented } from '../../console/kit/Fields';
import { C } from '../../console/kit/theme';
import { useCompareRequest, compareHandled } from '../compare';
import { useHeadline } from '../shared';
import { changeText, useRunChange } from '../studio4/runChange';
import { landingAvailability } from '../../application/flightLanding';
import { TOOL, useShownRun, type ToolId } from '../tools';
import { PinProvider, refit } from '../studio/stage';
import { ShapeView } from '../studio/ShapeView';
import { InsideView } from '../studio/InsideView';
import { FlightView } from '../studio/FlightView';
import type { PanelId } from '../neon/workflow';

export type StageView = 'workbench' | 'resize' | 'cutaway' | 'flight';

const STAGE_VIEWS: { value: StageView; label: string; title: string }[] = [
  { value: 'workbench', label: '3D & 2D', title: 'Engineering 3D view, 2D blueprint, x-ray, and revision compare' },
  { value: 'resize', label: 'Resize', title: 'Drag grips directly on the rocket to resize parts' },
  { value: 'cutaway', label: 'Cutaway', title: 'Cut open the airframe and pull parts apart to inspect packing' },
  { value: 'flight', label: 'Flight 3D', title: 'Watch the simulated 3D trajectory from pad to landing' },
];

const FLIGHT_HINT_PANELS = new Set<PanelId>(['results', 'timeline', 'events', 'map', 'monte-carlo']);

export interface StagePaneProps {
  view: StageView;
  setView: (v: StageView) => void;
  activePanel: PanelId | null;
  openPanel: (id: PanelId) => void;
  openTool: (id: ToolId) => void;
  showTools: () => void;
}

export function StagePane({ view, setView, activePanel, openPanel, openTool, showTools }: StagePaneProps) {
  const s = useWS();
  const units = useUnits();
  const { run, candidate } = useShownRun();
  const stale = useFreshness('flight').state === 'stale';
  const [focus, setFocus] = useState<{ id: string | null; n: number }>({ id: null, n: 0 });
  const canvas = useDesignCanvas({ stabilityCard: true });
  const compareReq = useCompareRequest();

  // Route "Compare snapshot" clicks from Revisions directly into the 3D workbench.
  useEffect(() => {
    if (compareReq.id === null) return;
    compareHandled();
    setView('workbench');
    canvas.compareSnapshot(compareReq.id);
  }, [compareReq]); // eslint-disable-line react-hooks/exhaustive-deps

  const fitAll = useCallback(() => {
    setFocus((f) => ({ id: null, n: f.n }));
    refit();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.key.toLowerCase() !== 'f' ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        target?.closest?.('input, textarea, select, [role="dialog"], [contenteditable="true"]')
      ) {
        return;
      }
      if (view === 'resize' || view === 'cutaway') fitAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fitAll, view]);

  const components = s.design.vehicle.components;
  const empty = components.length === 0 && view !== 'flight';
  const selectedPart = s.selectedId ? components.find((c) => c.id === s.selectedId) : undefined;
  const stab = canvas.readout.display?.stab;
  const fmt = (v: number, kind: 'len' | 'mass') => {
    const r = show(v, kind, units);
    return `${r.text} ${r.unit}`;
  };

  const canSuggestFlight =
    view !== 'flight' &&
    activePanel !== null &&
    FLIGHT_HINT_PANELS.has(activePanel) &&
    !!run &&
    !candidate &&
    run.telemetry.length >= 2;

  return (
    <main id="nn-stage" className="nn-stage" tabIndex={-1} data-stage-view={view} aria-label="Visual stage">
      <header className="nn-stage-bar">
        <div className="nn-stage-modes">
          {activePanel === null && (
            <button type="button" className="ws-ghost fe-text-btn nn-bar-btn" title="Bring back the last tool ([)" onClick={showTools}>
              <PanelLeftOpen size={14} aria-hidden="true" />
              Show tools
            </button>
          )}
          <Segmented
            ariaLabel="Visual view mode"
            size="sm"
            value={view}
            onChange={(next) => {
              setFocus({ id: null, n: 0 });
              setView(next);
            }}
            options={STAGE_VIEWS}
          />
          {view === 'workbench' && !empty && (
            <>
              <span className="nn-bar-sep" aria-hidden="true" />
              <Segmented
                ariaLabel="Canvas projection"
                size="sm"
                value={canvas.view}
                onChange={canvas.setView}
                options={[
                  { value: '3d', label: '3D' },
                  { value: 'split', label: '3D + 2D' },
                  { value: '2d', label: '2D' },
                ]}
              />
              <button
                type="button"
                className="ws-ghost fe-text-btn nn-bar-btn"
                aria-pressed={canvas.compareOpen}
                onClick={() => canvas.setCompareOpen(!canvas.compareOpen)}
              >
                Compare
              </button>
            </>
          )}
          {(view === 'resize' || view === 'cutaway') && !empty && (
            <button
              type="button"
              className="ws-ghost fe-text-btn nn-bar-btn"
              title="Fit whole rocket in frame (F)"
              onClick={fitAll}
            >
              <Scan size={13} aria-hidden="true" />
              Fit
            </button>
          )}
        </div>

        <div className="nn-stage-meta">
          {selectedPart && activePanel !== 'parts' && (
            <div className="nn-part-pill" role="region" aria-label="Selected part">
              {(() => {
                const Icon = PART_ICON[selectedPart.type];
                return <Icon size={13} aria-hidden="true" />;
              })()}
              <span className="nn-part-pill-name" title={selectedPart.name}>
                {selectedPart.name}
              </span>
              <button
                type="button"
                className="nn-part-pill-edit"
                onClick={() => openPanel('parts')}
                title="Open part settings"
              >
                <SlidersHorizontal size={11} aria-hidden="true" />
                Edit
              </button>
              <button
                type="button"
                className="nn-part-pill-clear"
                aria-label="Clear part selection"
                onClick={() => s.set({ selectedId: null })}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          )}

          {canSuggestFlight && (
            <button
              type="button"
              className="nn-flight-jump"
              onClick={() => setView('flight')}
              title="Switch the right stage to 3D flight trajectory playback"
            >
              <Compass size={13} aria-hidden="true" />
              Watch flight 3D
            </button>
          )}

          {stab && !selectedPart && !canSuggestFlight && (
            <span className="nn-stage-dims font-geist-mono tnum">
              {fmt(stab.length, 'len')} × ⌀{fmt(stab.refDiameter, 'len')} · {fmt(stab.totalMass.value, 'mass')} dry
            </span>
          )}
        </div>
      </header>

      {view === 'workbench' && canvas.comparePanel && (
        <div className="nn-compare-tray thin-scroll">{canvas.comparePanel}</div>
      )}

      <div className="nn-canvas-host" data-view={view}>
        {empty ? (
          <div className="nn-empty-stage" role="status">
            <div className="nn-empty-card">
              <div className="nn-empty-icon" aria-hidden="true">
                {view === 'cutaway' ? <Scissors size={22} /> : view === 'resize' ? <Wrench size={22} /> : <Box size={22} />}
              </div>
              <h3>No parts in this rocket yet</h3>
              <p>Start by adding a nose cone, body tube, and fins. The live 3D view and stability readout appear as soon as you add parts.</p>
              <button type="button" className="ws-primary fe-run" onClick={() => openPanel('parts')}>
                Add your first part
              </button>
            </div>
          </div>
        ) : view === 'workbench' ? (
          <div className="nn-workbench-fill">{canvas.canvas}</div>
        ) : (
          <PinProvider key={view}>
            {view === 'resize' && <ShapeView focus={focus} />}
            {view === 'cutaway' && <InsideView focus={focus} openTool={openTool} />}
            {view === 'flight' && (
              candidate ? (
                <div className="nn-empty-stage">
                  <div className="nn-empty-card">
                    <CandidateRefusalNotice
                      title="No 3D playback for the experimental model"
                      message="Flight 3D playback reads the standard 6-DOF flight model's recorded trajectory. View experimental results in the Results tool."
                    />
                  </div>
                </div>
              ) : !run || !s.committed || run.telemetry.length < 2 ? (
                <div className="nn-empty-stage">
                  <div className="nn-empty-card">
                    <NoFlightYet />
                  </div>
                </div>
              ) : (
                <FlightView
                  key={run.at}
                  run={run}
                  design={s.committed.design}
                  stale={stale ? `Showing ${runName(run)}, flown before your latest edits.` : null}
                />
              )
            )}
          </PinProvider>
        )}
      </div>

      <TelemetryDock openTool={openTool} />
    </main>
  );
}

/** The strip is narrow; the full wording is in the tooltip. */
const SHORT: Record<string, string> = { 'about the same': 'similar', 'no change': 'same' };

function TelemetryDock({ openTool }: { openTool: (id: ToolId) => void }) {
  const s = useWS();
  const units = useUnits();
  const { run, candidate } = useShownRun();
  const liftoff = useLiftoffStability();
  const changes = useChanges();
  const { items, note } = useHeadline();
  const { ready, runLabel } = useRunControl();
  const stale = Boolean(run && changes.length > 0);
  const change = useRunChange();
  const prev = s.previous;
  const by: Record<string, string | null> = {
    ...change.by,
    drift: run && prev && landingAvailability(run).available && landingAvailability(prev).available
      ? changeText(run.summary.drift, prev.summary.drift, units) : null,
  };
  const targetM = s.design.mission.targetApogeeM;

  // Compute plain delta against competition target apogee when both exist.
  let targetDelta: string | null = null;
  if (run && Number.isFinite(run.summary.apogee.value) && targetM !== undefined && Number.isFinite(targetM) && targetM > 0) {
    const diff = run.summary.apogee.value - targetM;
    const mag = show(Math.abs(diff), 'dist', units);
    const sign = diff >= 0 ? '+' : '−';
    targetDelta = `${sign}${mag.text} ${mag.unit} vs goal`;
  }

  return (
    <section className="nn-dock" aria-label="Key rocket and flight numbers" data-stale={stale || undefined}>
      {stale && note && (
        <div className="nn-dock-banner" data-tone="stale" role="status">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>{note}</span>
          {!s.running && ready && s.native && (
            <button type="button" className="nn-dock-rerun" onClick={() => void s.run()}>
              <Play size={11} fill="currentColor" aria-hidden="true" />
              {runLabel}
            </button>
          )}
        </div>
      )}
      {candidate && (
        <div className="nn-dock-banner" data-tone="candidate" role="status">
          <Sparkles size={13} aria-hidden="true" />
          <span>Experimental flight model active — standard flight numbers are paused.</span>
          <button type="button" className="nn-dock-rerun" onClick={() => openTool('results')}>
            Open Results
          </button>
        </div>
      )}
      {!stale && change.note && <p className="nn-dock-change" role="status">{change.note}</p>}
      <div className="nn-dock-grid">
        {items.map((it) => {
          const isStaleItem = Boolean(it.old && run);
          const shortLabel =
            it.id === 'stability'
              ? 'Stability'
              : it.id === 'descent' && it.label === 'Descent rate'
                ? 'Descent'
                : it.label;
          const subtext =
            it.id === 'apogee' && targetDelta && !isStaleItem
              ? targetDelta
              : it.id === 'stability' && liftoff?.margin.reason && !Number.isFinite(liftoff.margin.value)
                ? 'Needs fins'
                : isStaleItem
                  ? 'Outdated'
                  : null;
          return (
            <button
              key={it.id}
              type="button"
              className="nn-metric"
              data-headline={it.id}
              data-old={isStaleItem || undefined}
              title={isStaleItem && note ? `${note} Click to open ${TOOL[it.tool].name}.` : `${it.label} — click to open ${TOOL[it.tool].name}`}
              onClick={() => openTool(it.tool)}
            >
              <span className="nn-metric-label">
                {shortLabel}
                {isStaleItem && <span className="nn-old-dot" aria-hidden="true" />}
              </span>
              <span className="nn-metric-value font-geist-mono tnum">{it.value}</span>
              {!stale && by[it.id] && <span className="nn-metric-change" title={by[it.id] ?? undefined}>{SHORT[by[it.id]!] ?? by[it.id]}</span>}
              {subtext && (
                <span
                  className="nn-metric-sub"
                  style={{ color: isStaleItem ? C.changed : C.dim }}
                >
                  {subtext}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
