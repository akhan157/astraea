/**
 * Neon 4's picture: Shape (drag dots), Inside (cut open), Flight, and the
 * current 3D and 2D viewer. Which one opens is decided per tab in layout.ts.
 */
import { Fragment, createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentType } from 'react';
import {
  AlertTriangle,
  Box,
  PanelLeftOpen,
  Scan,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useVerificationVerdict } from '../../console/stages/VerificationSummary';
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
import { useLandingSpread } from './spread';
import { useStabilityChange } from './stabilityChange';
import { apogeeTolerancePctOf } from '../../application/mission';
import { goalMiss, type StageView } from './layout';
import { ShapeView } from '../studio/ShapeView';
import { InsideView } from '../studio/InsideView';
import { FlightView } from '../studio/FlightView';
import type { PanelId } from './workflow';

const STAGE_VIEWS: { value: StageView; label: string; title: string }[] = [
  { value: 'shape', label: 'Shape', title: 'Drag the dots on the rocket to resize it' },
  { value: 'inside', label: 'Inside', title: 'Cut it open and see what is packed where' },
  { value: 'flight', label: 'Flight', title: 'Watch the simulated flight, whole or riding along' },
  { value: 'workbench', label: '3D and 2D', title: 'The current viewer, with the 2D drawing, x-ray and comparison' },
];

/** Flightline is Neon 4 with its own flight view. */
export const FlightViewContext = createContext<ComponentType<Parameters<typeof FlightView>[0]>>(FlightView);

const LANDING: readonly PanelId[] = ['map', 'monte-carlo'];

export interface StagePaneProps {
  view: StageView;
  setView: (v: StageView) => void;
  activePanel: PanelId | null;
  openPanel: (id: PanelId) => void;
  openTool: (id: ToolId) => void;
  showTools: () => void;
}

export function StagePane({ view, setView, activePanel, openPanel, openTool, showTools }: StagePaneProps) {
  const Flown = useContext(FlightViewContext);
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
      if (view === 'shape' || view === 'inside') fitAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fitAll, view]);

  const components = s.design.vehicle.components;
  const empty = components.length === 0 && view !== 'flight';
  const selectedPart = s.selectedId ? components.find((c) => c.id === s.selectedId) : undefined;
  const stab = canvas.readout.display?.stab;
  // Reframe when the rocket gets much longer or shorter, so an edit never pushes the fins off screen.
  const length = stab?.length ?? 0;
  const framed = useRef(length);
  useEffect(() => {
    if (!(length > 0)) return;
    const ratio = framed.current > 0 ? length / framed.current : 1;
    if (ratio < 1.2 && ratio > 1 / 1.2) { if (framed.current === 0) framed.current = length; return; }
    const wait = setTimeout(() => { framed.current = length; if (view === 'shape' || view === 'inside') fitAll(); }, 400);
    return () => clearTimeout(wait);
  }, [length, view, fitAll]);
  const fmt = (v: number, kind: 'len' | 'mass') => {
    const r = show(v, kind, units);
    return `${r.text} ${r.unit}`;
  };

  const landing = activePanel !== null && LANDING.includes(activePanel);
  const { spread, text: spreadText } = useLandingSpread();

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
          {(view === 'shape' || view === 'inside') && !empty && (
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
          {selectedPart && activePanel !== 'parts' && view !== 'flight' && (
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

          {view === 'flight' && landing && <span className="nn-stage-dims">{spreadText}</span>}

          {stab && !selectedPart && view !== 'flight' && (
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
                {view === 'inside' ? <Scissors size={22} /> : view === 'shape' ? <Wrench size={22} /> : <Box size={22} />}
              </div>
              <h3>No parts in this rocket yet</h3>
              <p>Start by adding a nose cone, body tube, and fins. The live 3D view and stability readout appear as soon as you add parts.</p>
              <button type="button" className="ws-primary fe-run" onClick={() => openPanel('parts')}>
                Add your first part
              </button>
            </div>
          </div>
        ) : candidate && view !== 'flight' ? (
          <div className="nn-empty-stage">
            <div className="nn-empty-card">
              <CandidateRefusalNotice title="No picture with the experimental model" message="The rocket is drawn from the standard model's layout. You can still edit every part, and the picture returns when you turn the experimental model off in Flight." />
            </div>
          </div>
        ) : view === 'workbench' ? (
          <div className="nn-workbench-fill">{canvas.canvas}</div>
        ) : (
          <PinProvider key={view}>
            {view === 'shape' && <ShapeView focus={focus} />}
            {view === 'inside' && <InsideView focus={focus} openTool={openTool} />}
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
                <Flown
                  key={run.at}
                  run={run}
                  design={s.committed.design}
                  spread={landing ? spread : null}
                  stale={stale ? `Showing ${runName(run)}, flown before your latest edits.` : null}
                />
              )
            )}
          </PinProvider>
        )}
      </div>

    </main>
  );
}

/** Counts that are zero are left out, so what is there gets noticed. */
function ChecksCount() {
  const { counts: c } = useVerificationVerdict();
  const parts = [[c.fail, 'failed', C.bad], [c.unknown, 'unknown', C.unknown], [c.needsRun, 'need a run', C.unknown], [c.caution, c.caution === 1 ? 'caution' : 'cautions', C.warn], [c.pass, 'passed', C.ok]] as const;
  return <>{parts.filter(([n]) => n > 0).map(([n, word, color], i) => <span key={word} style={{ color, marginLeft: i ? 7 : 0 }}>{n} {word}</span>)}</>;
}

/** "up 12 m" as "+12 m", so a whole row of changes fits on one line. */
const short = (diff: string) => diff.replace(/^up /, '+').replace(/^down /, '−');

/** The key numbers on one line. The goal sits beside the checks, because passing the checks says nothing about reaching it. */
export function TelemetryDock({ openTool }: { openTool: (id: ToolId) => void }) {
  const s = useWS();
  const units = useUnits();
  const { run, candidate } = useShownRun();
  const liftoff = useLiftoffStability();
  const stale = useChanges().length > 0 && Boolean(run);
  const { items, note } = useHeadline();
  const { ready } = useRunControl();
  const change = useRunChange();
  const prev = s.previous;
  const stability = useStabilityChange(stale);
  const by: Record<string, string | null> = {
    ...(stale ? {} : change.by),
    drift: !stale && run && prev && landingAvailability(run).available && landingAvailability(prev).available
      ? changeText(run.summary.drift, prev.summary.drift, units) : null,
    // Stability follows every edit, so its change is current even when the flight is not.
    stability,
  };
  const target = s.design.mission.targetApogeeM;
  const miss = goalMiss(run?.summary.apogee.value, target, apogeeTolerancePctOf(s.design.mission));
  const dist = (v: number) => { const x = show(v, 'dist', units); return `${x.text} ${x.unit}`; };

  return (
    <section className="nn-dock" aria-label="Key rocket and flight numbers" data-stale={stale || undefined}>
      <div className="nn-dock-grid">
        {candidate ? (
          <button type="button" className="nn-dock-state" title="The experimental flight model is selected, so the standard flight numbers are paused." onClick={() => openTool('results')}><Sparkles size={13} aria-hidden="true" />Experimental</button>
        ) : stale && (
          <button type="button" className="nn-dock-state" title={`${note ?? ''} Click to run again.`} disabled={s.running || !ready || !s.native} onClick={() => void s.run()}><AlertTriangle size={13} aria-hidden="true" />Outdated<span className="sr-only">. Run again</span></button>
        )}
        {items.map((it) => {
          const old = Boolean(it.old && run);
          const label = it.id === 'stability' ? 'Stability' : it.id === 'descent' ? (it.label === 'Descent rate' ? 'Descent' : 'Touchdown') : it.label;
          const missing = it.id === 'stability' && liftoff?.margin.reason && !Number.isFinite(liftoff.margin.value) ? 'Needs fins' : null;
          const diff = by[it.id];
          return (
            <Fragment key={it.id}>
              {it.id === 'checks' && miss && target !== undefined && (
                <button type="button" className="nn-metric" data-headline="goal" data-old={stale || undefined} data-near={miss.near || undefined} title={`Goal ${dist(target)}. Click to change it.`} onClick={() => openTool('launch')}>
                  <span className="nn-metric-label">Goal {dist(target)}</span>
                  <span className="nn-metric-value font-geist-mono tnum">{dist(Math.abs(miss.diff))} {miss.diff >= 0 ? 'over' : 'under'}</span>
                </button>
              )}
              <button type="button" className="nn-metric" data-headline={it.id} data-old={old || undefined}
                title={old && note ? `${note} Click to open ${TOOL[it.tool].name}.` : `${it.label}${diff ? `, ${diff}` : ''}. Click to open ${TOOL[it.tool].name}.${change.note && !stale ? ` ${change.note}` : ''}`} onClick={() => openTool(it.tool)}>
                <span className="nn-metric-label">{label}{old && <><span className="nn-old-dot" aria-hidden="true" /><span className="sr-only"> (outdated)</span></>}</span>
                <span className="nn-metric-value font-geist-mono tnum">{it.id === 'checks' ? <ChecksCount /> : it.value}</span>
                {diff && <span className="nn-metric-change" data-same={!/\d/.test(diff) || undefined}>{short(diff)}</span>}
                {missing && <span className="nn-metric-sub" style={{ color: C.dim }}>{missing}</span>}
              </button>
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}
