/**
 * Verify: competition ruleset checks, per-section recovery energy and the
 * exportable PDR/FRR verification summary. Display-only: nothing here is an
 * engine input or enters a run key.
 */
import { Fragment, useMemo } from 'react';
import { Download } from 'lucide-react';
import { useWS, consoleActions, currentRunKey, PRESETS, presetKeyOf } from '../store';
import { stableStringify } from '../../application/caseResolver';
import { useFreshness, useLiftoffStability, useStability, useUnits } from '../hooks';
import { useGates } from '../gates';
import { combineChecks, countVerdict, overallVerdict, qualifyGates, qualifyRuleChecks, type QualifiedRuleCheck } from '../../application/verificationVerdict';
import { kindOf, show, toSI, type Kind } from '../kit/units';
import type { Units } from '../../state/session';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { C } from '../kit/theme';
import { Button, SelectField } from '../kit/Fields';
import { Checkbox } from '../kit/Controls';
import { InfoPopover } from '../kit/InfoPopover';
import { RULESETS, evaluateRuleset, recoverySections, rulesetOf, type RecoverySection, type RuleCheck, type Ruleset, type RulesetId } from '../../application/rulesets';
import { verificationReportHtml, verificationReportMarkdown, type ReportInputs, type ReportSection } from '../../application/verificationReport';
import { apogeeBand, descentRateBand, landingSpeedBand, padContainment } from '../../application/dispersionStats';
import { calibratedApogeeInterval, expectedErrorLine } from '../data/expectedError';
import { downloadText, projectFileName } from '../../io/files';
import { flightWindSource, flightWindTable } from '../../application/flightWind';
import { boosterLandingAvailability, landingAvailability } from '../../application/flightLanding';
import { ENGINEERING_SIGMA_KEYS, VECTOR_WIND_SIGMA_KEYS } from '../../application/workspace';
import { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import type { Dispersion } from '../data/contract';
import type { RocketVehicle } from '../../core/types';

export const EMPIRICAL_MACH_LIMIT = DEV_EMPIRICAL_MACH_MAX;

export function transonicModelLabel(vehicle: Pick<RocketVehicle, 'transonicBoattailModel'>): string {
  return vehicle.transonicBoattailModel === 'classic_oracle' ? 'Classic parity' : 'Astraea 1.1 RANS-calibrated';
}

export const RULESET_SHORT_LABELS: Readonly<Record<RulesetId, string>> = {
  generic: 'Generic',
  'nasa-sl': 'NASA SL',
  'irec-10k': 'IREC 10k',
  'irec-30k': 'IREC 30k',
  'tripoli-l1': 'Tripoli L1',
  'tripoli-l2': 'Tripoli L2',
  'tripoli-l3': 'Tripoli L3',
  custom: 'Custom',
};

export interface RulesetCheckSummary {
  shortLabel: string;
  pass: number;
  fail: number;
  caution: number;
  unknown: number;
  needsRun: number;
  info: number;
  text: string;
  tone: 'ok' | 'bad' | 'warn' | 'muted';
}

/**
 * Counts for the ruleset pill. Pass qualified checks (`qualifyRuleChecks`) so
 * the pill agrees with the scorecard rows: a pass from an invalid run reads
 * unknown and a flight rule without a current run reads pending.
 */
export function summarizeRulesetChecks(ruleset: Pick<Ruleset, 'id' | 'label'>, checks: readonly Pick<QualifiedRuleCheck, 'status'>[]): RulesetCheckSummary {
  let pass = 0, fail = 0, caution = 0, unknown = 0, needsRun = 0, info = 0;
  for (const c of checks) {
    if (c.status === 'pass') pass++;
    else if (c.status === 'fail') fail++;
    else if (c.status === 'caution') caution++;
    else if (c.status === 'unknown') unknown++;
    else if (c.status === 'needs-run') needsRun++;
    else info++;
  }
  const shortLabel = RULESET_SHORT_LABELS[ruleset.id] ?? ruleset.label;
  const parts: string[] = [];
  if (pass > 0 || (fail === 0 && caution === 0 && unknown === 0 && needsRun === 0)) parts.push(`${pass} pass`);
  if (fail > 0) parts.push(`${fail} fail`);
  if (caution > 0) parts.push(`${caution} caution`);
  if (unknown > 0) parts.push(`${unknown} unknown`);
  if (needsRun > 0) parts.push(`${needsRun} pending`);
  const text = checks.length === 0 ? `${shortLabel}: no rules` : `${shortLabel}: ${parts.join(' · ')}`;
  const tone: RulesetCheckSummary['tone'] = fail > 0 ? 'bad' : caution > 0 || unknown > 0 ? 'warn' : pass > 0 && needsRun === 0 ? 'ok' : 'muted';
  return { shortLabel, pass, fail, caution, unknown, needsRun, info, text, tone };
}

export function RulesetSummaryPill({ ruleset, checks }: { ruleset: Pick<Ruleset, 'id' | 'label'>; checks: readonly Pick<QualifiedRuleCheck, 'status'>[] }) {
  const sum = summarizeRulesetChecks(ruleset, checks);
  const color = sum.tone === 'bad' ? C.bad : sum.tone === 'warn' ? C.warn : sum.tone === 'ok' ? C.ok : C.muted;
  const detail = sum.text.includes(': ') ? sum.text.slice(sum.text.indexOf(': ') + 2) : sum.text;
  return (
    <span
      data-ruleset-summary={sum.tone}
      aria-label={`Ruleset only · ${ruleset.label}: ${detail}`}
      className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap"
      style={{
        color,
        border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`,
        background: `color-mix(in srgb, ${color} 8%, transparent)`,
      }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} aria-hidden="true" />
      Ruleset only · {sum.text}
    </span>
  );
}

export const STATUS_COLOR: Record<QualifiedRuleCheck['status'], string> = { pass: C.ok, fail: C.bad, caution: C.warn, unknown: C.unknown, info: C.muted, 'needs-run': C.unknown };

export interface StageSectionGroup {
  stageLabel: string;
  landingSpeedMps: number | undefined;
  landingUnavailableReason?: string;
  sections: ReportSection[];
}

export function formatCheckValue(v: number, unit: RuleCheck['unit'], units: Units): string {
  const k = kindOf(unit);
  const digits = unit === 'cal' ? 2 : unit === 'm' ? 0 : unit === 'J' && units === 'imperial' ? 0 : 1;
  const s = show(v, k, units, digits);
  return `${s.text} ${s.unit}`;
}

export function formatCheckThreshold(c: Pick<RuleCheck, 'unit' | 'min' | 'max' | 'threshold'>, units: Units): string {
  const k = kindOf(c.unit);
  const sample = c.max ?? c.min;
  const needsHundredths = c.unit === 'm/s' && units === 'metric' && sample !== undefined && Math.abs(sample * 10 - Math.round(sample * 10)) > 1e-6;
  const digits = c.unit === 'cal' || needsHundredths ? 2 : c.unit === 'm' ? 0 : c.unit === 'J' || (c.unit === 'm/s' && units === 'imperial') ? 0 : 1;
  if (c.min !== undefined && c.max !== undefined) {
    const lo = show(c.min, k, units, digits);
    const hi = show(c.max, k, units, digits);
    return `${lo.text}–${hi.text} ${hi.unit}`;
  }
  if (c.min !== undefined) {
    const lo = show(c.min, k, units, digits);
    return `≥ ${lo.text} ${lo.unit}`;
  }
  if (c.max !== undefined) {
    const hi = show(c.max, k, units, digits);
    return `≤ ${hi.text} ${hi.unit}`;
  }
  return c.threshold;
}

export function useVerificationData() {
  const s = useWS();
  const workspace = useProjectStore((st) => st.project.workspace);
  const snapshots = useProjectStore((st) => st.project.snapshots);
  const liftoff = useLiftoffStability();
  const stab = useStability();
  const ensemble = useAnalysisStore((st) => st.completed.ensemble);
  const runPending = useAnalysisStore((st) => st.records.flight?.status === 'running');
  const fresh = useFreshness('verify');
  const gates = useGates();
  // A run or ensemble from an earlier design is never shown or exported as
  // current. A pending or failed rerun does not make the previous run current:
  // it is used only when no input changed and its key matches these inputs.
  const committedRun = s.committed?.run;
  const liveKey = currentRunKey();
  const runStale = committedRun !== undefined
    && (fresh.state === 'stale' || fresh.reasons.length > 0 || liveKey === null || committedRun.inputKey !== liveKey);
  const run = runStale ? undefined : committedRun;
  const ensembleKey = `${currentRunKey() ?? 'invalid'}|ensemble:${stableStringify(workspace.ensemble)}`;
  const ensembleStale = ensemble !== null && ensemble.inputKey !== ensembleKey;
  const motor = s.motor();
  const ruleset = rulesetOf(workspace.ruleset, workspace.customRules);
  const joins = useMemo(() => new Set(workspace.sectionJoins ?? []), [workspace.sectionJoins]);
  const parts = (stab?.rows ?? []).map((r) => ({ id: r.partId, name: r.name, type: s.design.vehicle.components.find((c) => c.id === r.partId)?.type ?? r.type, mass: Number.isFinite(r.mass.value) ? r.mass.value : 0 }));
  const findMountIn = (ids?: ReadonlySet<string>): string | undefined => {
    const inStage = ids ? s.design.vehicle.components.filter((c) => ids.has(c.id)) : s.design.vehicle.components;
    const mountComp = inStage.find((c) => c.type === 'bodytube' && c.isMotorMount)
      ?? inStage.find((c) => c.type === 'internal' && c.part === 'innertube' && c.isMotorMount);
    return mountComp?.id;
  };
  const landingAvail = run ? landingAvailability(run) : null;
  const boosterAvail = run ? boosterLandingAvailability(run.boosterTrajectory) : null;
  const landing = landingAvail?.available ? run?.summary.landingSpeed.value : undefined;
  // Section energy uses total speed; landing limits are judged on the descent rate.
  const descentRate = landingAvail?.available ? (run?.summary.descentRate ?? run?.summary.landingSpeed)?.value : undefined;
  const boosterLanding = boosterAvail?.available ? run?.boosterTrajectory?.landingVelocity : undefined;
  const stages = s.design.vehicle.staging?.stages;
  const isStaged = stages !== undefined && stages.length > 1;
  const stageSectionGroups: StageSectionGroup[] = [];
  let sections: ReportSection[] = [];
  if (isStaged && parts.length > 0) {
    const totalStages = stages.length;
    stages.forEach((st, idx) => {
      const stageNum = totalStages - idx;
      const isTop = idx === 0;
      const isBottom = idx === totalStages - 1;
      const stageLabel = isTop ? `Sustainer S${stageNum}` : `Booster S${stageNum}`;
      const idSet = new Set(st.componentIds);
      const stageParts = parts.filter((p) => idSet.has(p.id));
      const stageMotorDry = isBottom ? (motor?.dryMass ?? 0) : (st.motor?.dryMass ?? 0);
      const stageLanding = isTop ? landing : isBottom ? boosterLanding : undefined;
      const landingUnavailableReason = !run
        ? undefined
        : isTop
          ? (landingAvail && !landingAvail.available ? landingAvail.reason : undefined)
          : isBottom
            ? (boosterAvail && !boosterAvail.available ? boosterAvail.reason : undefined)
            : 'intermediate stage landing speed not modeled';
      const stageSecs: ReportSection[] = recoverySections(stageParts, joins, stageMotorDry, findMountIn(idSet), stageLanding)
        .map((sec: RecoverySection) => ({ ...sec, stageLabel }));
      if (stageSecs.length > 0) {
        stageSectionGroups.push({ stageLabel, landingSpeedMps: stageLanding, landingUnavailableReason, sections: stageSecs });
        sections.push(...stageSecs);
      }
    });
  } else {
    const mountId = findMountIn();
    sections = recoverySections(parts, joins, motor?.dryMass ?? 0, mountId, landing);
    if (sections.length > 0) {
      stageSectionGroups.push({
        stageLabel: '',
        landingSpeedMps: landing,
        landingUnavailableReason: run && landingAvail && !landingAvail.available ? landingAvail.reason : undefined,
        sections,
      });
    }
  }
  const finiteEnergies = sections.map((x) => x.energyJ).filter((v): v is number => v !== null && Number.isFinite(v));
  const maxSectionEnergy = finiteEnergies.length > 0 && finiteEnergies.length === sections.length
    ? Math.max(...finiteEnergies)
    : undefined;
  const summary = run?.summary;
  const drift = landingAvail?.available ? summary?.drift.value : undefined;
  const descent = landingAvail?.available && summary ? summary.flightTime.value - summary.apogeeTime.value : undefined;
  const checks = evaluateRuleset(ruleset, {
    railExitMps: summary?.railExitSpeed.value,
    marginAtRailExitCal: liftoff?.margin.value,
    driftM: drift,
    descentTimeS: descent,
    landingSpeedMps: descentRate,
    maxSectionEnergyJ: maxSectionEnergy,
    apogeeM: summary?.apogee.value,
  });
  const ensembleInputs = ensembleStale || ensemble?.runInputs?.version === 3 ? undefined : ensemble?.runInputs?.ensemble;
  const dispersion = ensembleStale ? undefined : (ensemble?.payload as { dispersion?: Dispersion } | undefined)?.dispersion;
  // Qualify once; every surface (scorecard, pill, status bar, Build, report) uses these.
  const qualifiedChecks = qualifyRuleChecks(checks, { hasRun: run !== undefined, validity: run?.summary.validity, rulesetId: ruleset.id });
  const qualifiedGates = qualifyGates(gates, { outdated: runStale });
  const entries = combineChecks(qualifiedGates.map((q) => ({ id: q.gate.id, label: q.gate.label, status: q.status })), qualifiedChecks);
  const counts = countVerdict(entries);
  const apogeeOutOfBand = qualifiedChecks.some((c) => c.id === 'apogee' && c.status === 'info');
  const verdict = overallVerdict(counts, { hasRun: run !== undefined, outdated: runStale, apogeeOutOfBand });
  return { s, workspace, snapshots, liftoff, stab, run, motor, ruleset, joins, sections, stageSectionGroups, isStaged, checks, qualifiedChecks, gates, qualifiedGates, entries, counts, verdict, dispersion, ensembleInputs, runStale, runPending, ensembleStale };
}

export type VerificationData = ReturnType<typeof useVerificationData>;

/** What a report says about the run it does or does not include. */
export function reportRunNote(d: Pick<VerificationData, 'run' | 'runStale' | 'runPending' | 's'>): string | undefined {
  if (d.runStale) {
    return d.runPending
      ? 'Flight results omitted: a new run was in progress and the last completed run is from earlier inputs. Export again when the run finishes.'
      : 'Flight results omitted: the last completed run is from earlier inputs. Run again to include flight checks.';
  }
  if (d.run !== undefined && d.runPending) {
    return `A new run was in progress at export. Flight results are from the completed run of ${new Date(d.run.at).toISOString()}, whose input key matches the inputs in this report.`;
  }
  if (d.run === undefined && d.s.committed?.run === undefined) return 'No flight run yet: flight-derived checks need a run.';
  return undefined;
}

export function buildReportInputs(d: ReturnType<typeof useVerificationData>): ReportInputs {
  const { s, workspace, snapshots, liftoff, stab, run, motor, ruleset, sections, isStaged, qualifiedChecks, qualifiedGates, counts, verdict, dispersion } = d;
  const table = flightWindTable(workspace, snapshots);
  const eligible = dispersion?.eligibleEndpoints?.map((e) => e.point) ?? [];
  const pad = padContainment(eligible, workspace.waiverRadiusM);
  const ens = d.ensembleInputs;
  const sigmas: Record<string, number> = {};
  if (ens) {
    for (const key of ['windAzimuthDegSigma', 'railAngleDegSigma', 'impulsePctSigma', ...ENGINEERING_SIGMA_KEYS, ...VECTOR_WIND_SIGMA_KEYS] as const) {
      const value = ens[key];
      if (value !== undefined && value > 0) sigmas[key] = value;
    }
  }
  const maxMach = run?.summary.maxMach.value;
  const aboveEmpiricalMach = maxMach !== undefined && Number.isFinite(maxMach) && maxMach > DEV_EMPIRICAL_MACH_MAX;
  const landingAvail = run ? landingAvailability(run) : null;
  const boosterAvail = run?.boosterTrajectory ? boosterLandingAvailability(run.boosterTrajectory) : null;
  const stages = s.design.vehicle.staging?.stages;
  return {
    vehicleName: s.design.vehicle.name,
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    generatedAt: new Date().toISOString(),
    motor: motor ? `${motor.designation} (${motor.manufacturer})` : 'none',
    ruleset, checks: qualifiedChecks, sections,
    verdict: { title: verdict.title, detail: verdict.detail, counts },
    safetyScreens: qualifiedGates.map((q) => ({
      label: q.gate.label,
      value: q.status === 'needs-run' ? '—' : q.gate.display ?? (Number.isFinite(q.gate.value.value) ? `${q.gate.value.value.toFixed(2)}${q.gate.value.unit ? ` ${q.gate.value.unit}` : ''}` : '—'),
      threshold: q.gate.threshold,
      status: q.status,
      note: q.qualifier,
    })),
    runNote: reportRunNote(d),
    ...(d.ensembleStale ? { dispersionNote: 'Monte Carlo dispersion omitted: the last ensemble is from earlier inputs.' } : {}),
    vehicle: {
      lengthM: stab?.length, diameterM: stab?.refDiameter,
      liftoffMassKg: stab ? stab.totalMass.value + (motor?.totalMass ?? 0) : undefined,
      cgM: liftoff?.loadedCg.value, cpM: stab?.cp.value, marginCal: liftoff?.margin.value,
    },
    ...(run ? { flight: {
      apogeeM: run.summary.apogee.value, apogeeTimeS: run.summary.apogeeTime.value, maxSpeedMps: run.summary.maxSpeed.value,
      maxMach: run.summary.maxMach.value, railExitMps: run.summary.railExitSpeed.value,
      landingSpeedMps: landingAvail?.available ? run.summary.landingSpeed.value : undefined,
      descentRateMps: landingAvail?.available ? run.summary.descentRate?.value : undefined,
      driftM: landingAvail?.available ? run.summary.drift.value : undefined,
      flightTimeS: run.summary.flightTime.value, validity: run.summary.validity,
      landingNominal: run.summary.landingNominal,
      terminationReason: run.terminationReason,
      ...(landingAvail && !landingAvail.available ? { landingUnavailableReason: landingAvail.reason } : {}),
    } } : {}),
    ...(dispersion?.runs ? { dispersion: {
      runs: dispersion.runs.length,
      apogee: apogeeBand(dispersion.runs) ?? undefined,
      descentRate: descentRateBand(dispersion.runs) ?? undefined,
      landingSpeed: landingSpeedBand(dispersion.runs) ?? undefined,
      pad: pad ?? undefined,
      waiverRadiusM: workspace.waiverRadiusM,
      insideFraction: pad?.fraction,
      seed: ens?.seed, sampler: ens?.version, sigmas,
      engine: dispersion.engineIdentity ? [dispersion.engineIdentity.kind, dispersion.engineIdentity.sha256].filter(Boolean).join(' ') : undefined,
    } } : {}),
    windModel: table ? `layered ${flightWindSource(snapshots)} profile, ${table.length} layers` : `surface ${s.design.options.windSpeedSurface} m/s from ${s.design.options.windAzimuthDeg}° with power-law shear`,
    uncertaintyLine: run ? [expectedErrorLine(run), calibratedApogeeInterval(run)?.text].filter(Boolean).join('; ') : undefined,
    provenance: {
      inputKey: run?.inputKey,
      engine: run?.engineIdentity ? `${run.engineIdentity.kind}${run.engineIdentity.sha256 ? ` sha256 ${run.engineIdentity.sha256}` : ''}` : undefined,
      runAt: run ? new Date(run.at).toISOString() : undefined,
      transonicModel: transonicModelLabel(s.design.vehicle),
      atmosphere: 'US76 atmosphere (0–1000 km; above 100 km rarefied)',
      empiricalScope: `blind M ≤ ${BLIND_VALIDATED_MACH_MAX.toFixed(2)} · dev M ≤ ${DEV_EMPIRICAL_MACH_MAX.toFixed(2)}`,
      aboveEmpiricalMach,
      maxMach,
      ...(isStaged && stages ? {
        staging: {
          stageCount: stages.length,
          ignitionLockedOut: run?.ignitionLockedOut,
          ignitionTiltDeg: run?.ignitionTiltDeg,
          lockoutReason: run?.lockoutReason,
          boosterTerminated: run?.boosterTrajectory?.terminated,
          ...(boosterAvail && !boosterAvail.available ? { boosterLandingUnavailableReason: boosterAvail.reason } : {}),
          boosterLandingSpeedMps: boosterAvail?.available ? run?.boosterTrajectory?.landingVelocity : undefined,
          boosterDriftM: boosterAvail?.available ? run?.boosterTrajectory?.landingDistance : undefined,
          boosterHasRecovery: run?.boosterTrajectory?.hasRecovery,
        },
      } : {}),
    },
  };
}

/**
 * `details` drops the selector, export buttons and the checks table (Verify's
 * scorecard shows those) and keeps custom rules and per-section energy.
 */
export function RulesetPanel({ details = false }: { details?: boolean } = {}) {
  const d = useVerificationData();
  const units = useUnits();
  const { workspace, ruleset, qualifiedChecks: checks, sections } = d;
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
  const presetKey = presetKeyOf(d.s.design.vehicle);
  const practice = presetKey === null ? undefined : PRESETS.find((p) => p.id === presetKey)?.practice;
  return (
    <section data-ruleset-panel={details ? 'details' : 'full'} className={details ? 'space-y-3' : 'space-y-3 rounded-md p-3'} style={details ? undefined : { background: C.panel, border: `1px solid ${C.line}` }}>
      {!details && <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium">Requirements</span>
        <SelectField ariaLabel="Ruleset" width={240} value={workspace.ruleset ?? 'generic'} onChange={(v) => setRuleset(v as RulesetId)}
          options={[...Object.values(RULESETS).map((r) => ({ value: r.id, label: r.label })), { value: 'custom', label: 'Custom' }]} />
        <span className="ml-auto flex gap-2">
          <Button small onClick={() => exportReport('html')}><Download size={11} /> PDR/FRR summary (HTML)</Button>
          <Button small onClick={() => exportReport('md')}><Download size={11} /> Markdown</Button>
        </span>
      </div>}
      {!details && practice && <p role="note" data-practice-example className="text-[11.5px] leading-snug" style={{ color: C.muted }}>{practice.note}</p>}
      {!details && <p className="text-[11px]" style={{ color: C.dim }}>{ruleset.source}. Confirm thresholds against your current handbook; margin is live at liftoff.</p>}
      {!details && d.runStale && <p role="status" data-ruleset-stale style={{ color: C.changed }}>{d.runPending ? 'Run in progress; last run is out of date.' : 'Last run is out of date — run again to update flight checks.'}</p>}
      {!details && d.ensembleStale && <p role="status" style={{ color: C.changed }}>Monte Carlo is out of date; dispersion is omitted until rerun.</p>}
      {ruleset.id === 'custom' && <CustomRules />}
      {!details && <table className="w-full text-left text-[12px]" aria-label="Ruleset checks">
        <thead><tr style={{ color: C.dim }}><th className="py-1 pr-2">Check</th><th className="px-2">Value</th><th className="px-2">Threshold</th><th className="pl-2">Status</th></tr></thead>
        <tbody>{checks.map((c) => {
          const statusColor = STATUS_COLOR[c.status];
          const statusLabel = c.status === 'needs-run' ? 'needs a run' : c.status;
          const showCitation = (c.status === 'fail' || c.status === 'caution') && Boolean(c.citation);
          return (
            <tr key={c.id} title={c.qualifier ?? c.citation} style={{ borderTop: `1px solid ${C.line}` }}>
              <td className="py-1.5 pr-2">
                <div>{c.label}</div>
                {showCitation && <div className="mt-0.5 text-[11px] leading-snug" style={{ color: c.status === 'fail' ? C.muted : C.dim }}>{c.citation}</div>}
                {c.qualifier && c.status === 'unknown' && <div className="mt-0.5 text-[11px] leading-snug" style={{ color: C.dim }}>{c.qualifier}</div>}
              </td>
              <td className="px-2 font-geist-mono tabular-nums whitespace-nowrap">{c.value === null ? '—' : formatCheckValue(c.value, c.unit, units)}</td>
              <td className="px-2 font-geist-mono tabular-nums whitespace-nowrap">{formatCheckThreshold(c, units)}</td>
              <td className="pl-2 whitespace-nowrap" data-check-status={c.status}>
                <span
                  className="inline-flex items-center rounded px-1.5 py-px text-[10.5px] font-medium"
                  style={{
                    color: statusColor,
                    border: `1px solid color-mix(in srgb, ${statusColor} 38%, transparent)`,
                    background: `color-mix(in srgb, ${statusColor} 8%, transparent)`,
                  }}
                >
                  {statusLabel}
                </span>
              </td>
            </tr>
          );
        })}</tbody>
      </table>}
      {sections.length > 0 && (
        <div>
          {!details && <div className="mb-1 text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>Recovery sections · landing energy</div>}
          <table className="w-full text-left text-[12px]" aria-label="Recovery sections">
            <thead><tr style={{ color: C.dim }}><th className="py-1 pr-2">Section (starts at)</th><th className="px-2">Mass</th><th className="pl-2">Energy</th></tr></thead>
            <tbody>{d.stageSectionGroups.map((group) => {
              const speedShown = group.landingSpeedMps !== undefined && Number.isFinite(group.landingSpeedMps)
                ? show(group.landingSpeedMps, 'speed', units, 1)
                : null;
              return (
                <Fragment key={group.stageLabel || 'single'}>
                  {d.isStaged && (
                    <tr data-recovery-stage-group={group.stageLabel} style={{ borderTop: `1px solid ${C.line}`, background: C.sunken }}>
                      <td colSpan={3} className="px-2 py-1 text-[11px] font-medium" style={{ color: C.muted }}>
                        {group.stageLabel}
                        {speedShown !== null
                          ? <span className="ml-2 font-geist-mono font-normal" style={{ color: C.dim }}>touchdown {speedShown.text} {speedShown.unit} incl. drift</span>
                          : <span className="ml-2 font-normal" style={{ color: C.dim }}>{group.landingUnavailableReason ? `landing unavailable (${group.landingUnavailableReason})` : 'needs a run for landing speed'}</span>}
                      </td>
                    </tr>
                  )}
                  {group.sections.map((x) => {
                    const massShown = show(x.massKg, 'mass', units, units === 'imperial' ? 2 : 3);
                    const energyMain = x.energyJ === null ? null : show(x.energyJ, 'energy', units, 1);
                    const energyAlt = x.energyJ === null ? null : show(x.energyJ, 'energy', units === 'imperial' ? 'metric' : 'imperial', 1);
                    return (
                      <tr key={`${group.stageLabel}:${x.ids[0]}`} style={{ borderTop: `1px solid ${C.line}` }}>
                        <td className="py-1 pr-2">{x.name} <span style={{ color: C.dim }}>({x.ids.length} parts)</span></td>
                        <td className="px-2 font-geist-mono tabular-nums whitespace-nowrap">{massShown.text} {massShown.unit}</td>
                        <td className="pl-2 font-geist-mono tabular-nums whitespace-nowrap" style={{ color: ruleset.thresholds.sectionEnergyMaxJ !== undefined && x.energyJ !== null && x.energyJ > ruleset.thresholds.sectionEnergyMaxJ ? C.bad : undefined }}>{energyMain === null ? '—' : `${energyMain.text} ${energyMain.unit} · ${energyAlt!.text} ${energyAlt!.unit}`}</td>
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}</tbody>
          </table>
          {tubes.length > 1 && (
            <div className="mt-1 flex flex-wrap gap-3 text-[11px]" style={{ color: C.muted }}>
              <span>Coupled to the section ahead:</span>
              {tubes.slice(tubes[0] === d.s.design.vehicle.components[0] ? 1 : 0).map((t) => (
                <Checkbox key={t.id} ariaLabel={`Join ${t.name} to the section ahead`} checked={d.joins.has(t.id)} onChange={(on) => toggleJoin(t.id, on)}>{t.name}</Checkbox>
              ))}
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]" data-chute-cd-guidance style={{ color: C.warn }}>
            <span>Uses nominal flat-circle Cd; real descents are often 15–30% faster.</span>
            <InfoPopover title="Recovery sections & parachute Cd" label="Recovery and parachute Cd details">
              <p>
                {d.isStaged
                  ? 'Each nose cone and body tube starts a section unless coupled. Sustainer S2 and Booster S1 each use their own spent motor case mass and stage landing speed.'
                  : 'Each nose cone and body tube starts a section unless coupled. Sections share the nominal landing speed; the spent motor case counts with its mount.'}
              </p>
              <p>
                Landing speed and kinetic energy use nominal canopy Cd on flat circular area (π/4·D²) without porosity, spill-hole, or pendulum-swing losses (up to ~40% higher kinetic energy in flight). Confirm margins near 75 ft·lbf or 35 ft/s with a conservative Cd or Monte Carlo parachute Cd σ.
              </p>
            </InfoPopover>
          </div>
        </div>
      )}
    </section>
  );
}

function CustomRules() {
  const units = useUnits();
  const custom = useProjectStore((st) => st.project.workspace.customRules) ?? {};
  const fields: Array<[keyof typeof custom, string, Kind]> = [
    ['railExitMinMps', 'Rail exit ≥', 'speed'],
    ['marginMinCal', 'Margin ≥', 'cal'],
    ['marginMaxCal', 'Margin ≤', 'cal'],
    ['driftMaxM', 'Drift ≤', 'dist'],
    ['descentTimeMaxS', 'Descent ≤', 'time'],
    ['landingSpeedMaxMps', 'Landing ≤', 'speed'],
    ['sectionEnergyMaxJ', 'Section energy ≤', 'energy'],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 text-[11px] md:grid-cols-4">
      {fields.map(([k, stem, kind]) => {
        const unitLabel = show(1, kind, units).unit;
        const label = `${stem} (${unitLabel})`;
        const si = custom[k];
        const disp = si === undefined ? '' : Number(show(si, kind, units, kind === 'cal' ? 2 : 1).value.toFixed(kind === 'cal' ? 2 : 1));
        return (
          <label key={k} className="flex flex-col gap-0.5">{label}
            <input aria-label={`Custom ${label}`} type="number" step="any" min={0} value={disp} placeholder="not checked" onChange={(e) => {
              const v = e.target.valueAsNumber;
              const { [k]: _drop, ...rest } = custom;
              const nextSi = Number.isFinite(v) && v >= 0 ? toSI(v, kind, units) : undefined;
              consoleActions.setWorkspace({ customRules: nextSi !== undefined ? { ...rest, [k]: nextSi } : rest }, `Custom rule ${String(k)}`);
            }} className="rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
          </label>
        );
      })}
    </div>
  );
}
