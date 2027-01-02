/** The tools Neon 4 lays out its own way. Each one is made of the app's own panels, so the numbers and controls are the same. */
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ChevronRight, SlidersHorizontal } from 'lucide-react';
import {
  CandidateFlight, Events, FlightChrome, FlightNotices, FlightRunError, NoFlightYet, ResultsTable, RunConfidence, RunScopeNotes, RunValidity,
} from '../../console/stages/Flight';
import { FlightTimeline } from '../../console/stages/FlightTimeline';
import { RunSummaryStrip } from '../../console/stages/RunSummary';
import { RecoveryChuteList, RecoveryStage } from '../../console/stages/Recovery';
import { RecoveryCard } from '../../console/evidence/RecoveryCard';
import { NoParachuteNote } from '../../console/shell/NoParachuteNote';
import { VerifyInspector, VerifyStage } from '../../console/stages/Verify';
import { BuildInspector, BuildStage } from '../../console/stages/Build';
import { CandidateRefusalNotice } from '../../console/stages/CandidateRefusalNotice';
import { canopyStateAt } from '../../console/viewport/canopy';
import { useFreshness, useUnits } from '../../console/hooks';
import { runName, useWS } from '../../console/store';
import { show } from '../../console/kit/units';
import { useSessionStore } from '../../state/session';
import type { FlightRun } from '../../console/data/contract';
import type { Design } from '../../console/design';
import { FlightCard } from '../FlightCard';
import { useRunChange } from '../studio4/runChange';
import { TOOL, useShownRun } from '../tools';
import { apogeeTolerancePctOf } from '../../application/mission';
import { fixTarget, goalMiss } from './layout';
import { legsOf, placeLabels } from './descent';
import type { PanelId } from './workflow';

export type OpenPanel = (id: PanelId) => void;

/** Sends a check's fix button to the part it is about. Buttons with no better place keep their own link. */
function useFixLinks(open: OpenPanel) {
  const s = useWS();
  return (e: MouseEvent) => {
    const button = (e.target as HTMLElement).closest('button');
    if (!button) return;
    const row = button.closest<HTMLElement>('[data-score-row]');
    const inFixCell = row && button.closest('[role="cell"]') === row.lastElementChild;
    const check = inFixCell ? row.dataset.scoreRow
      : button.closest<HTMLElement>('[data-first-finding]')?.dataset.firstFinding
        ?? (button.closest('[data-check-detail]') && /^Go to /.test(button.textContent ?? '') ? useSessionStore.getState().selectedGate ?? undefined : undefined);
    const to = check ? fixTarget(check, s.design.vehicle.components) : null;
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    if (to.partId) s.set({ selectedId: to.partId });
    open(to.panel);
  };
}

function ChangeNote() {
  const { note } = useRunChange();
  const stale = useFreshness('flight').state === 'stale';
  return note && !stale ? <p className="nn-note" role="status">{note}</p> : null;
}

export function Results({ open }: { open: OpenPanel }) {
  const stale = useFreshness('flight').state === 'stale';
  const { run, candidate } = useShownRun();
  const onFix = useFixLinks(open);
  if (candidate) return <div className="space-y-3 p-3"><CandidateFlight /></div>;
  if (!run) return <><FlightChrome compact={false} /><FlightRunError /><NoFlightYet /></>;
  const basis = run.summary.apogee.reason;
  return (
    <>
      <ChangeNote />
      <div className="px-3 pt-2.5" onClickCapture={onFix}><RunSummaryStrip run={run} stale={stale} checksNoun="flight checks" /></div>
      <FlightChrome compact={false} findings={false} />
      <FlightNotices run={run} />
      <div className="flex flex-wrap items-center gap-3 px-3 py-2">{!stale && <RunValidity run={run} />}<RunConfidence run={run} /></div>
      <div className="grid grid-cols-2 gap-3 px-3 pb-3"><RunScopeNotes run={run} /></div>
      <ResultsTable run={run} compact />
      {basis && <p className="nn-basis"><strong>How apogee was worked out.</strong> {basis}</p>}
    </>
  );
}

const EXPERIMENTAL = 'This view reads the standard flight model. The experimental run and its results are in Results.';
function WithRun({ children }: { children: (run: FlightRun) => ReactNode }) {
  const { run, candidate } = useShownRun();
  if (candidate) return <div className="p-3"><CandidateRefusalNotice title="Experimental flight model selected" message={EXPERIMENTAL} /></div>;
  if (!run) return <><FlightRunError /><NoFlightYet /></>;
  return <><FlightNotices run={run} />{children(run)}</>;
}

export function ChartsAndEvents() {
  return <><ChangeNote /><WithRun>{(run) => <><section id="nn-events" aria-label="Events"><Events run={run} /></section><section aria-label="Charts"><FlightTimeline run={run} /></section></>}</WithRun></>;
}

export function ModelAndAssumptions() {
  const { run } = useShownRun();
  const History = TOOL['model-history'].Body;
  return <>{run && <section className="nn-scope" aria-label="What this run is based on"><div className="grid grid-cols-2 gap-3"><RunScopeNotes run={run} /></div></section>}<History /></>;
}

// ── Recovery ────────────────────────────────────────────────────────────────

export function Packing({ open }: { open: OpenPanel }) {
  const s = useWS();
  const chutes = s.design.vehicle.components.filter((c) => c.type === 'parachute');
  const chosen = chutes.find((c) => c.id === s.selectedId);
  useEffect(() => { if (!chosen && chutes[0]) s.set({ selectedId: chutes[0].id }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-3 p-3">
      <NoParachuteNote components={s.design.vehicle.components} />
      {chosen && <button type="button" className="ws-ghost fe-text-btn nn-edit-chute" onClick={() => open('parts')}><SlidersHorizontal size={13} aria-hidden="true" />Edit {chosen.name}</button>}
      {chutes.length > 0 && <RecoveryChuteList />}
      <RecoveryCard />
    </div>
  );
}

const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
};

/** The recorded height against time, with each parachute drawn where it is open. */
function DescentDiagram({ run, design, stale }: { run: FlightRun; design: Design; stale: boolean }) {
  const units = useUnits();
  const [ref, width] = useWidth();
  const say = (v: number, kind: Parameters<typeof show>[1]) => { const x = show(v, kind, units); return `${x.text} ${x.unit}`; };
  const legs = useMemo(() => legsOf(run.events), [run]);
  const track = useMemo(() => { const n = Math.max(1, Math.floor(run.telemetry.length / 400)); return run.telemetry.filter((_, i) => i % n === 0 || i === run.telemetry.length - 1); }, [run]);
  const end = track.at(-1)?.time ?? 0, top = Math.max(...track.map((p) => p.altitude), 1);
  if (legs.length === 0 || end <= 0) return null;
  const H = 330, ground = H - 46, left = 8, roof = 46;
  const X = (t: number) => left + (t / end) * (width - left - 14);
  const Y = (alt: number) => ground - (Math.max(0, alt) / top) * (ground - roof);
  const line = (from: number, to: number) => track.filter((p) => p.time >= from && p.time <= to).map((p, i) => `${i ? 'L' : 'M'}${X(p.time).toFixed(1)} ${Y(p.altitude).toFixed(1)}`).join('');
  const start = legs[0].from, last = legs.at(-1)!.to, landed = last.kind === 'touchdown';
  const openings = legs.map((l) => l.from);
  const texts = [
    ...openings.map((e) => ({ key: e.kind, cls: 'nn-fall-event', x: X(e.t) + 10, y: Y(e.altitude) - 36, w: 190, h: 34, a: e.label, b: `${say(e.altitude, 'dist')} up, ${say(e.t, 'time')} after launch` })),
    ...legs.map((l) => { const t = (l.from.t + l.to.t) / 2; return { key: `rate-${l.from.kind}`, cls: 'nn-fall-rate', x: X(t) + 26, y: Y((l.from.altitude + l.to.altitude) / 2) - 34, w: 160, h: 38, a: say(l.rate, 'speed'), b: `average fall, for ${say(l.seconds, 'time')}` }; }),
  ];
  const widest = Math.max(...design.vehicle.components.map((c) => (c.type === 'parachute' ? c.diameter : 0)), 0.01);
  const canopies = legs.flatMap((l) => {
    const t = (l.from.t + l.to.t) / 2, chute = canopyStateAt(run.events, t, design.vehicle.components);
    if (!chute) return [];
    const sample = track.reduce((a, b) => (Math.abs(b.time - t) < Math.abs(a.time - t) ? b : a));
    return [{ key: l.from.kind, r: 9 + 13 * (chute.diameterM / widest), x: X(t), y: Y(sample.altitude) - 4 }];
  });
  // The drawn parachutes go first, so the words move around them.
  const at = placeLabels([...canopies.map((c) => ({ x: c.x - c.r, y: c.y - 2 * c.r - 6, w: 2 * c.r, h: 2 * c.r + 6 })), ...texts], Math.max(width, 200), ground - 6).slice(canopies.length);
  return (
    <figure className="nn-fall" data-stale={stale || undefined}>
      <figcaption><b>From the top to the ground</b><span>{runName(run)}{stale ? ', from before your latest edits' : ''}. Height and time are to scale.</span></figcaption>
      <div ref={ref} style={{ height: H }}>
        {width > 0 && <>
          <svg width={width} height={H} role="img" aria-label={legs.map((l) => `${l.from.label} at ${say(l.from.altitude, 'dist')}, then ${say(l.rate, 'speed')} on average for ${say(l.seconds, 'time')}`).join('. ')}>
            <line x1={0} x2={width} y1={ground} y2={ground} className="nn-fall-ground" />
            <path d={line(0, start.t)} className="nn-fall-up" />
            <path d={line(start.t, last.t)} className="nn-fall-down" />
            {canopies.map(({ key, r, x, y }) => <g key={key} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} className="nn-fall-chute"><path d={`M${-r} ${-r - 6}A${r} ${r} 0 0 1 ${r} ${-r - 6}Z`} /><path d={`M${-r} ${-r - 6}L0 0L${r} ${-r - 6}M0 ${-r - 6}V0`} /></g>)}
            {[...openings, last].map((e) => <circle key={e.kind} cx={X(e.t)} cy={Y(e.altitude)} r={4.5} className="nn-fall-dot" />)}
            <text x={0} y={ground + 18} className="nn-fall-foot">Launch</text>
            <text x={width - 2} y={ground + 18} textAnchor="end" className="nn-fall-foot">{landed ? `Touchdown, ${say(last.t, 'time')} after launch` : 'The simulation stopped before landing'}</text>
          </svg>
          {texts.map((x, i) => <p key={x.key} className={x.cls} aria-hidden="true" style={{ left: at[i].x, top: at[i].y, width: x.w }}><b>{x.a}</b><span>{x.b}</span></p>)}
        </>}
      </div>
    </figure>
  );
}

export function Descent() {
  const s = useWS();
  const { run } = useShownRun();
  const stale = useFreshness('flight').state === 'stale';
  return <>{run && s.committed && <DescentDiagram run={run} design={s.committed.design} stale={stale} />}<RecoveryStage embedded descentOnly /></>;
}

// ── Checks and files ────────────────────────────────────────────────────────

/** The goal is not a safety check, so it is said separately and first. */
function GoalLine({ open }: { open: OpenPanel }) {
  const s = useWS();
  const units = useUnits();
  const { run } = useShownRun();
  const stale = useFreshness('flight').state === 'stale';
  const target = s.design.mission.targetApogeeM;
  const miss = goalMiss(run?.summary.apogee.value, target, apogeeTolerancePctOf(s.design.mission));
  const say = (v: number) => { const x = show(v, 'dist', units); return `${x.text} ${x.unit}`; };
  if (!miss || target === undefined) return null;
  return (
    <section className="nn-goal" data-near={miss.near || undefined} data-old={stale || undefined} aria-label="Altitude goal">
      <p><b>{miss.near ? 'Close to the altitude goal' : `${say(Math.abs(miss.diff))} ${miss.diff > 0 ? 'above' : 'below'} the altitude goal`}</b>
        <span>Predicted {say(run!.summary.apogee.value)}, goal {say(target)}.{stale ? ' This is from before your latest edits.' : ''} The checks below are about safety and rules, not this goal.</span></p>
      {!miss.near && <button type="button" className="ws-ghost fe-text-btn" onClick={() => open('trade')}>Tune altitude<ChevronRight size={13} aria-hidden="true" /></button>}
    </section>
  );
}

export function Checks({ open }: { open: OpenPanel }) {
  const gate = useSessionStore((s) => s.selectedGate);
  const setGate = useSessionStore((s) => s.setSelectedGate);
  const onFix = useFixLinks(open);
  return (
    <div onClickCapture={onFix}>
      <GoalLine open={open} />
      <div className="fe-beside" data-open={gate ? '' : undefined}>
        <div className="fe-stage"><VerifyStage passTitle="All safety checks pass" /></div>
        {gate && (
          <aside aria-label="Selected check" className="fe-beside-panel" data-check-detail>
            <button type="button" className="ws-ghost m-2 rounded px-2 py-1 text-[11.5px]" onClick={() => setGate(null)}>Close check</button>
            <VerifyInspector />
          </aside>
        )}
      </div>
      <p className="nn-elsewhere">Comparing with a real flight? <button type="button" onClick={() => open('evidence')}>Open Flight logs</button></p>
    </div>
  );
}

export const LaunchCard = () => <FlightCard passTitle="All safety checks pass" />;

export function Exports({ open }: { open: OpenPanel }) {
  return (
    <>
      <p className="nn-elsewhere">Reports for design reviews: <button type="button" onClick={() => open('checks')}>Checks and rules</button>. Flight data as CSV: <button type="button" onClick={() => open('timeline')}>Flight, charts and events</button>.</p>
      <div className="fe-stage"><BuildStage /></div>
      <details className="nn-trace"><summary>Trace file: what “File + evidence” packs beside an export</summary><BuildInspector /></details>
    </>
  );
}
