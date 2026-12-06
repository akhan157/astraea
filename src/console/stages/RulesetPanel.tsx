/**
 * Verify: competition ruleset checks, per-section recovery energy and the
 * exportable PDR/FRR verification summary. Display-only: nothing here is an
 * engine input or enters a run key.
 */
import { useMemo } from 'react';
import { Download } from 'lucide-react';
import { useWS, consoleActions, currentRunKey } from '../store';
import { stableStringify } from '../../application/caseResolver';
import { useFreshness, useLiftoffStability, useStability } from '../hooks';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { C } from '../kit/theme';
import { Button, SelectField } from '../kit/Fields';
import { Checkbox } from '../kit/Controls';
import { RULESETS, evaluateRuleset, recoverySections, rulesetOf, type RuleCheck, type RulesetId } from '../../application/rulesets';
import { verificationReportHtml, verificationReportMarkdown, type ReportInputs } from '../../application/verificationReport';
import { apogeeBand, landingSpeedBand, padContainment } from '../../application/dispersionStats';
import { calibratedApogeeInterval, expectedErrorLine } from '../data/expectedError';
import { downloadText, projectFileName } from '../../io/files';
import { flightWindSource, flightWindTable } from '../../application/flightWind';
import type { Dispersion } from '../data/contract';

const STATUS_COLOR: Record<RuleCheck['status'], string> = { pass: C.ok, fail: C.bad, unknown: C.unknown, info: C.muted };
const FTLBF = 1.3558179483;

export function useVerificationData() {
  const s = useWS();
  const workspace = useProjectStore((st) => st.project.workspace);
  const snapshots = useProjectStore((st) => st.project.snapshots);
  const liftoff = useLiftoffStability();
  const stab = useStability();
  const ensemble = useAnalysisStore((st) => st.completed.ensemble);
  const fresh = useFreshness('verify');
  // A run or ensemble from an earlier design is never shown or exported as current.
  const runStale = s.committed?.run !== undefined && fresh.state === 'stale';
  const run = runStale ? undefined : s.committed?.run;
  const ensembleKey = `${currentRunKey() ?? 'invalid'}|ensemble:${stableStringify(workspace.ensemble)}`;
  const ensembleStale = ensemble !== null && ensemble.inputKey !== ensembleKey;
  const motor = s.motor();
  const ruleset = rulesetOf(workspace.ruleset, workspace.customRules);
  const joins = useMemo(() => new Set(workspace.sectionJoins ?? []), [workspace.sectionJoins]);
  const parts = (stab?.rows ?? []).map((r) => ({ id: r.partId, name: r.name, type: s.design.vehicle.components.find((c) => c.id === r.partId)?.type ?? r.type, mass: Number.isFinite(r.mass.value) ? r.mass.value : 0 }));
  const mountComp = s.design.vehicle.components.find((c) => c.type === 'bodytube' && c.isMotorMount)
    ?? s.design.vehicle.components.find((c) => c.type === 'internal' && c.part === 'innertube' && c.isMotorMount);
  const mountId = mountComp?.id;
  const landing = run?.summary.landingSpeed.value;
  const sections = recoverySections(parts, joins, motor?.dryMass ?? 0, mountId, landing);
  const maxSectionEnergy = sections.length > 0 && sections.every((x) => x.energyJ !== null) ? Math.max(...sections.map((x) => x.energyJ!)) : undefined;
  const summary = run?.summary;
  const descent = summary ? summary.flightTime.value - summary.apogeeTime.value : undefined;
  const checks = evaluateRuleset(ruleset, {
    railExitMps: summary?.railExitSpeed.value,
    marginAtRailExitCal: liftoff?.margin.value,
    driftM: summary?.drift.value,
    descentTimeS: descent,
    landingSpeedMps: landing,
    maxSectionEnergyJ: maxSectionEnergy,
    apogeeM: summary?.apogee.value,
  });
  const dispersion = ensembleStale ? undefined : (ensemble?.payload as { dispersion?: Dispersion } | undefined)?.dispersion;
  return { s, workspace, snapshots, liftoff, stab, run, motor, ruleset, joins, sections, checks, dispersion, runStale, ensembleStale };
}

export function buildReportInputs(d: ReturnType<typeof useVerificationData>): ReportInputs {
  const { s, workspace, snapshots, liftoff, stab, run, motor, ruleset, sections, checks, dispersion } = d;
  const table = flightWindTable(workspace, snapshots);
  const eligible = dispersion?.eligibleEndpoints?.map((e) => e.point) ?? [];
  const pad = padContainment(eligible, workspace.waiverRadiusM);
  const ens = workspace.ensemble;
  return {
    vehicleName: s.design.vehicle.name,
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    generatedAt: new Date().toISOString(),
    motor: motor ? `${motor.designation} (${motor.manufacturer})` : 'none',
    ruleset, checks, sections,
    vehicle: {
      lengthM: stab?.length, diameterM: stab?.refDiameter,
      liftoffMassKg: stab ? stab.totalMass.value + (motor?.totalMass ?? 0) : undefined,
      cgM: liftoff?.loadedCg.value, cpM: stab?.cp.value, marginCal: liftoff?.margin.value,
    },
    ...(run ? { flight: {
      apogeeM: run.summary.apogee.value, apogeeTimeS: run.summary.apogeeTime.value, maxSpeedMps: run.summary.maxSpeed.value,
      maxMach: run.summary.maxMach.value, railExitMps: run.summary.railExitSpeed.value, landingSpeedMps: run.summary.landingSpeed.value,
      driftM: run.summary.drift.value, flightTimeS: run.summary.flightTime.value, validity: run.summary.validity,
    } } : {}),
    ...(dispersion?.runs ? { dispersion: {
      runs: dispersion.runs.length,
      apogee: apogeeBand(dispersion.runs) ?? undefined,
      landingSpeed: landingSpeedBand(dispersion.runs) ?? undefined,
      pad: pad ?? undefined,
      waiverRadiusM: workspace.waiverRadiusM,
      insideFraction: pad?.fraction,
      sigmas: Object.fromEntries(Object.entries(ens).filter(([k, v]) => k.endsWith('Sigma') || k.endsWith('SigmaM') ? typeof v === 'number' && v > 0 : false)) as Record<string, number>,
    } } : {}),
    windModel: table ? `layered ${flightWindSource(snapshots)} profile, ${table.length} layers` : `surface ${s.design.options.windSpeedSurface} m/s from ${s.design.options.windAzimuthDeg}° with power-law shear`,
    uncertaintyLine: run ? [expectedErrorLine(run), calibratedApogeeInterval(run)?.text].filter(Boolean).join('; ') : undefined,
    provenance: { inputKey: run?.inputKey, engine: run?.engineIdentity ? `${run.engineIdentity.kind}${run.engineIdentity.sha256 ? ` sha256 ${run.engineIdentity.sha256.slice(0, 16)}…` : ''}` : undefined, runAt: run ? new Date(run.at).toISOString() : undefined },
  };
}

export function RulesetPanel() {
  const d = useVerificationData();
  const { workspace, ruleset, checks, sections, run } = d;
  const setRuleset = (id: RulesetId) => consoleActions.setWorkspace({ ruleset: id }, `Ruleset: ${id}`);
  const toggleJoin = (id: string, on: boolean) => {
    const next = new Set(workspace.sectionJoins ?? []);
    if (on) next.add(id); else next.delete(id);
    consoleActions.setWorkspace({ sectionJoins: [...next] }, on ? 'Join section' : 'Split section');
  };
  const exportReport = (kind: 'html' | 'md') => {
    const inputs = buildReportInputs(d);
    const base = projectFileName(inputs.vehicleName).replace(/\.astraea\.json$/, '');
    if (kind === 'html') downloadText(`${base}-verification.html`, verificationReportHtml(inputs), 'text/html');
    else downloadText(`${base}-verification.md`, verificationReportMarkdown(inputs), 'text/markdown');
  };
  const tubes = d.s.design.vehicle.components.filter((c) => c.type === 'bodytube');
  return (
    <section data-ruleset-panel className="space-y-3 rounded-md p-3" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium">Requirements</span>
        <SelectField ariaLabel="Ruleset" width={240} value={workspace.ruleset ?? 'generic'} onChange={(v) => setRuleset(v as RulesetId)}
          options={[...Object.values(RULESETS).map((r) => ({ value: r.id, label: r.label })), { value: 'custom', label: 'Custom' }]} />
        <span className="ml-auto flex gap-2">
          <Button small onClick={() => exportReport('html')}><Download size={11} /> PDR/FRR summary (HTML)</Button>
          <Button small onClick={() => exportReport('md')}><Download size={11} /> Markdown</Button>
        </span>
      </div>
      <p className="text-[11px]" style={{ color: C.dim }}>{ruleset.source}. Confirm every threshold against your own year&apos;s handbook: rules change. Margin is the live value at liftoff with the motor loaded.</p>
      {d.runStale && <p role="status" data-ruleset-stale style={{ color: C.changed }}>The committed run is from an earlier design, so flight checks show “needs a run” and the summary leaves its results out. Run again to check this design.</p>}
      {d.ensembleStale && <p role="status" style={{ color: C.changed }}>The last Monte Carlo is from earlier inputs; the summary leaves its dispersion out until you rerun it.</p>}
      {ruleset.id === 'custom' && <CustomRules />}
      <table className="w-full text-left text-[12px]" aria-label="Ruleset checks">
        <thead><tr style={{ color: C.dim }}><th className="py-1">Check</th><th>Value</th><th>Threshold</th><th>Status</th></tr></thead>
        <tbody>{checks.map((c) => (
          <tr key={c.id} title={c.citation} style={{ borderTop: `1px solid ${C.line}` }}>
            <td className="py-1">{c.label}</td>
            <td className="font-geist-mono">{c.value === null ? '—' : `${c.value.toFixed(c.unit === 'cal' ? 2 : 1)} ${c.unit}`}</td>
            <td className="font-geist-mono">{c.threshold}</td>
            <td data-check-status={c.status} style={{ color: STATUS_COLOR[c.status] }}>{c.status === 'unknown' && !run && c.id !== 'marginMinCal' && c.id !== 'marginMaxCal' ? 'needs a run' : c.status}</td>
          </tr>
        ))}</tbody>
      </table>
      {sections.length > 0 && (
        <div>
          <div className="mb-1 text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>Recovery sections · landing energy</div>
          <table className="w-full text-left text-[12px]" aria-label="Recovery sections">
            <thead><tr style={{ color: C.dim }}><th className="py-1">Section (starts at)</th><th>Mass</th><th>Energy</th></tr></thead>
            <tbody>{sections.map((x) => (
              <tr key={x.ids[0]} style={{ borderTop: `1px solid ${C.line}` }}>
                <td className="py-1">{x.name} <span style={{ color: C.dim }}>({x.ids.length} parts)</span></td>
                <td className="font-geist-mono">{x.massKg.toFixed(3)} kg</td>
                <td className="font-geist-mono" style={{ color: ruleset.thresholds.sectionEnergyMaxJ !== undefined && x.energyJ !== null && x.energyJ > ruleset.thresholds.sectionEnergyMaxJ ? C.bad : undefined }}>{x.energyJ === null ? '—' : `${x.energyJ.toFixed(1)} J · ${(x.energyJ / FTLBF).toFixed(1)} ft-lbf`}</td>
              </tr>
            ))}</tbody>
          </table>
          {tubes.length > 1 && (
            <div className="mt-1 flex flex-wrap gap-3 text-[11px]" style={{ color: C.muted }}>
              <span>Coupled to the section ahead:</span>
              {tubes.slice(tubes[0] === d.s.design.vehicle.components[0] ? 1 : 0).map((t) => (
                <Checkbox key={t.id} ariaLabel={`Join ${t.name} to the section ahead`} checked={d.joins.has(t.id)} onChange={(on) => toggleJoin(t.id, on)}>{t.name}</Checkbox>
              ))}
            </div>
          )}
          <p className="mt-1 text-[11px]" style={{ color: C.dim }}>Each nose cone and body tube starts a section unless coupled. Sections share the nominal landing speed; the spent motor case counts with its mount.</p>
        </div>
      )}
    </section>
  );
}

function CustomRules() {
  const custom = useProjectStore((st) => st.project.workspace.customRules) ?? {};
  const fields: Array<[keyof typeof custom, string]> = [
    ['railExitMinMps', 'Rail exit ≥ (m/s)'], ['marginMinCal', 'Margin ≥ (cal)'], ['marginMaxCal', 'Margin ≤ (cal)'], ['driftMaxM', 'Drift ≤ (m)'],
    ['descentTimeMaxS', 'Descent ≤ (s)'], ['landingSpeedMaxMps', 'Landing ≤ (m/s)'], ['sectionEnergyMaxJ', 'Section energy ≤ (J)'],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 text-[11px] md:grid-cols-4">
      {fields.map(([k, label]) => (
        <label key={k} className="flex flex-col gap-0.5">{label}
          <input aria-label={`Custom ${label}`} type="number" min={0} value={custom[k] ?? ''} placeholder="not checked" onChange={(e) => {
            const v = e.target.valueAsNumber;
            const { [k]: _drop, ...rest } = custom;
            consoleActions.setWorkspace({ customRules: Number.isFinite(v) && v >= 0 ? { ...rest, [k]: v } : rest }, `Custom rule ${String(k)}`);
          }} className="rounded p-1" style={{ background: C.sunken }} />
        </label>
      ))}
    </div>
  );
}
