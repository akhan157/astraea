/**
 * Trade study tab (collegiate 1.0 M3): one-parameter sweeps with a target
 * solver, the motor trade-off finder and a Design A vs B comparison. Every
 * number is a live engine evaluation of a hypothetical design; nothing here
 * changes the project until a result is applied (one undoable edit).
 */
import { useMemo, useState } from 'react';
import { useWS } from '../store';
import { useProjectStore } from '../../state/project';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { previewFlight, simulateFlight } from '../../tauri/bridge';
import { sixDofOptions, stabilityOfVehicle } from '../data/adapter';
import {
  applyParam, compareMetrics, evaluateDesign, linspace, paramValue, rankMotors, solveForApogee, sweep,
  SWEEP_LABELS, type DesignMetrics, type MotorRow, type SolveResult, type SweepParam, type TradeEngine, type TradePoint,
} from '../../application/tradeStudy';
import { rulesetOf } from '../../application/rulesets';
import type { RocketVehicle } from '../../core/types';
import type { MotorSpec } from '../../propulsion/motorDatabase';
import type { SixDofOptions } from '../../sim/sixDofSimulator';

const ENGINE: TradeEngine = { preview: (v, m, o) => previewFlight(v, m, o), stability: (v) => stabilityOfVehicle(v) };
const n1 = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');

function useBase() {
  const s = useWS();
  const project = useProjectStore((st) => st.project);
  const motor = s.motor();
  const options = sixDofOptions(s.design.options);
  return { s, project, motor, options, vehicle: s.design.vehicle };
}

export function TradeStudyPanel() {
  return (
    <div className="grid h-full min-h-0 gap-3 overflow-auto p-3 thin-scroll lg:grid-cols-3" data-trade-study>
      <SweepCard />
      <MotorFinderCard />
      <CompareCard />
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
  const { s, project, motor, options, vehicle } = useBase();
  const [param, setParam] = useState<SweepParam>('ballastKg');
  const [lo, setLo] = useState(DEFAULT_RANGE.ballastKg[0]);
  const [hi, setHi] = useState(DEFAULT_RANGE.ballastKg[1]);
  const [points, setPoints] = useState<TradePoint[] | null>(null);
  const [target, setTarget] = useState<number>(Math.round(s.design.mission.targetApogeeM ?? 1500));
  const [solved, setSolved] = useState<SolveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = paramValue(vehicle, options, param);
  const pick = (p: SweepParam) => { setParam(p); setLo(DEFAULT_RANGE[p][0]); setHi(DEFAULT_RANGE[p][1]); setPoints(null); setSolved(null); };
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); } };
  const apply = (value: number) => {
    if (param === 'mainDeployM') { s.setOptions({ mainDeployAltitudeAGL: value }, 'Apply main deploy altitude'); return; }
    useProjectStore.getState().commitStructural(`Apply ${SWEEP_LABELS[param].label.toLowerCase()} ${value.toFixed(3)}`, (p) => ({ ...p, vehicle: applyParam(p.vehicle, {}, param, value).vehicle }));
  };
  return (
    <Card title="Sweep and solve" sub="One parameter across a range; each point is an engine flight + stability evaluation.">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">Parameter
          <select aria-label="Sweep parameter" value={param} onChange={(e) => pick(e.target.value as SweepParam)} className="rounded p-1" style={{ background: C.sunken }}>
            {PARAMS.map((p) => <option key={p} value={p}>{SWEEP_LABELS[p].label} ({SWEEP_LABELS[p].unit})</option>)}
          </select>
        </label>
        <label className="flex w-20 flex-col gap-0.5">From<input aria-label="Sweep from" type="number" step="any" value={lo} onChange={(e) => setLo(e.target.valueAsNumber)} className="rounded p-1" style={{ background: C.sunken }} /></label>
        <label className="flex w-20 flex-col gap-0.5">To<input aria-label="Sweep to" type="number" step="any" value={hi} onChange={(e) => setHi(e.target.valueAsNumber)} className="rounded p-1" style={{ background: C.sunken }} /></label>
        <Button small disabled={busy || !motor || !s.native} onClick={() => void run(async () => setPoints(await sweep(ENGINE, vehicle, motor!, options, param, linspace(lo, hi, 7), project.finShearModulusPa)))}>Sweep 7 points</Button>
      </div>
      <p style={{ color: C.dim }}>Current value: {n1(current, 3)} {SWEEP_LABELS[param].unit}.</p>
      {points && (
        <table aria-label="Sweep results" className="w-full text-left font-geist-mono text-[11px]">
          <thead><tr style={{ color: C.dim }}><th>{SWEEP_LABELS[param].unit}</th><th>Apogee m</th><th>Margin</th><th>Rail m/s</th><th>Flutter %</th><th>Drift m</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.x} style={{ borderTop: `1px solid ${C.line}` }}><td>{n1(p.x, 3)}</td>{p.metrics ? <><td>{n1(p.metrics.apogeeM, 0)}</td><td>{n1(p.metrics.marginCal, 2)}</td><td>{n1(p.metrics.railExitMps)}</td><td>{n1(p.metrics.flutterMarginPct, 0)}</td><td>{n1(p.metrics.driftM, 0)}</td></> : <td colSpan={5} style={{ color: C.bad }}>{p.error}</td>}</tr>)}</tbody>
        </table>
      )}
      {param !== 'mainDeployM' && (
        <div className="flex flex-wrap items-end gap-2" style={{ borderTop: `1px solid ${C.line}`, paddingTop: 8 }}>
          <label className="flex w-28 flex-col gap-0.5">Target apogee (m)<input aria-label="Target apogee" type="number" value={target} onChange={(e) => setTarget(e.target.valueAsNumber)} className="rounded p-1" style={{ background: C.sunken }} /></label>
          <Button small primary disabled={busy || !motor || !s.native || !Number.isFinite(target)} onClick={() => void run(async () => setSolved(await solveForApogee(ENGINE, vehicle, motor!, options, param, target, lo, hi)))}>Solve {SWEEP_LABELS[param].label.toLowerCase()} for target</Button>
        </div>
      )}
      {solved && (
        <div role="status" data-solve-result={solved.ok ? 'ok' : 'fail'} style={{ color: solved.ok ? C.ok : C.warn }}>
          {solved.ok && solved.metrics
            ? <>{SWEEP_LABELS[param].label} {n1(solved.value, 3)} {SWEEP_LABELS[param].unit} gives {n1(solved.metrics.apogeeM, 0)} m (margin {n1(solved.metrics.marginCal, 2)} cal). {solved.message} <Button small onClick={() => apply(solved.value)}>Apply</Button></>
            : solved.message}
        </div>
      )}
      {busy && <p role="status" style={{ color: C.muted }}>Running the engine…</p>}
      {error && <p role="alert" style={{ color: C.bad }}>{error}</p>}
    </Card>
  );
}

function MotorFinderCard() {
  const { s, project, options, vehicle } = useBase();
  const ruleset = rulesetOf(project.workspace.ruleset, project.workspace.customRules);
  const [target, setTarget] = useState<number>(Math.round(s.design.mission.targetApogeeM ?? 1500));
  const [rail, setRail] = useState<number>(Number((ruleset.thresholds.railExitMinMps ?? 15.85).toFixed(1)));
  const [margin, setMargin] = useState<number>(ruleset.thresholds.marginMinCal ?? 1.5);
  const [rows, setRows] = useState<MotorRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const motors = useMemo(() => Object.values(s.design.motors as Record<string, MotorSpec>), [s.design.motors]);
  return (
    <Card title="Motor trade-off finder" sub={`Ranks the ${motors.length} motors in this project's catalog against your targets. Import more from ThrustCurve.org in Motor.`}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex w-24 flex-col gap-0.5">Apogee (m)<input aria-label="Finder target apogee" type="number" value={target} onChange={(e) => setTarget(e.target.valueAsNumber)} className="rounded p-1" style={{ background: C.sunken }} /></label>
        <label className="flex w-24 flex-col gap-0.5">Rail exit ≥ m/s<input aria-label="Finder rail exit" type="number" value={rail} onChange={(e) => setRail(e.target.valueAsNumber)} className="rounded p-1" style={{ background: C.sunken }} /></label>
        <label className="flex w-24 flex-col gap-0.5">Margin ≥ cal<input aria-label="Finder margin" type="number" step="0.1" value={margin} onChange={(e) => setMargin(e.target.valueAsNumber)} className="rounded p-1" style={{ background: C.sunken }} /></label>
        <Button small primary disabled={busy || !s.native} onClick={() => { setBusy(true); void rankMotors(ENGINE, vehicle, options, motors, { apogeeM: target, railExitMinMps: rail, marginMinCal: margin }, project.finShearModulusPa).then(setRows).finally(() => setBusy(false)); }}>Rank motors</Button>
      </div>
      {busy && <p role="status" style={{ color: C.muted }}>Flying each motor…</p>}
      {rows && (
        <table aria-label="Motor ranking" className="w-full text-left text-[11px]">
          <thead><tr style={{ color: C.dim }}><th>Motor</th><th>Apogee</th><th>Rail</th><th>Margin</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.motor.id} style={{ borderTop: `1px solid ${C.line}` }} data-motor-feasible={r.issues.length === 0}>
              <td>{r.motor.designation}{r.issues.length > 0 && <div style={{ color: C.warn }}>{r.issues.join('; ')}</div>}</td>
              <td className="font-geist-mono">{r.metrics ? `${n1(r.metrics.apogeeM, 0)} m` : '—'}</td>
              <td className="font-geist-mono">{r.metrics ? n1(r.metrics.railExitMps) : '—'}</td>
              <td className="font-geist-mono">{r.metrics ? n1(r.metrics.marginCal, 2) : '—'}</td>
              <td>{r.metrics && <Button small onClick={() => s.setMotor(r.motor.id)}>{s.design.motorId === r.motor.id ? 'Selected' : 'Use'}</Button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

interface Variant { name: string; vehicle: RocketVehicle; motor: MotorSpec; options: SixDofOptions; metrics: DesignMetrics; altitude: Array<[number, number]> }

async function variantOf(name: string, vehicle: RocketVehicle, motor: MotorSpec, options: SixDofOptions, shearPa?: number): Promise<Variant> {
  const [metrics, flight] = await Promise.all([evaluateDesign(ENGINE, vehicle, motor, options, shearPa), simulateFlight(vehicle, motor, options)]);
  const altitude = flight.telemetry.map((p): [number, number] => [p.time, p.position.z]);
  return { name, vehicle, motor, options, metrics, altitude };
}

function CompareCard() {
  const { s, project, motor, options, vehicle } = useBase();
  const [a, setA] = useState<Variant | null>(null);
  const [b, setB] = useState<Variant | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = (fn: () => Promise<void>) => { setBusy(true); setError(null); void fn().catch((err) => setError(err instanceof Error ? err.message : String(err))).finally(() => setBusy(false)); };
  const rows = a && b ? compareMetrics(a.metrics, b.metrics) : [];
  return (
    <Card title="Design A vs B" sub="Pin the current design as A, edit it, then compare: overlaid altitude and one delta table.">
      <div className="flex flex-wrap gap-2">
        <Button small disabled={busy || !motor || !s.native} onClick={() => go(async () => { setA(await variantOf(`A · ${vehicle.name} · ${motor!.designation}`, vehicle, motor!, options, project.finShearModulusPa)); setB(null); })}>Pin current as A</Button>
        <Button small primary disabled={busy || !a || !motor || !s.native} onClick={() => go(async () => setB(await variantOf(`B · ${vehicle.name} · ${motor!.designation}`, vehicle, motor!, options, project.finShearModulusPa)))}>Compare current as B</Button>
      </div>
      {a && <p style={{ color: C.dim }}>{a.name}{b ? ` vs ${b.name}` : ' pinned; edit the design, then compare.'}</p>}
      {a && b && <AltitudeOverlay a={a.altitude} b={b.altitude} />}
      {rows.length > 0 && (
        <table aria-label="Variant deltas" className="w-full text-left font-geist-mono text-[11px]">
          <thead><tr style={{ color: C.dim }}><th className="font-sans">Quantity</th><th>A</th><th>B</th><th>B − A</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.key} style={{ borderTop: `1px solid ${C.line}` }}><td className="font-sans">{r.label}{r.unit ? ` (${r.unit})` : ''}</td><td>{n1(r.a, r.unit === 'cal' || r.unit === '' ? 2 : 1)}</td><td>{n1(r.b, r.unit === 'cal' || r.unit === '' ? 2 : 1)}</td><td style={{ color: r.delta === 0 ? C.muted : C.fg }}>{r.delta > 0 ? '+' : ''}{n1(r.delta, r.unit === 'cal' || r.unit === '' ? 2 : 1)}</td></tr>)}</tbody>
        </table>
      )}
      {busy && <p role="status" style={{ color: C.muted }}>Running the engine…</p>}
      {error && <p role="alert" style={{ color: C.bad }}>{error}</p>}
    </Card>
  );
}

function AltitudeOverlay({ a, b }: { a: Array<[number, number]>; b: Array<[number, number]> }) {
  const W = 320, H = 140, P = 24;
  const all = [...a, ...b];
  const tMax = Math.max(1, ...all.map((p) => p[0]));
  const zMax = Math.max(1, ...all.map((p) => p[1]));
  const path = (pts: Array<[number, number]>) => pts.map(([t, z], i) => `${i ? 'L' : 'M'}${(P + (t / tMax) * (W - P - 4)).toFixed(1)} ${(H - P - (z / zMax) * (H - P - 6)).toFixed(1)}`).join('');
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Altitude of design A and B">
      <line x1={P} y1={H - P} x2={W} y2={H - P} stroke={C.line} /><line x1={P} y1={0} x2={P} y2={H - P} stroke={C.line} />
      <text x={P + 2} y={10} fill={C.dim} fontSize={9}>{zMax.toFixed(0)} m</text><text x={W - 30} y={H - 10} fill={C.dim} fontSize={9}>{tMax.toFixed(0)} s</text>
      <path d={path(a)} fill="none" stroke={C.s1} strokeWidth={1.5} /><path d={path(b)} fill="none" stroke={C.s2} strokeWidth={1.5} strokeDasharray="4 2" />
      <text x={W - 70} y={14} fill={C.s1} fontSize={10}>— A</text><text x={W - 40} y={14} fill={C.s2} fontSize={10}>-- B</text>
    </svg>
  );
}
