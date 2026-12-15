/**
 * Trade study tab (collegiate 1.0 M3): one-parameter sweeps with a target
 * solver, the motor trade-off finder and a Design A vs B comparison. Every
 * number is a live engine evaluation of a hypothetical design; nothing here
 * changes the project until a result is applied (one undoable edit).
 *
 * State (pinned Design A/B, sweep results, motor ranking) lives in the session
 * store so switching to Airframe, Motor, or another dock tab never wipes it.
 */
import { useMemo, useState } from 'react';
import { useWS } from '../store';
import { useUnits } from '../hooks';
import { useProjectStore } from '../../state/project';
import { useSessionStore, type OverlayMetric, type TradeVariant } from '../../state/session';
import { C } from '../kit/theme';
import { Button, Segmented, SelectField } from '../kit/Fields';
import { Disclosure } from '../kit/Disclosure';
import { show, toSI, type Kind } from '../kit/units';
import { previewFlight, simulateFlight } from '../../tauri/bridge';
import { sixDofOptions, stabilityOfVehicle } from '../data/adapter';
import {
  applyParam, ballastTargetOptions, compareMetrics, designMetrics, flightDisqualificationReason,
  isMultiStageVehicle, linspace, MULTI_STAGE_TRADE_ERROR, paramValue, rankMotors, solveForApogee, solveWarnings, sweep,
  SWEEP_LABELS, type DesignMetrics, type SweepParam, type TradeEngine, type TradePoint,
} from '../../application/tradeStudy';
import { rulesetOf } from '../../application/rulesets';
import { ThrustCurvePanel } from './motor/ThrustCurvePanel';
import type { RocketVehicle } from '../../core/types';
import type { MotorSpec } from '../../propulsion/motorDatabase';
import type { SixDofOptions } from '../../sim/sixDofSimulator';
import type { Units } from '../../state/session';

const BATCH: TradeEngine = {
  preview: (v, m, o) => previewFlight(v, m, o, undefined, 'batch'),
  stability: v => stabilityOfVehicle(v, undefined, 'batch'),
};
const n1 = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');

const PARAM_KIND: Record<SweepParam, Kind> = {
  ballastKg: 'mass',
  finSpanM: 'len',
  finRootChordM: 'len',
  mainDeployM: 'dist',
};

const METRIC_KIND: Partial<Record<keyof DesignMetrics, Kind>> = {
  apogeeM: 'dist',
  maxSpeedMps: 'speed',
  maxMach: 'mach',
  railExitMps: 'speed',
  marginCal: 'cal',
  driftM: 'dist',
  landingSpeedMps: 'speed',
  liftoffMassKg: 'mass',
};

function paramUnit(param: SweepParam, units: Units): string {
  return show(1, PARAM_KIND[param], units).unit;
}

function fromSI(si: number, kind: Kind, units: Units): number {
  const imp = units === 'imperial';
  switch (kind) {
    case 'len': return imp ? si * 39.3701 : si * 1000;
    case 'dist': return imp ? si * 3.28084 : si;
    case 'speed': return imp ? si * 3.28084 : si;
    case 'mass': return imp ? si * 2.20462 : si;
    default: return si;
  }
}

function fmtNum(v: number, digits: number): string {
  return Number.isFinite(v) ? Number(v.toFixed(digits)).toString() : '';
}

function useBase() {
  const s = useWS();
  const units = useUnits();
  const project = useProjectStore((st) => st.project);
  const motor = s.motor();
  const options = sixDofOptions(s.design.options);
  const vehicle = s.design.vehicle;
  const isStaged = isMultiStageVehicle(vehicle);
  return { s, units, project, motor, options, vehicle, isStaged };
}

export function TradeStudyPanel() {
  const isStaged = useWS((s) => isMultiStageVehicle(s.design.vehicle));
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 thin-scroll" data-trade-study>
      {isStaged && (
        <div role="status" data-trade-staged-notice className="rounded-md px-3 py-2 text-[12px]" style={{ background: C.panel, border: `1px solid ${C.warn}`, color: C.warn }}>
          {MULTI_STAGE_TRADE_ERROR}
        </div>
      )}
      <div className="grid min-h-0 grid-cols-1 gap-3 xl:grid-cols-2 2xl:grid-cols-3">
        <SweepCard />
        <MotorFinderCard />
        <CompareCard />
      </div>
    </div>
  );
}

function Card({ title, children, sub }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 space-y-2 rounded-md p-3 text-[12px]" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
      <div><div className="text-[13px] font-medium">{title}</div><div className="text-[11px]" style={{ color: C.dim }}>{sub}</div></div>
      {children}
    </section>
  );
}

const PARAMS: SweepParam[] = ['ballastKg', 'finSpanM', 'finRootChordM', 'mainDeployM'];
const DEFAULT_RANGE: Record<SweepParam, [number, number]> = { ballastKg: [0, 1], finSpanM: [0.05, 0.2], finRootChordM: [0.08, 0.3], mainDeployM: [120, 400] };

function SweepCard() {
  const { s, units, project, motor, options, vehicle, isStaged } = useBase();
  const ts = useSessionStore((st) => st.tradeStudy);
  const setTS = useSessionStore((st) => st.setTradeStudy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const param = ts.param;
  const lo = ts.lo;
  const hi = ts.hi;
  const ballastTarget = ts.ballastTarget;
  const points = ts.points;
  const solved = ts.solved;
  const targetM = ts.targetApogeeM ?? Math.round(s.design.mission.targetApogeeM ?? 1500);
  const pKind = PARAM_KIND[param];
  const pUnit = paramUnit(param, units);
  const distUnit = units === 'imperial' ? 'ft' : 'm';
  const speedUnit = units === 'imperial' ? 'ft/s' : 'm/s';

  const ruleset = rulesetOf(project.workspace.ruleset, project.workspace.customRules);
  const targetOpts = useMemo(() => ballastTargetOptions(vehicle), [vehicle]);
  const current = paramValue(vehicle, options, param, ballastTarget);

  const pick = (p: SweepParam) => {
    setTS({ param: p, lo: DEFAULT_RANGE[p][0], hi: DEFAULT_RANGE[p][1], points: null, solved: null });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const apply = (value: number) => {
    if (param === 'mainDeployM') { s.setOptions({ mainDeployAltitudeAGL: value }, 'Apply main deploy altitude'); return; }
    const shown = show(value, pKind, units);
    useProjectStore.getState().commitStructural(
      `Apply ${SWEEP_LABELS[param].label.toLowerCase()} ${shown.text} ${shown.unit}`,
      (p) => ({ ...p, vehicle: applyParam(p.vehicle, {}, param, value, ballastTarget).vehicle }),
    );
  };

  const warnings = solved?.ok && solved.metrics ? solveWarnings(solved.metrics, ruleset) : [];

  return (
    <Card title="Sweep and solve" sub="One parameter across a range; each point is an engine flight + stability evaluation.">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">Parameter
          <SelectField ariaLabel="Sweep parameter" width={200} value={param} onChange={(v) => pick(v as SweepParam)} options={PARAMS.map((p) => ({ value: p, label: `${SWEEP_LABELS[p].label} (${paramUnit(p, units)})` }))} />
        </label>
        {param === 'ballastKg' && (
          <label className="flex flex-col gap-0.5">Ballast location
            <SelectField ariaLabel="Ballast target" width={190} value={targetOpts.some((o) => o.value === ballastTarget) ? ballastTarget : 'nose'} onChange={(v) => setTS({ ballastTarget: v, points: null, solved: null })} options={targetOpts} />
          </label>
        )}
        <label className="flex w-20 flex-col gap-0.5">From ({pUnit})
          <input aria-label="Sweep from" type="number" step="any" value={fmtNum(fromSI(lo, pKind, units), 3)} onChange={(e) => { if (Number.isFinite(e.target.valueAsNumber)) setTS({ lo: toSI(e.target.valueAsNumber, pKind, units) }); }} className="rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
        </label>
        <label className="flex w-20 flex-col gap-0.5">To ({pUnit})
          <input aria-label="Sweep to" type="number" step="any" value={fmtNum(fromSI(hi, pKind, units), 3)} onChange={(e) => { if (Number.isFinite(e.target.valueAsNumber)) setTS({ hi: toSI(e.target.valueAsNumber, pKind, units) }); }} className="rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
        </label>
        <Button small disabled={busy || !motor || !s.native || isStaged} onClick={() => void run(async () => setTS({ points: await sweep(BATCH, vehicle, motor!, options, param, linspace(lo, hi, 7), project.finShearModulusPa, ballastTarget) }))}>Sweep 7 points</Button>
      </div>
      <p style={{ color: C.dim }}>Current value: {show(current, pKind, units).text} {pUnit}.</p>
      {points && <SweepChart points={points} param={param} units={units} />}
      {points && (
        <div className="overflow-x-auto">
          <table aria-label="Sweep results" className="w-full text-left font-geist-mono text-[11px]">
            <thead>
              <tr style={{ color: C.dim }}>
                <th className="px-1.5 py-1 whitespace-nowrap">{pUnit}</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Apogee {distUnit}</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Margin</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Rail {speedUnit}</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Flutter %</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Drift {distUnit}</th>
              </tr>
            </thead>
            <tbody>{points.map((p) => (
              <tr key={p.x} style={{ borderTop: `1px solid ${C.line}` }}>
                <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{show(p.x, pKind, units, pKind === 'mass' ? 2 : 1).text}</td>
                {p.metrics ? (
                  <>
                    <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{show(p.metrics.apogeeM, 'dist', units, 0).text}</td>
                    <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{n1(p.metrics.marginCal, 2)}</td>
                    <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{show(p.metrics.railExitMps, 'speed', units, 1).text}</td>
                    <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{n1(p.metrics.flutterMarginPct, 0)}</td>
                    <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{show(p.metrics.driftM, 'dist', units, 0).text}</td>
                  </>
                ) : <td colSpan={5} className="px-1.5 py-1" style={{ color: C.bad }}>{p.error}</td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {param !== 'mainDeployM' && (
        <div className="flex flex-wrap items-end gap-2" style={{ borderTop: `1px solid ${C.line}`, paddingTop: 8 }}>
          <label className="flex w-28 flex-col gap-0.5">Target apogee ({distUnit})
            <input aria-label="Target apogee" type="number" value={fmtNum(fromSI(targetM, 'dist', units), 0)} onChange={(e) => { if (Number.isFinite(e.target.valueAsNumber)) setTS({ targetApogeeM: toSI(e.target.valueAsNumber, 'dist', units) }); }} className="rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
          </label>
          <Button small primary disabled={busy || !motor || !s.native || isStaged || !Number.isFinite(targetM)} onClick={() => void run(async () => setTS({ solved: await solveForApogee(BATCH, vehicle, motor!, options, param, targetM, lo, hi, 1, 30, project.finShearModulusPa, ballastTarget) }))}>Solve {SWEEP_LABELS[param].label.toLowerCase()} for target</Button>
        </div>
      )}
      {solved && (
        <div role="status" data-solve-result={solved.ok ? 'ok' : 'fail'} className="space-y-1" style={{ color: solved.ok ? C.ok : C.warn }}>
          {solved.ok && solved.metrics
            ? (
              <>
                <div>
                  {SWEEP_LABELS[param].label} {show(solved.value, pKind, units, 3).text} {pUnit} gives {show(solved.metrics.apogeeM, 'dist', units, 0).text} {distUnit} (margin {n1(solved.metrics.marginCal, 2)} cal). {solved.message}{' '}
                  <Button small onClick={() => apply(solved.value)}>Apply</Button>
                </div>
                {warnings.length > 0 && (
                  <ul data-solve-warnings className="list-disc pl-4 text-[11px]" style={{ color: C.warn }}>
                    {warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                )}
              </>
            )
            : solved.message}
        </div>
      )}
      {busy && <p role="status" style={{ color: C.muted }}>Running the engine…</p>}
      {error && <p role="alert" style={{ color: C.bad }}>{error}</p>}
    </Card>
  );
}

function SweepChart({ points, param, units }: { points: TradePoint[]; param: SweepParam; units: Units }) {
  const valid = points.filter((p): p is { x: number; metrics: DesignMetrics } => p.metrics !== null);
  if (valid.length < 2) return null;
  const W = 360, H = 148, PL = 48, PR = 14, PT = 16, PB = 22;
  const pKind = PARAM_KIND[param];
  const pUnit = paramUnit(param, units);
  const distUnit = units === 'imperial' ? 'ft' : 'm';
  const xs = valid.map((p) => p.x);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const xSpan = Math.max(1e-9, xMax - xMin);
  const sx = (x: number) => PL + ((x - xMin) / xSpan) * (W - PL - PR);

  const curve = (vals: number[]) => {
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const span = Math.max(1e-6, hi - lo);
    return valid.map((p, i) => {
      const y = H - PB - ((vals[i] - lo) / span) * (H - PT - PB);
      return `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)} ${y.toFixed(1)}`;
    }).join('');
  };

  const apogees = valid.map((p) => p.metrics.apogeeM);
  const margins = valid.map((p) => p.metrics.marginCal);
  const drifts = valid.map((p) => p.metrics.driftM);
  const apMin = Math.min(...apogees), apMax = Math.max(...apogees);
  const mMin = Math.min(...margins), mMax = Math.max(...margins);
  const dMin = Math.min(...drifts), dMax = Math.max(...drifts);

  return (
    <div className="space-y-1">
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Sweep chart of ${SWEEP_LABELS[param].label}`} data-sweep-chart>
        <line x1={PL} y1={H - PB} x2={W - PR} y2={H - PB} stroke={C.line} />
        <line x1={PL} y1={PT} x2={PL} y2={H - PB} stroke={C.line} />
        <text x={PL - 5} y={PT + 3} textAnchor="end" fill={C.s1} fontSize={8.5}>{show(apMax, 'dist', units, 0).text}</text>
        <text x={PL - 5} y={H - PB} textAnchor="end" fill={C.s1} fontSize={8.5}>{show(apMin, 'dist', units, 0).text} {distUnit}</text>
        <text x={PL} y={H - 6} fill={C.dim} fontSize={8.5}>{show(xMin, pKind, units, 2).text}</text>
        <text x={W - PR} y={H - 6} textAnchor="end" fill={C.dim} fontSize={8.5}>{show(xMax, pKind, units, 2).text} {pUnit}</text>
        <path d={curve(apogees)} fill="none" stroke={C.s1} strokeWidth={1.8} />
        <path d={curve(margins)} fill="none" stroke={C.ok} strokeWidth={1.2} strokeDasharray="3 2" />
        <path d={curve(drifts)} fill="none" stroke={C.s2} strokeWidth={1.2} strokeDasharray="2 2" />
        <text x={PL + 4} y={10} fill={C.dim} fontSize={8}>Each series normalized to its own min→max range</text>
      </svg>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-geist-mono text-[10.5px]" data-sweep-legend>
        <span style={{ color: C.s1 }}>— Apogee {show(apMin, 'dist', units, 0).text}→{show(apMax, 'dist', units, 0).text} {distUnit}</span>
        <span style={{ color: C.ok }}>-- Margin {n1(mMin, 2)}→{n1(mMax, 2)} cal</span>
        <span style={{ color: C.s2 }}>··· Drift {show(dMin, 'dist', units, 0).text}→{show(dMax, 'dist', units, 0).text} {distUnit}</span>
      </div>
    </div>
  );
}

function MotorFinderCard() {
  const { s, units, project, options, vehicle, isStaged } = useBase();
  const ts = useSessionStore((st) => st.tradeStudy);
  const setTS = useSessionStore((st) => st.setTradeStudy);
  const ruleset = rulesetOf(project.workspace.ruleset, project.workspace.customRules);
  const [targetM, setTargetM] = useState<number>(Math.round(s.design.mission.targetApogeeM ?? 1500));
  const [railMps, setRailMps] = useState<number>(ruleset.thresholds.railExitMinMps ?? 15.85);
  const [margin, setMargin] = useState<number>(ruleset.thresholds.marginMinCal ?? 1.5);
  const [busy, setBusy] = useState(false);
  const motors = useMemo(() => Object.values(s.design.motors as Record<string, MotorSpec>), [s.design.motors]);
  const rows = ts.motorRows;
  const distUnit = units === 'imperial' ? 'ft' : 'm';
  const speedUnit = units === 'imperial' ? 'ft/s' : 'm/s';

  return (
    <Card title="Motor trade-off finder" sub={`Ranks the ${motors.length} motors in this project's catalog against your targets.`}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex w-24 flex-col gap-0.5">Apogee ({distUnit})
          <input aria-label="Finder target apogee" type="number" value={fmtNum(fromSI(targetM, 'dist', units), 0)} onChange={(e) => { if (Number.isFinite(e.target.valueAsNumber)) setTargetM(toSI(e.target.valueAsNumber, 'dist', units)); }} className="rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
        </label>
        <label className="flex w-24 flex-col gap-0.5">Rail ≥ {speedUnit}
          <input aria-label="Finder rail exit" type="number" step="any" value={fmtNum(fromSI(railMps, 'speed', units), 1)} onChange={(e) => { if (Number.isFinite(e.target.valueAsNumber)) setRailMps(toSI(e.target.valueAsNumber, 'speed', units)); }} className="rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
        </label>
        <label className="flex w-24 flex-col gap-0.5">Margin ≥ cal
          <input aria-label="Finder margin" type="number" step="0.1" value={margin} onChange={(e) => setMargin(e.target.valueAsNumber)} className="rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
        </label>
        <Button small primary disabled={busy || !s.native || isStaged} onClick={() => { setBusy(true); void rankMotors(BATCH, vehicle, options, motors, { apogeeM: targetM, railExitMinMps: railMps, marginMinCal: margin }, project.finShearModulusPa).then((r) => setTS({ motorRows: r })).finally(() => setBusy(false)); }}>Rank motors</Button>
      </div>
      {busy && <p role="status" style={{ color: C.muted }}>Flying each motor…</p>}
      {rows && (
        <div className="overflow-x-auto">
          <table aria-label="Motor ranking" className="w-full text-left text-[11px]">
            <thead>
              <tr style={{ color: C.dim }}>
                <th className="px-1.5 py-1">Motor</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Apogee</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Rail</th>
                <th className="px-1.5 py-1 whitespace-nowrap">Margin</th>
                <th className="px-1.5 py-1" />
              </tr>
            </thead>
            <tbody>{rows.map((r) => (
              <tr key={r.motor.id} style={{ borderTop: `1px solid ${C.line}` }} data-motor-feasible={r.issues.length === 0}>
                <td className="px-1.5 py-1">{r.motor.designation}{r.issues.length > 0 && <div style={{ color: C.warn }}>{r.issues.join('; ')}</div>}</td>
                <td className="px-1.5 py-1 font-geist-mono tabular-nums whitespace-nowrap">{r.metrics ? `${show(r.metrics.apogeeM, 'dist', units, 0).text} ${distUnit}` : '—'}</td>
                <td className="px-1.5 py-1 font-geist-mono tabular-nums whitespace-nowrap">{r.metrics ? `${show(r.metrics.railExitMps, 'speed', units, 1).text} ${speedUnit}` : '—'}</td>
                <td className="px-1.5 py-1 font-geist-mono tabular-nums whitespace-nowrap">{r.metrics ? n1(r.metrics.marginCal, 2) : '—'}</td>
                <td className="px-1.5 py-1 whitespace-nowrap">{r.metrics && <Button small onClick={() => s.setMotor(r.motor.id)}>{s.design.motorId === r.motor.id ? 'Selected' : 'Use'}</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <Disclosure className="pt-1 text-[11px]" summary={<span style={{ color: C.muted }}>Add more motors from ThrustCurve.org ({motors.length} in catalog)</span>}>
        <div className="mt-2">
          <ThrustCurvePanel />
        </div>
      </Disclosure>
    </Card>
  );
}

async function variantOf(name: string, vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions, shearPa?: number): Promise<TradeVariant> {
  if (isMultiStageVehicle(vehicle)) throw new Error(MULTI_STAGE_TRADE_ERROR);
  const [flight, stability] = await Promise.all([simulateFlight(vehicle, motor, options), stabilityOfVehicle(vehicle)]);
  const disqualified = flightDisqualificationReason(flight);
  if (disqualified !== null) throw new Error(disqualified);
  const metrics = designMetrics(flight, stability, vehicle, motor, shearPa);
  const altitude = flight.telemetry.map((p): [number, number] => [p.time, p.position.z]);
  const velocity = flight.telemetry.map((p): [number, number] => [p.time, Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z)]);
  const mach = flight.telemetry.map((p): [number, number] => [p.time, p.mach]);
  return { name, vehicle, motor, options, metrics, altitude, velocity, mach };
}

function CompareCard() {
  const { s, units, project, motor, options, vehicle, isStaged } = useBase();
  const ts = useSessionStore((st) => st.tradeStudy);
  const setTS = useSessionStore((st) => st.setTradeStudy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const a = ts.variantA;
  const b = ts.variantB;
  const overlayMetric = ts.overlayMetric;
  const go = (fn: () => Promise<void>) => { setBusy(true); setError(null); void fn().catch((err) => setError(err instanceof Error ? err.message : String(err))).finally(() => setBusy(false)); };
  const rows = a && b ? compareMetrics(a.metrics, b.metrics) : [];
  return (
    <Card title="Design A vs B" sub="Pin the current design as A, edit it in Airframe or Motor, then return and compare.">
      <div className="flex flex-wrap gap-2">
        <Button small disabled={busy || !motor || !s.native || isStaged} onClick={() => go(async () => { const va = await variantOf(`A · ${vehicle.name} · ${motor!.designation}`, vehicle, motor!, options, project.finShearModulusPa); setTS({ variantA: va, variantB: null }); })}>Pin current as A</Button>
        <Button small primary disabled={busy || !a || !motor || !s.native || isStaged} onClick={() => go(async () => setTS({ variantB: await variantOf(`B · ${vehicle.name} · ${motor!.designation}`, vehicle, motor!, options, project.finShearModulusPa) }))}>Compare current as B</Button>
      </div>
      {a && <p style={{ color: C.dim }}>{a.name}{b ? ` vs ${b.name}` : ' pinned; edit the design, then compare.'}</p>}
      {a && b && (
        <div className="space-y-1.5">
          <Segmented
            ariaLabel="Overlay curve"
            value={overlayMetric}
            onChange={(v) => setTS({ overlayMetric: v as OverlayMetric })}
            options={[
              { value: 'altitude', label: 'Altitude' },
              { value: 'velocity', label: 'Velocity' },
              { value: 'mach', label: 'Mach' },
            ]}
          />
          <CurveOverlay a={a[overlayMetric]} b={b[overlayMetric]} metric={overlayMetric} units={units} />
        </div>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table aria-label="Variant deltas" className="w-full text-left font-geist-mono text-[11px]">
            <thead>
              <tr style={{ color: C.dim }}>
                <th className="px-1.5 py-1 font-sans">Quantity</th>
                <th className="px-1.5 py-1 whitespace-nowrap">A</th>
                <th className="px-1.5 py-1 whitespace-nowrap">B</th>
                <th className="px-1.5 py-1 whitespace-nowrap">B − A</th>
              </tr>
            </thead>
            <tbody>{rows.map((r) => {
              const kind = METRIC_KIND[r.key];
              const d = r.key === 'marginCal' || r.key === 'maxMach' ? 2 : r.key === 'apogeeM' || r.key === 'driftM' || r.key === 'flutterMarginPct' ? 0 : 1;
              const unitLabel = kind ? show(1, kind, units).unit : r.unit;
              const aText = kind ? show(r.a, kind, units, d).text : n1(r.a, d);
              const bText = kind ? show(r.b, kind, units, d).text : n1(r.b, d);
              const dVal = kind ? fromSI(r.delta, kind, units) : r.delta;
              return (
                <tr key={r.key} style={{ borderTop: `1px solid ${C.line}` }}>
                  <td className="px-1.5 py-1 font-sans">{r.label}{unitLabel ? ` (${unitLabel})` : ''}</td>
                  <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{aText}</td>
                  <td className="px-1.5 py-1 tabular-nums whitespace-nowrap">{bText}</td>
                  <td className="px-1.5 py-1 tabular-nums whitespace-nowrap" style={{ color: r.delta === 0 ? C.muted : C.fg }}>{dVal > 0 ? '+' : ''}{n1(dVal, d)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {busy && <p role="status" style={{ color: C.muted }}>Running the engine…</p>}
      {error && <p role="alert" style={{ color: C.bad }}>{error}</p>}
    </Card>
  );
}

function CurveOverlay({ a, b, metric, units }: { a: Array<[number, number]>; b: Array<[number, number]>; metric: OverlayMetric; units: Units }) {
  const W = 320, H = 140, P = 28;
  const all = [...a, ...b];
  const tMax = Math.max(1, ...all.map((p) => p[0]));
  const yMax = Math.max(metric === 'mach' ? 0.1 : 1, ...all.map((p) => p[1]));
  const path = (pts: Array<[number, number]>) => pts.map(([t, y], i) => `${i ? 'L' : 'M'}${(P + (t / tMax) * (W - P - 4)).toFixed(1)} ${(H - P - (y / yMax) * (H - P - 6)).toFixed(1)}`).join('');
  const topLabel = metric === 'altitude'
    ? `${show(yMax, 'dist', units, 0).text} ${units === 'imperial' ? 'ft' : 'm'}`
    : metric === 'velocity'
      ? `${show(yMax, 'speed', units, 0).text} ${units === 'imperial' ? 'ft/s' : 'm/s'}`
      : `M ${yMax.toFixed(2)}`;
  const aria = metric === 'altitude' ? 'Altitude of design A and B' : metric === 'velocity' ? 'Velocity of design A and B' : 'Mach of design A and B';
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria} data-compare-overlay={metric}>
      <line x1={P} y1={H - P} x2={W} y2={H - P} stroke={C.line} /><line x1={P} y1={0} x2={P} y2={H - P} stroke={C.line} />
      <text x={P + 2} y={10} fill={C.dim} fontSize={9}>{topLabel}</text><text x={W - 30} y={H - 10} fill={C.dim} fontSize={9}>{tMax.toFixed(0)} s</text>
      <path d={path(a)} fill="none" stroke={C.s1} strokeWidth={1.5} /><path d={path(b)} fill="none" stroke={C.s2} strokeWidth={1.5} strokeDasharray="4 2" />
      <text x={W - 70} y={14} fill={C.s1} fontSize={10}>— A</text><text x={W - 40} y={14} fill={C.s2} fontSize={10}>-- B</text>
    </svg>
  );
}
