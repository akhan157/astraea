import { useId, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronDown, ChevronRight, Download, FlaskConical, Play } from 'lucide-react';
import { consoleActions, presetKeyOf, runName, useWS, type StageRef } from '../store';
import { setConsoleState } from '../hooks';
import { PRESET_DESIGNS } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { useUnits } from '../hooks';
import type { Gate } from '../data/contract';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { ResultValue } from '../kit/Value';
import { Button, InspectorSection, SelectField } from '../kit/Fields';
import { Select } from '../kit/Controls';
import { InfoPopover } from '../kit/InfoPopover';
import { ProvenancePill } from '../kit/ProvenancePill';
import { RULESETS, type RuleCheck, type RulesetId } from '../../application/rulesets';
import { verificationReportHtml, verificationReportMarkdown } from '../../application/verificationReport';
import { buildReadinessPacketHtml } from '../../formats/readinessPacket';
import { expectedErrorLine } from '../data/expectedError';
import { useProjectStore } from '../../state/project';
import { flightWindSource, flightWindTable } from '../../application/flightWind';
import { weatherSnapshot } from '../../application/weatherSnapshots';
import {
  buildGenericElasticityEvaluator,
  computeMarginSensitivityTornado,
  MARGIN_SENSITIVITY_DISCLAIMER,
  type SensitivityMarginLimit,
  type SensitivityMetricId,
} from '../../sim/marginSensitivity';
import { Disclosure } from '../kit/Disclosure';
import { downloadText, projectFileName } from '../../io/files';
import { CopilotAdvisories } from './CopilotAdvisories';
import { GateStatusText } from '../kit/Status';
import { SEVERITY, verdictCountsText } from '../../application/verificationVerdict';
import { DetailsToggle, useEssentialsDetails } from './Essentials';
import { StageHeader, Card } from './common';
import { EvidenceStudio } from '../evidence/EvidenceStudio';
import { shortcutLabel } from '../../lib/platform';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { boosterLandingAvailability } from '../../application/flightLanding';
import { BLIND_VALIDATED_MACH_MAX, DEV_EMPIRICAL_MACH_MAX } from '../evidenceClaims';
import { Note } from '../evidence/studioKit';
import { useGates } from '../gates';
import { RulesetPanel, RulesetSummaryPill, buildReportInputs, formatCheckThreshold, formatCheckValue, transonicModelLabel, useVerificationData } from './RulesetPanel';

export { useGates } from '../gates';

type Tone = 'pass' | 'fail' | 'caution' | 'unknown' | 'info' | 'invalid' | 'n/a' | 'needs-run';

const TONE: Record<Tone, { label: string; color: string }> = {
  pass: { label: 'Pass', color: C.ok },
  fail: { label: 'Fail', color: C.bad },
  caution: { label: 'Caution', color: C.warn },
  unknown: { label: 'Unknown', color: C.unknown },
  info: { label: 'Info', color: C.muted },
  invalid: { label: 'Run invalid', color: C.bad },
  'n/a': { label: 'N/A', color: C.dim },
  'needs-run': { label: 'Needs run', color: C.unknown },
};

function StatusPill({ tone }: { tone: Tone }) {
  const { label, color } = TONE[tone];
  return (
    <span data-check-status={tone} className="inline-flex h-[20px] min-w-[60px] items-center justify-center gap-1 rounded-full px-2 text-[10.5px] font-medium whitespace-nowrap"
      style={{ color, background: `color-mix(in srgb, ${color} 11%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 32%, transparent)` }}>
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />{label}
    </span>
  );
}

/** One line of advice per competition rule, pointing the same way as a failure. */
const RULE_FIX: Partial<Record<RuleCheck['id'], { stage: StageRef; hint: string }>> = {
  railExitMinMps: { stage: 'motor', hint: 'Use a longer rail, or a motor with more thrust off the pad.' },
  marginMinCal: { stage: 'airframe', hint: 'Move mass forward, or increase fin span or root chord.' },
  marginMaxCal: { stage: 'airframe', hint: 'Trim fin area or nose ballast to fly closer to 2 cal.' },
  driftMaxM: { stage: 'recovery', hint: 'Use a smaller drogue or a lower main deployment altitude.' },
  descentTimeMaxS: { stage: 'recovery', hint: 'Fall faster under drogue: smaller drogue, lower main altitude.' },
  landingSpeedMaxMps: { stage: 'recovery', hint: 'A larger main parachute or a higher Cd lowers touchdown speed.' },
  sectionEnergyMaxJ: { stage: 'recovery', hint: 'Larger main, or put the heaviest section on its own chute.' },
  apogee: { stage: 'motor', hint: 'Change motor or ballast to bring apogee into the band.' },
};

interface SourceDetail {
  id: string;
  origin: string;
  label: string;
  criterion: string;
  tone: Tone;
  note?: string;
}

interface Row {
  key: string;
  metric: string;
  value: ReactNode;
  criterion: string;
  tone: Tone;
  fix: { stage: StageRef; hint: string } | null;
  note?: string;
  onOpen?: () => void;
  stale?: boolean;
  details?: SourceDetail[];
}

/** Normalize equivalent threshold precision (e.g. 10.67 m/s vs 10.7 m/s, 15 m/s vs 15.0 m/s). */
function displayLimit(text: string): string {
  return text.replace(/(\d+)\.00(\s*(?:cal|m\/s|m|ft\/s|ft|s|J|ft·lbf))/g, '$1$2')
    .replace(/(\d+)\.0(\s*(?:m\/s|m|ft\/s|ft|s|J|ft·lbf))/g, '$1$2');
}

function ScoreTable({ rows, label, onFix, selected, expandable = false }: { rows: Row[]; label: string; onFix: (stage: StageRef, check?: string) => void; selected?: string | null; expandable?: boolean }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggleRow = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  return (
    <div role="table" aria-label={label} className="thin-scroll overflow-x-auto text-[12.5px]">
      <div role="row" className={`grid ${expandable ? 'grid-cols-[minmax(175px,1.55fr)_minmax(76px,0.5fr)_minmax(108px,0.8fr)_84px_minmax(120px,1.15fr)]' : 'grid-cols-[minmax(140px,1.2fr)_minmax(80px,0.55fr)_minmax(96px,0.7fr)_84px_minmax(150px,1.4fr)]'} gap-2.5 px-3.5 pb-1.5 text-[10.5px] font-medium tracking-[0.06em] uppercase`} style={{ color: C.dim, borderBottom: `1px solid ${C.line}` }}>
        <span role="columnheader">Metric</span><span role="columnheader" className="text-right">Value</span><span role="columnheader">Criterion</span><span role="columnheader">Result</span><span role="columnheader">Fix</span>
      </div>
      {rows.map((r) => {
        const isOpen = Boolean(expandable && r.details && r.details.length > 0 && expanded[r.key]);
        const handleRowClick = () => {
          if (expandable && r.details && r.details.length > 0) toggleRow(r.key);
          r.onOpen?.();
        };
        const clickable = Boolean(r.onOpen || (expandable && r.details && r.details.length > 0));
        return (
          <div key={r.key} style={{ borderBottom: `1px solid ${C.line}` }}>
            <div role="row" data-score-row={r.key} onClick={clickable ? handleRowClick : undefined} className={`grid ${expandable ? 'grid-cols-[minmax(175px,1.55fr)_minmax(76px,0.5fr)_minmax(108px,0.8fr)_84px_minmax(120px,1.15fr)]' : 'grid-cols-[minmax(140px,1.2fr)_minmax(80px,0.55fr)_minmax(96px,0.7fr)_84px_minmax(150px,1.4fr)]'} items-center gap-2.5 px-3.5 py-2${clickable ? ' cursor-pointer hover:bg-[var(--c-hover)]' : ''}`}
              style={{ background: selected === r.key ? C.hover : undefined, opacity: r.stale ? 0.62 : 1 }}>
              <span role="cell" className="flex min-w-0 items-center gap-1.5">
                {expandable && r.details && r.details.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-label={`${isOpen ? 'Hide' : 'Show'} details for ${r.metric}`}
                    onClick={(e) => { e.stopPropagation(); toggleRow(r.key); r.onOpen?.(); }}
                    className="grid h-4 w-4 shrink-0 place-items-center rounded hover:bg-[var(--c-hover)]"
                    style={{ color: C.dim }}
                  >
                    {isOpen ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
                  </button>
                )}
                <span className="truncate" title={r.metric}>{r.metric}</span>
                {expandable && r.details && r.details.length > 1 && (
                  <span className="shrink-0 rounded px-1 py-0 text-[10px]" style={{ color: C.dim, border: `1px solid ${C.line}` }}>
                    {r.details.length} rules
                  </span>
                )}
                {!expandable && r.note && <InfoPopover title={r.metric} label={`About ${r.metric}`}><p>{r.note}</p></InfoPopover>}
              </span>
              <span role="cell" className="truncate text-right font-geist-mono tnum" style={{ color: C.fg }}>{r.value}</span>
              <span role="cell" className="truncate font-geist-mono text-[11.5px] tnum" style={{ color: C.muted }} title={r.criterion}>{r.criterion}</span>
              <span role="cell"><StatusPill tone={r.tone} /></span>
              <span role="cell" className="flex min-w-0 items-center gap-2 text-[11.5px]" style={{ color: r.fix ? C.fg : C.faint }}>
                {r.fix ? <>
                  <span className="min-w-0 truncate" title={r.fix.hint}>{r.fix.hint}</span>
                  <button type="button" onClick={(e) => { e.stopPropagation(); onFix(r.fix!.stage, r.key); }} className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--c-hover)]" style={{ color: C.accent }}>
                    {STAGE_LABEL[r.fix.stage]}<ArrowRight size={11} aria-hidden="true" />
                  </button>
                </> : '—'}
              </span>
            </div>
            {isOpen && r.details && (
              <div data-score-details={r.key} className="space-y-1.5 px-4 py-2.5 text-[11.5px]" style={{ background: C.sunken, borderTop: `1px solid ${C.line}` }}>
                {r.details.map((src) => (
                  <div key={src.id} className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="font-medium" style={{ color: C.fg }}>{src.label}</span>
                      <span className="ml-1.5 rounded px-1.5 py-0.5 text-[10px]" style={{ color: C.dim, border: `1px solid ${C.line}` }}>{src.origin}</span>
                      <span className="ml-2 font-geist-mono text-[11px]" style={{ color: C.muted }}>{src.criterion}</span>
                      {src.note && <p className="mt-0.5 text-[11px] leading-relaxed" style={{ color: C.muted }}>{src.note}</p>}
                    </div>
                    <StatusPill tone={src.tone} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Verify: a calm competition scorecard. One verdict, then every check as
 * Metric → Value → Criterion → Result → one-line fix. Methodology lives behind
 * `?`, Copilot's advisories sit beside the scorecard, and validation against a
 * real flight log is one disclosure away.
 */
export function VerifyStage({ passTitle }: { /** Replaces the all-clear heading. */ passTitle?: string } = {}) {
  const s = useWS();
  const units = useUnits();
  const verification = useVerificationData();
  const { essentials, detailed, setOpen } = useEssentialsDetails();
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const sel = s.selectedGate;
  const validationOpen = useSessionStore((state) => state.validationOpen);
  const setValidationOpen = useSessionStore((state) => state.setValidationOpen);
  const validationId = useId();
  const hasRun = s.committed?.run !== undefined;
  const activeRun = verification.run;
  const maxMach = activeRun?.summary.maxMach.value;
  const aboveMachScope = maxMach !== undefined && Number.isFinite(maxMach) && maxMach > DEV_EMPIRICAL_MACH_MAX;
  const booster = activeRun?.boosterTrajectory;
  const boosterAvail = booster ? boosterLandingAvailability(booster) : null;
  const { ruleset, qualifiedChecks, qualifiedGates, entries, workspace, counts, verdict: overall } = verification;
  const go = goToFix;
  const presetKey = presetKeyOf(s.design.vehicle);
  const practiceNote = presetKey ? PRESET_DESIGNS[presetKey]?.practice?.note : undefined;
  // Rows show the same qualified statuses the verdict counts.
  const ruleRows: Row[] = qualifiedChecks.map((c) => {
    const tone: Tone = c.status;
    const flightNotValid = tone === 'unknown' && c.rawStatus === 'pass';
    const fix = tone === 'fail' || tone === 'caution'
      ? (c.id === 'landingSpeedMaxMps' && !s.design.vehicle.components.some((part) => part.type === 'parachute')
          ? { stage: 'recovery' as StageRef, hint: 'Add a parachute in Design → Recovery.' }
          : RULE_FIX[c.id] ?? null)
      : flightNotValid
        ? { stage: 'build' as StageRef, hint: 'This run left the modeled envelope; inspect Build → Trace JSON or review Flight.' }
        : null;
    const note = flightNotValid ? c.qualifier : c.citation;
    return { key: `rule:${c.id}`, metric: c.label, value: c.value === null ? '—' : formatCheckValue(c.value, c.unit, units), criterion: displayLimit(formatCheckThreshold(c, units)), tone, fix, note };
  });
  const gateRows: Row[] = qualifiedGates.map(({ gate: g, status, qualifier }) => ({
    key: g.id, metric: g.label,
    value: g.display !== undefined ? g.display : Number.isFinite(g.value.value) ? <ResultValue r={g.value} label={g.label} /> : '—',
    criterion: displayLimit(g.threshold), tone: status, fix: status === 'needs-run' ? null : fixOf(g), note: qualifier ?? g.reason,
    stale: status === 'needs-run',
    onOpen: () => s.set({ selectedGate: g.id, rightOpen: true }),
  }));
  // Unified 1-to-1 rows for Essentials: every row corresponds directly to one counted verdict entry,
  // ordered with items needing attention first and expandable to inspect each contributing rule.
  const gateById = new Map(gateRows.map((row) => [row.key, row]));
  const ruleById = new Map(ruleRows.map((row) => [row.key, row]));
  const unifiedRows: Row[] = entries
    .map((entry, index) => {
      const gateRow = gateById.get(entry.key);
      const contributingRules = entry.sources
        .filter((src) => src.startsWith('rule:'))
        .map((src) => ruleById.get(src))
        .filter((r): r is Row => r !== undefined);
      const primaryRule = contributingRules[0];
      const details: SourceDetail[] = [];
      if (gateRow) {
        details.push({
          id: gateRow.key,
          origin: 'Safety screen',
          label: gateRow.metric,
          criterion: gateRow.criterion,
          tone: gateRow.tone,
          note: gateRow.note,
        });
      }
      for (const r of contributingRules) {
        details.push({
          id: r.key,
          origin: ruleset.label,
          label: r.metric,
          criterion: r.criterion,
          tone: r.tone,
          note: r.note,
        });
      }
      const strictestRule = contributingRules.reduce<Row | undefined>(
        (best, cur) => (best === undefined || SEVERITY[cur.tone] > SEVERITY[best.tone] ? cur : best),
        undefined,
      );
      const fix = entry.status === 'pass' || entry.status === 'info' || entry.status === 'n/a'
        ? null
        : (strictestRule?.fix ?? gateRow?.fix ?? primaryRule?.fix ?? null);
      const criterion = strictestRule && SEVERITY[strictestRule.tone] > SEVERITY[gateRow?.tone ?? 'n/a']
        ? strictestRule.criterion
        : (gateRow?.criterion ?? primaryRule?.criterion ?? '—');
      return {
        order: index,
        row: {
          key: entry.key,
          metric: entry.label,
          value: gateRow?.value ?? primaryRule?.value ?? '—',
          criterion,
          tone: entry.status,
          fix,
          note: gateRow?.note ?? primaryRule?.note,
          stale: entry.status === 'needs-run',
          onOpen: gateRow ? () => s.set({ selectedGate: gateRow.key }) : undefined,
          details,
        } satisfies Row,
      };
    })
    .sort((a, b) => (SEVERITY[b.row.tone] - SEVERITY[a.row.tone]) || (a.order - b.order))
    .map((x) => x.row);
  const countedRows = unifiedRows.filter((row) => row.tone !== 'info' && row.tone !== 'n/a');
  const goalRows = unifiedRows.filter((row) => row.tone === 'info' || row.tone === 'n/a');
  // same combined entries: equivalent rule/screen pairs merged at the stricter
  // outcome, every other rule counted on its own.
  const fails = counts.fail;
  const cautions = counts.caution;
  const unknowns = counts.unknown;
  const unverified = unknowns + counts.needsRun;
  const VERDICT_TONE: Record<typeof overall.kind, string> = { fail: C.bad, stale: C.changed, 'needs-run': C.unknown, unknown: C.unknown, pending: C.unknown, caution: C.warn, pass: C.ok, empty: C.dim };
  const verdict = {
    text: overall.kind === 'pass' ? passTitle ?? overall.title : overall.title,
    tone: VERDICT_TONE[overall.kind],
    sub: overall.kind === 'stale' && s.committed?.run
      ? `Design changed since ${runName(s.committed.run)}. ${verification.runPending ? 'Updating…' : `Press ${shortcutLabel('run')} to re-check.`}`
      : overall.detail,
  };
  const setRuleset = (id: RulesetId) => consoleActions.setWorkspace({ ruleset: id }, `Ruleset: ${id}`);
  const exportReport = (kind: 'html' | 'md') => {
    const inputs = buildReportInputs(verification);
    const base = projectFileName(inputs.vehicleName).replace(/\.astraea\.json$/, '');
    if (kind === 'html') downloadText(`${base}-verification.html`, verificationReportHtml(inputs), 'text/html');
    else downloadText(`${base}-verification.md`, verificationReportMarkdown(inputs), 'text/markdown');
  };
  const exportReadinessPacket = () => {
    const project = useProjectStore.getState().project;
    const inputs = buildReportInputs(verification);
    const base = projectFileName(inputs.vehicleName).replace(/\.astraea\.json$/, '');
    const motor = s.motor();
    // Strictly use verification.run (which is undefined when the flight is stale or unrun!).
    const freshRun = verification.run;
    const site = project.workspace.site;
    const dryMassKg = verification.stab ? verification.stab.totalMass.value : null;
    const loadedMassKg = inputs.vehicle.liftoffMassKg ?? (dryMassKg !== null && motor ? dryMassKg + motor.totalMass : null);
    const flownWindTable = flightWindTable(project.workspace, project.snapshots);
    const flownWindKind = flownWindTable ? flightWindSource(project.snapshots) : null;
    const forecastSnap = weatherSnapshot(project, 'forecast');
    const forecastSourceText = forecastSnap?.source ?? null;
    const validMatch = forecastSourceText?.match(/\bvalid\s+([^\s·]+)/i);
    const sectionLimitJ = ruleset.thresholds.sectionEnergyMaxJ;
    const sectionRows = verification.sections
      .filter((sec) => sec.energyJ !== null && Number.isFinite(sec.energyJ) && sec.massKg > 0)
      .map((sec) => ({
        sectionName: sec.stageLabel ? `${sec.stageLabel}: ${sec.name}` : sec.name,
        massKg: sec.massKg,
        descentSpeedMps: Math.sqrt((2 * sec.energyJ!) / sec.massKg),
        kineticEnergyJ: sec.energyJ!,
        ...(sectionLimitJ !== undefined ? { limitJ: sectionLimitJ } : {}),
      }));
    const html = buildReadinessPacketHtml({
      generatedAtISO: new Date().toISOString(),
      projectName: inputs.vehicleName,
      vehicleName: inputs.vehicleName,
      motorDesignation: motor?.designation ?? 'Unassigned',
      stageCount: s.design.vehicle.staging?.stages.length ?? 1,
      dryMassKg,
      loadedMassKg,
      staticMarginCalibers: typeof inputs.vehicle.marginCal === 'number' ? inputs.vehicle.marginCal : null,
      wasmSha256: freshRun?.engineIdentity?.sha256 ?? 'unavailable',
      flightProvenanceTier: freshRun && expectedErrorLine(freshRun).startsWith('Average') ? 'benchmarked' : 'engineering-model',
      runStaleNotice: inputs.runNote ?? null,
      site: {
        name: null,
        latDeg: site.latDeg,
        lonDeg: site.lonDeg,
        elevationAslM: project.vehicle.launchSite?.altitudeM ?? site.altitudeASLM,
        waiverRadiusM: project.workspace.waiverRadiusM,
      },
      weather: {
        source:
          flownWindKind === 'forecast'
            ? `Saved forecast sounding (${forecastSourceText ?? 'forecast'})`
            : flownWindKind === 'manual'
              ? 'Saved manual upper-air wind table'
              : 'Surface wind + 1/7 power-law shear',
        forecastValidISO: flownWindKind === 'forecast' && validMatch ? validMatch[1] : null,
        forecastIssuedISO: null,
        leadTimeHours: null,
        surfaceWindMps: s.design.options.windSpeedSurface,
        surfaceWindFromDeg: s.design.options.windAzimuthDeg,
      },
      ascent: {
        apogeeAglM: typeof freshRun?.summary.apogee.value === 'number' ? freshRun.summary.apogee.value : null,
        maxMach: typeof freshRun?.summary.maxMach.value === 'number' ? freshRun.summary.maxMach.value : null,
        maxDynamicPressurePa: typeof freshRun?.summary.maxQ?.value === 'number' ? freshRun.summary.maxQ.value : null,
        railExitSpeedMps: typeof freshRun?.summary.railExitSpeed.value === 'number' ? freshRun.summary.railExitSpeed.value : null,
        configuredRailLengthM: s.design.options.railLength,
        railExitAoaDeg: typeof freshRun?.summary.weathercockAngleDeg?.value === 'number' ? freshRun.summary.weathercockAngleDeg.value : null,
      },
      recovery: {
        landingSpeedMps: typeof inputs.flight?.landingSpeedMps === 'number' ? inputs.flight.landingSpeedMps : null,
        descentRateMps: typeof inputs.flight?.descentRateMps === 'number' ? inputs.flight.descentRateMps : null,
        driftM: typeof inputs.flight?.driftM === 'number' ? inputs.flight.driftM : null,
        sections: sectionRows,
      },
      hazards: [],
    });
    downloadText(`${base}-readiness-packet.html`, html, 'text/html');
  };
  const reports = (<>
    <button type="button" className="ws-ghost inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] whitespace-nowrap" onClick={() => exportReport('html')}><Download size={12} aria-hidden="true" />PDR/FRR report</button>
    <button type="button" className="ws-ghost inline-flex h-7 items-center rounded-md px-2 text-[11.5px]" onClick={() => exportReport('md')} title="Export the verification summary as Markdown">.md</button>
    <button type="button" className="ws-ghost inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] whitespace-nowrap" onClick={exportReadinessPacket} title="Export printable Flight Readiness Summary Packet (HTML)"><Download size={12} aria-hidden="true" />Readiness packet</button>
  </>);
  return (
    <div className="thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <StageHeader stage="verify" title="Verify" sub={essentials ? 'Every counted check' : 'Competition scorecard'}
        info={<><p>The scorecard checks the design against the selected competition or certification ruleset, then Astraea's generic safety screens. Margin is the live value at liftoff with the motor loaded; everything else comes from the committed flight.</p><p>Confirm every threshold against your own year's handbook: rules change.</p></>}
        right={!candidateSelected ? <>
          {!essentials && <RulesetSummaryPill ruleset={ruleset} checks={qualifiedChecks} />}
          <SelectField ariaLabel="Ruleset" width={230} value={workspace.ruleset ?? 'generic'} onChange={(v) => setRuleset(v as RulesetId)}
            options={[...Object.values(RULESETS).map((r) => ({ value: r.id, label: r.label })), { value: 'custom', label: 'Custom' }]} />
          {!essentials && reports}
        </> : undefined} />
      <div className="thin-scroll min-h-[120px] flex-1 overflow-auto" style={{ background: C.bg }}>
        <div className="mx-auto max-w-[1240px] space-y-3 p-4">
          {candidateSelected && <Note tone="warn" role="status"><strong>Checks not evaluated.</strong> The experimental candidate report has no pass/fail checks. Candidate computational/support statuses and observed-prefix readouts are in Flight.</Note>}
          {!candidateSelected && <p className="sr-only" role="status">{verdictCountsText(counts)}</p>}
          {!candidateSelected && (
            <section className="ws-card @container flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4" data-verify-verdict={overall.kind}>
              <div className="min-w-[min(260px,100%)] flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="ws-eyebrow">{ruleset.label}</span>
                  <ProvenancePill tier="engineering-model" />
                </div>
                <div className="mt-1 flex items-center gap-2.5">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: verdict.tone, boxShadow: `0 0 0 4px color-mix(in srgb, ${verdict.tone} 18%, transparent)` }} />
                  <span className="text-[20px] font-semibold tracking-[-0.015em]">{verdict.text}</span>
                </div>
                <div className="mt-1 text-[12px]" style={{ color: C.muted }}>{verdict.sub}</div>
              </div>
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-[var(--c-line)] @min-[400px]:grid-cols-4" style={{ border: `1px solid ${C.line}` }}>
                {([['Pass', counts.pass, C.ok], ['Fail', fails, fails ? C.bad : C.dim], ['Caution', cautions, cautions ? C.warn : C.dim], [unknowns > 0 ? (counts.needsRun > 0 ? 'Unverified' : 'Unknown') : 'Pending', unverified, unverified ? C.unknown : C.dim]] as const).map(([k, v, col]) => (
                  <div key={k} data-verdict-count={k.toLowerCase()} className="bg-[var(--c-panel)] px-1.5 py-2 text-center @min-[400px]:px-3">
                    <div className="font-geist-mono text-[20px] leading-none font-medium tnum" style={{ color: col }}>{v}</div>
                    <div className="mt-1 text-[10.5px] tracking-[0.06em] uppercase" style={{ color: C.dim }}>{k}</div>
                  </div>
                ))}
              </div>
              {!hasRun && <Button primary small onClick={() => { void s.run(); }} disabled={s.running || !s.native}><Play size={11} /> {s.running ? 'Running…' : 'Run simulation'}</Button>}
              {essentials && <div className="flex flex-wrap items-center gap-2">
                <DetailsToggle open={detailed} label="report exports" onToggle={() => setOpen(!detailed)} />
                {detailed && reports}
              </div>}
              <div data-run-provenance className="flex basis-full flex-wrap items-center gap-x-2.5 gap-y-1 pt-1 text-[11px]" style={{ color: C.dim, borderTop: `1px solid ${C.line}` }}>
                <span className="pt-2">Transonic / boattail <strong className="font-medium" style={{ color: C.muted }}>{transonicModelLabel(s.design.vehicle)}</strong></span>
                <span className="pt-2" aria-hidden="true">·</span>
                <span className="pt-2">US76 default fallback (0–1000 km; &gt;100 km rarefied)</span>
                <span className="pt-2" aria-hidden="true">·</span>
                {aboveMachScope
                  ? <span data-empirical-mach-caution className="pt-2 font-geist-mono" style={{ color: C.warn }}>Caution: peak M {maxMach.toFixed(2)} &gt; M {DEV_EMPIRICAL_MACH_MAX.toFixed(2)} dev empirical scope (blind ≤ M {BLIND_VALIDATED_MACH_MAX.toFixed(2)})</span>
                  : <span className="pt-2">Scope <span className="font-geist-mono" style={{ color: C.muted }}>blind M ≤ {BLIND_VALIDATED_MACH_MAX.toFixed(2)} · dev M ≤ {DEV_EMPIRICAL_MACH_MAX.toFixed(2)}</span></span>}
                {verification.isStaged && <>
                  <span className="pt-2" aria-hidden="true">·</span>
                  <span className="pt-2" data-staging-lockout style={{ color: activeRun?.ignitionLockedOut ? C.warn : C.dim }}>
                    Ignition lockout <strong className="font-medium" style={{ color: activeRun?.ignitionLockedOut ? C.warn : C.muted }}>
                      {activeRun === undefined ? 'pending run' : activeRun.ignitionLockedOut ? `Locked out (${activeRun.ignitionTiltDeg?.toFixed(1) ?? '?'}°${activeRun.lockoutReason ? ` · ${activeRun.lockoutReason}` : ''})` : `Armed${activeRun.ignitionTiltDeg !== undefined ? ` (${activeRun.ignitionTiltDeg.toFixed(1)}°)` : ''}`}
                    </strong>
                  </span>
                  {booster && <>
                    <span className="pt-2" aria-hidden="true">·</span>
                    <span className="pt-2" data-booster-landing>
                      {boosterAvail?.available ? (
                        <>Booster lands <strong className="font-geist-mono font-medium" style={{ color: C.muted }}>{show(booster.landingVelocity, 'speed', units, 1).text} {show(booster.landingVelocity, 'speed', units, 1).unit}</strong>, drift <strong className="font-geist-mono font-medium" style={{ color: C.muted }}>{show(booster.landingDistance, 'dist', units, 0).text} {show(booster.landingDistance, 'dist', units, 0).unit}</strong>{!booster.hasRecovery && <span style={{ color: C.warn }}> (ballistic)</span>}</>
                      ) : (
                        <span style={{ color: C.warn }}>Booster landing unavailable ({boosterAvail?.reason ?? 'did not reach ground'})</span>
                      )}
                    </span>
                  </>}
                </>}
                {verification.ensembleStale && <><span className="pt-2" aria-hidden="true">·</span><span className="pt-2" style={{ color: C.changed }}>Monte Carlo is from earlier inputs</span></>}
              </div>
            </section>
          )}
          {!candidateSelected && (
            <div className="@container">
            {essentials && practiceNote && (
              <div className="mb-3 rounded-lg px-3.5 py-2 text-[11.5px]" style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.muted }}>
                <strong style={{ color: C.fg }}>Example design note:</strong> {practiceNote}
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 @[980px]:grid-cols-[minmax(0,1fr)_340px]">
              <div className="space-y-3 min-w-0">
                {essentials ? (
                  <>
                    <Card title={`All checks · ${ruleset.label}`} info={<><p>Each row corresponds to one outcome in the totals above ({countedRows.length} counted). Expand any row to see its contributing rules, exact limits and sources.</p><p>Overlapping competition rules and safety screens are merged using the stricter result.</p></>} bodyClassName="pb-1">
                      <ScoreTable rows={countedRows} label="All checks" onFix={go} selected={sel} expandable />
                      {ruleset.id === 'custom' && <div className="px-3.5 py-3"><RulesetPanel details /></div>}
                    </Card>
                    {goalRows.length > 0 && (
                      <Card title="Optional targets (not counted in pass/fail)" info={<p>Informational targets such as competition apogee bands. These do not count as pass/fail safety checks.</p>} bodyClassName="pb-1">
                        <ScoreTable rows={goalRows} label="Optional targets" onFix={go} expandable />
                      </Card>
                    )}
                  </>
                ) : (
                  <>
                    <Card title={`Competition rules · ${ruleset.label}`} info={<><p>{ruleset.source}.</p><p>“Needs run” rows are judged from the committed flight. Margin rows are live.</p></>} bodyClassName="pb-1">
                      <ScoreTable rows={ruleRows} label="Ruleset checks" onFix={go} />
                      {ruleset.id === 'custom' && <div className="px-3.5 py-3"><RulesetPanel details /></div>}
                    </Card>
                    {gateRows.length > 0 && (
                      <Card title="Safety screens" info={<p>Astraea's generic checks for every design: static margin, rail exit, fin flutter, flight envelope, landing speed and run validity. Click a row for its full reasoning in the inspector.</p>} bodyClassName="pb-1">
                        <ScoreTable rows={gateRows} label="Safety screens" onFix={go} selected={sel} />
                      </Card>
                    )}
                  </>
                )}
                {verification.sections.length > 0 && ruleset.id !== 'custom' && (!essentials || detailed) && (
                  <Card title="Recovery sections · landing energy" info={<p>Each nose cone and body tube starts a section unless coupled. Landing energy uses the nominal canopy Cd on flat circular area, without porosity or swing losses; real descents are often 15–30 % faster.</p>}>
                    <RulesetPanel details />
                  </Card>
                )}
              </div>
              <div className="min-w-0 space-y-3">
                <CopilotAdvisories />
                {activeRun && (
                  <MarginSensitivityDisclosure
                    apogeeM={typeof activeRun.summary.apogee.value === 'number' ? activeRun.summary.apogee.value : null}
                    railExitSpeedMps={typeof activeRun.summary.railExitSpeed.value === 'number' ? activeRun.summary.railExitSpeed.value : null}
                    maxQPa={typeof activeRun.summary.maxQ?.value === 'number' ? activeRun.summary.maxQ.value : null}
                    landingEnergyJ={(() => {
                      const energies = verification.sections
                        .map((sec) => sec.energyJ)
                        .filter((v): v is number => v !== null && Number.isFinite(v));
                      return energies.length > 0 && energies.length === verification.sections.length
                        ? Math.max(...energies)
                        : null;
                    })()}
                    driftM={typeof activeRun.summary.drift.value === 'number' && activeRun.terminationReason === 'touchdown' ? activeRun.summary.drift.value : null}
                    surfaceWindMps={s.design.options.windSpeedSurface}
                    thresholds={ruleset.thresholds}
                  />
                )}
              </div>
            </div>
            </div>
          )}
          {/* Validation is a different question from verification, so it looks different: model vs reality, not design vs requirement. */}
          <section className="ws-card px-4 py-3" data-tour-target="verify-validation">
            <button type="button" data-validation-toggle aria-expanded={validationOpen} aria-controls={validationId} onClick={() => setValidationOpen(!validationOpen)} className="flex w-full items-center gap-2 text-left">
              <ChevronRight size={12} aria-hidden="true" className={`shrink-0 transition-transform${validationOpen ? ' rotate-90' : ''}`} style={{ color: C.dim }} />
              <FlaskConical size={14} color={C.s3} /><span className="text-[13px] font-medium">Validation</span>
              <span className="text-[12px]" style={{ color: C.dim }}>Compare against a flight log or fit airframe drag</span>
            </button>
            <div id={validationId} hidden={!validationOpen} className="pt-3">
              <p className="mb-3 max-w-[680px] text-[12px] leading-relaxed" style={{ color: C.muted }}>Compare predictions against a real altimeter or GPS log, or fit airframe drag to one flight (a 1-flight adjustment, not model validation).</p>
              <EvidenceStudio />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function MarginSensitivityDisclosure(props: {
  apogeeM: number | null;
  railExitSpeedMps: number | null;
  maxQPa: number | null;
  landingEnergyJ: number | null;
  driftM: number | null;
  surfaceWindMps: number;
  thresholds: {
    railExitMinMps?: number;
    sectionEnergyMaxJ?: number;
    driftMaxM?: number;
    apogeeMinM?: number;
    apogeeMaxM?: number;
  };
}) {
  const [selectedMetric, setSelectedMetric] = useState<SensitivityMetricId>('apogeeM');

  const availableEntries: Array<{
    id: SensitivityMetricId;
    label: string;
    unit: string;
    digits: number;
    base: number;
    limit?: SensitivityMarginLimit;
  }> = [];

  if (props.apogeeM !== null && Number.isFinite(props.apogeeM)) {
    const hasApogeeBand = props.thresholds.apogeeMinM !== undefined || props.thresholds.apogeeMaxM !== undefined;
    availableEntries.push({
      id: 'apogeeM',
      label: 'Apogee AGL',
      unit: 'm',
      digits: 0,
      base: props.apogeeM,
      ...(hasApogeeBand
        ? {
            limit: {
              ...(props.thresholds.apogeeMinM !== undefined ? { min: props.thresholds.apogeeMinM } : {}),
              ...(props.thresholds.apogeeMaxM !== undefined ? { max: props.thresholds.apogeeMaxM } : {}),
              label: 'Ruleset apogee band',
            },
          }
        : {}),
    });
  }
  if (props.railExitSpeedMps !== null && Number.isFinite(props.railExitSpeedMps)) {
    availableEntries.push({
      id: 'railExitSpeedMps',
      label: 'Rail-exit speed',
      unit: 'm/s',
      digits: 1,
      base: props.railExitSpeedMps,
      ...(props.thresholds.railExitMinMps !== undefined
        ? { limit: { min: props.thresholds.railExitMinMps, label: 'Min rail-exit speed' } }
        : {}),
    });
  }
  if (props.maxQPa !== null && Number.isFinite(props.maxQPa)) {
    availableEntries.push({
      id: 'maxQPa',
      label: 'Sampled Max-Q',
      unit: 'Pa',
      digits: 0,
      base: props.maxQPa,
    });
  }
  if (props.landingEnergyJ !== null && Number.isFinite(props.landingEnergyJ)) {
    availableEntries.push({
      id: 'landingEnergyJ',
      label: 'Largest section landing KE',
      unit: 'J',
      digits: 1,
      base: props.landingEnergyJ,
      ...(props.thresholds.sectionEnergyMaxJ !== undefined
        ? { limit: { max: props.thresholds.sectionEnergyMaxJ, label: 'Max section KE' } }
        : {}),
    });
  }
  if (props.driftM !== null && Number.isFinite(props.driftM)) {
    availableEntries.push({
      id: 'driftM',
      label: 'Modeled drift',
      unit: 'm',
      digits: 0,
      base: props.driftM,
      ...(props.thresholds.driftMaxM !== undefined
        ? { limit: { max: props.thresholds.driftMaxM, label: 'Max drift' } }
        : {}),
    });
  }

  if (availableEntries.length === 0) return null;
  const active = availableEntries.find((e) => e.id === selectedMetric) ?? availableEntries[0];

  const evaluator = buildGenericElasticityEvaluator({
    ...(props.apogeeM !== null ? { apogeeM: props.apogeeM } : {}),
    ...(props.railExitSpeedMps !== null ? { railExitSpeedMps: props.railExitSpeedMps } : {}),
    ...(props.maxQPa !== null ? { maxQPa: props.maxQPa } : {}),
    ...(props.landingEnergyJ !== null ? { landingEnergyJ: props.landingEnergyJ } : {}),
    ...(props.driftM !== null ? { driftM: props.driftM } : {}),
    surfaceWindMps: props.surfaceWindMps,
  });

  const tornado = computeMarginSensitivityTornado({
    metricId: active.id,
    metricLabel: active.label,
    unit: active.unit,
    baselineValue: active.base,
    evaluationKind: 'generic-elasticity-screen',
    limit: active.limit,
    evaluate: (paramId, delta) => evaluator(active.id, paramId, delta),
  });
  const maxSpan = Math.max(1e-9, ...tornado.bars.map((b) => b.swingSpan));
  const fmtSigned = (v: number, d: number) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;

  return (
    <div className="ws-card px-3.5 py-2.5 text-[11.5px]" data-margin-sensitivity="true">
      <Disclosure summary="Generic margin elasticity screen (Engineering model)" summaryClassName="font-medium text-[12px]">
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span style={{ color: C.dim }}>
              Baseline: <strong className="font-geist-mono" style={{ color: C.fg }}>{active.base.toFixed(active.digits)} {active.unit}</strong>
              {tornado.baselineViolatesLimit ? <span style={{ color: C.bad }}> · already outside ruleset limit</span> : null}
            </span>
            <Select
              ariaLabel="Sensitivity target metric"
              value={active.id}
              onChange={(value) => setSelectedMetric(value as SensitivityMetricId)}
              style={{ fontSize: 11, paddingTop: 2, paddingBottom: 2 }}
            >
              {availableEntries.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.label}</option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            {tornado.bars.filter((b) => b.swingSpan > 0).map((bar) => (
              <div key={bar.parameterId} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span style={{ color: bar.limitStatus === 'already-violates' ? C.bad : bar.limitStatus === 'crosses-limit' ? C.warn : C.fg }}>
                    {bar.parameterLabel} ({bar.perturbationLabel})
                    {bar.limitStatus === 'crosses-limit' ? ' · crosses limit' : bar.limitStatus === 'already-violates' ? ' · limit exceeded' : ''}
                  </span>
                  <span className="font-geist-mono" style={{ color: C.muted }}>
                    {fmtSigned(bar.deltaLow, active.digits)} / {fmtSigned(bar.deltaHigh, active.digits)} {tornado.unit}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded" style={{ background: C.sunken }}>
                  <div
                    className="h-full rounded"
                    style={{
                      width: `${Math.max(4, (bar.swingSpan / maxSpan) * 100).toFixed(1)}%`,
                      background: bar.limitStatus === 'already-violates' ? C.bad : bar.limitStatus === 'crosses-limit' ? C.warn : C.accent,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className="text-[10.5px]" style={{ color: C.dim }}>{MARGIN_SENSITIVITY_DISCLAIMER}</p>
        </div>
      </Disclosure>
    </div>
  );
}

const FIX: Record<string, { stage: StageRef; hint: string }> = {
  geometry_sanity: { stage: 'design', hint: 'Adjust the flagged part dimensions or motor fit in Design.' },
  static_margin: { stage: 'airframe', hint: 'Move mass forward, or change fin span or position.' },
  rail_exit: { stage: 'mission', hint: 'Use a longer rail, or a motor with more thrust at liftoff.' },
  flutter: { stage: 'design', hint: 'Thicker fins, a stiffer material, a tested shear modulus, or less speed.' },
  envelope: { stage: 'flight', hint: 'Check where Mach or angle of attack left the modeled range.' },
  landing_speed: { stage: 'recovery', hint: 'A larger main parachute or a higher drag coefficient lowers touchdown speed.' },
  validity: { stage: 'build', hint: 'The engine flagged this run; inspect Build → Trace JSON or review Flight conditions.' }
};

export const STAGE_LABEL: Record<StageRef, string> = { design: 'Design', mission: 'Mission & Weather', airframe: 'Design', motor: 'Motor', aero: 'Aero', flight: 'Flight', recovery: 'Recovery', verify: 'Verify', build: 'Build' };

/**
 * Where to change a check, pointing the same way as its result. A passing
 * check needs no change; a check with its own advice uses it; otherwise the
 * stage default applies only to a failure.
 */
export function fixOf(g: Gate): { stage: StageRef; hint: string } | null {
  if (g.status === 'pass' || g.status === 'n/a') return null;
  const base = FIX[g.id];
  const stage = g.fixStage ?? base?.stage;
  if (stage === undefined) return null;
  if (g.advice !== undefined) return { stage, hint: g.advice };
  if (g.status === 'fail' && base !== undefined) return { stage, hint: base.hint };
  if (g.status === 'unknown') return { stage, hint: 'Supply the missing input, then check again.' };
  return null;
}

const FIN_CHECKS = ['static_margin', 'marginMinCal', 'marginMaxCal', 'flutter'];

/** Open the place that fixes a check. A fin check opens with the aft fins selected, ready to edit. */
export function goToFix(stage: StageRef, check?: string): void {
  const components = useProjectStore.getState().project.vehicle.components;
  const fins = check !== undefined && FIN_CHECKS.includes(check.replace(/^rule:/, ''))
    ? components.filter((c) => c.type.endsWith('finset')).at(-1)
    : undefined;
  setConsoleState({ stage, ...(fins ? { selectedId: fins.id, rightOpen: true } : {}) });
}

export function VerifyInspector() {
  const s = useWS();
  const gates = useGates();
  const g = gates.find((x) => x.id === s.selectedGate) ?? gates.find((x) => x.status === 'fail') ?? gates[0];
  if (!g) return <div className="p-4 text-[12.5px]" style={{ color: C.muted }}>No checks yet. Run a simulation to check this design.</div>;
  const fix = fixOf(g);
  return (
    <div className="flex h-full flex-col overflow-auto thin-scroll" style={{ background: C.panel }}>
      <div className="px-4 py-3" style={{ borderBottom: `1px solid ${C.line}` }}><div className="text-[11px]" style={{ color: C.dim }}>Check</div><div className="text-[14px] font-medium">{g.label}</div></div>
      <InspectorSection title="Result">
        <div className="flex items-baseline justify-between">
          {g.display !== undefined ? <span className="text-[20px] font-medium">{g.display}</span> : <ResultValue r={g.value} size="xl" label={g.label} />}
          <span className="font-geist-mono text-[12px]" style={{ color: C.muted }} title="Criterion">{g.threshold}</span>
        </div>
        <div className="mt-2"><GateStatusLine g={g} /></div>
        <p className="mt-2 text-[12.5px] leading-relaxed" style={{ color: C.muted }}>{g.reason}</p>
      </InspectorSection>
      {fix && (
        <InspectorSection title="Where to change it">
          <p className="mb-2 text-[12.5px] leading-relaxed" style={{ color: C.muted }}>{fix.hint}</p>
          <Button small onClick={() => goToFix(fix.stage, g.id)}>Go to {STAGE_LABEL[fix.stage]} <ArrowRight size={12} /></Button>
        </InspectorSection>
      )}
    </div>
  );
}

function GateStatusLine({ g }: { g: Gate }) {
  return <span className="inline-flex items-center gap-2 text-[12px]"><GateStatusText status={g.status} /></span>;
}
