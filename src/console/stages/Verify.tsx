import { useId, type ReactNode } from 'react';
import { ArrowRight, ChevronRight, Download, FlaskConical, Play } from 'lucide-react';
import { consoleActions, runName, useWS, type StageRef } from '../store';
import { useSessionStore } from '../../state/session';
import { useFreshness, useUnits } from '../hooks';
import type { Gate } from '../data/contract';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { ResultValue } from '../kit/Value';
import { Button, InspectorSection, SelectField } from '../kit/Fields';
import { InfoPopover } from '../kit/InfoPopover';
import { RULESETS, type RuleCheck, type RulesetId } from '../../application/rulesets';
import { verificationReportHtml, verificationReportMarkdown } from '../../application/verificationReport';
import { downloadText, projectFileName } from '../../io/files';
import { CopilotAdvisories } from './CopilotAdvisories';
import { GateStatusText, gateCountsText } from '../kit/Status';
import { StageHeader, Card } from './common';
import { EvidenceStudio } from '../evidence/EvidenceStudio';
import { shortcutLabel } from '../../lib/platform';
import { isCandidateFlightModel, resolveFlightModel } from '../../application/flightModel';
import { Note } from '../evidence/studioKit';
import { useGates } from '../gates';
import { EMPIRICAL_MACH_LIMIT, RulesetPanel, RulesetSummaryPill, buildReportInputs, formatCheckThreshold, formatCheckValue, transonicModelLabel, useVerificationData } from './RulesetPanel';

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
}

function ScoreTable({ rows, label, onFix, selected }: { rows: Row[]; label: string; onFix: (stage: StageRef) => void; selected?: string | null }) {
  return (
    <div role="table" aria-label={label} className="overflow-hidden text-[12.5px]">
      <div role="row" className="grid grid-cols-[minmax(140px,1.2fr)_minmax(80px,0.55fr)_minmax(96px,0.7fr)_84px_minmax(150px,1.4fr)] gap-2.5 px-3.5 pb-1.5 text-[10.5px] font-medium tracking-[0.06em] uppercase" style={{ color: C.dim, borderBottom: `1px solid ${C.line}` }}>
        <span role="columnheader">Metric</span><span role="columnheader" className="text-right">Value</span><span role="columnheader">Criterion</span><span role="columnheader">Result</span><span role="columnheader">Fix</span>
      </div>
      {rows.map((r) => (
        <div role="row" key={r.key} data-score-row={r.key} onClick={r.onOpen} className={`grid grid-cols-[minmax(140px,1.2fr)_minmax(80px,0.55fr)_minmax(96px,0.7fr)_84px_minmax(150px,1.4fr)] items-center gap-2.5 px-3.5 py-2${r.onOpen ? ' cursor-pointer hover:bg-[var(--c-hover)]' : ''}`}
          style={{ borderBottom: `1px solid ${C.line}`, background: selected === r.key ? C.hover : undefined, opacity: r.stale ? 0.62 : 1 }}>
          <span role="cell" className="flex min-w-0 items-center gap-1.5">
            <span className="truncate" title={r.metric}>{r.metric}</span>
            {r.note && <InfoPopover title={r.metric} label={`About ${r.metric}`}><p>{r.note}</p></InfoPopover>}
          </span>
          <span role="cell" className="truncate text-right font-geist-mono tnum" style={{ color: C.fg }}>{r.value}</span>
          <span role="cell" className="truncate font-geist-mono text-[11.5px] tnum" style={{ color: C.muted }} title={r.criterion}>{r.criterion}</span>
          <span role="cell"><StatusPill tone={r.tone} /></span>
          <span role="cell" className="flex min-w-0 items-center gap-2 text-[11.5px]" style={{ color: r.fix ? C.fg : C.faint }}>
            {r.fix ? <>
              <span className="min-w-0 truncate" title={r.fix.hint}>{r.fix.hint}</span>
              <button type="button" onClick={(e) => { e.stopPropagation(); onFix(r.fix!.stage); }} className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--c-hover)]" style={{ color: C.accent }}>
                {STAGE_LABEL[r.fix.stage]}<ArrowRight size={11} aria-hidden="true" />
              </button>
            </> : '—'}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Verify: a calm competition scorecard. One verdict, then every check as
 * Metric → Value → Criterion → Result → one-line fix. Methodology lives behind
 * `?`, Copilot's advisories sit beside the scorecard, and validation against a
 * real flight log is one disclosure away.
 */
export function VerifyStage() {
  const s = useWS();
  const gates = useGates();
  const fresh = useFreshness('verify');
  const units = useUnits();
  const verification = useVerificationData();
  const candidateSelected = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const sel = s.selectedGate;
  const validationOpen = useSessionStore((state) => state.validationOpen);
  const setValidationOpen = useSessionStore((state) => state.setValidationOpen);
  const validationId = useId();
  const hasRun = s.committed?.run !== undefined;
  const activeRun = verification.run;
  const maxMach = activeRun?.summary.maxMach.value;
  const aboveMachScope = maxMach !== undefined && Number.isFinite(maxMach) && maxMach > EMPIRICAL_MACH_LIMIT;
  const booster = activeRun?.boosterTrajectory;
  const { ruleset, checks, workspace } = verification;
  const stale = fresh.state === 'stale';
  const go = (stage: StageRef) => s.set({ stage });
  const ruleRows: Row[] = checks.map((c) => {
    const needsRun = c.status === 'unknown' && !activeRun && c.id !== 'marginMinCal' && c.id !== 'marginMaxCal';
    const flightNotValid = activeRun !== undefined && activeRun.summary.validity !== 'PASS' && c.id !== 'marginMinCal' && c.id !== 'marginMaxCal';
    const tone: Tone = needsRun ? 'needs-run' : flightNotValid && c.status === 'pass' ? 'unknown' : c.status;
    const fix = tone === 'fail' || tone === 'caution'
      ? (c.id === 'landingSpeedMaxMps' && !s.design.vehicle.components.some((part) => part.type === 'parachute')
          ? { stage: 'recovery' as StageRef, hint: 'Add a parachute in Design → Recovery.' }
          : RULE_FIX[c.id] ?? null)
      : tone === 'unknown' && flightNotValid
        ? { stage: 'build' as StageRef, hint: 'This run left the modeled envelope; inspect Build → Trace JSON or review Flight.' }
        : null;
    const note = tone === 'unknown' && flightNotValid
      ? `Run validity is ${activeRun.summary.validity}; flight-derived rules are not vouched until the run stays inside the engine envelope.`
      : c.citation;
    return { key: `rule:${c.id}`, metric: c.label, value: c.value === null ? '—' : formatCheckValue(c.value, c.unit, units), criterion: formatCheckThreshold(c, units), tone, fix, note };
  });
  const gateRows: Row[] = gates.map((g) => ({
    key: g.id, metric: g.label,
    value: g.display !== undefined ? g.display : Number.isFinite(g.value.value) ? <ResultValue r={g.value} label={g.label} /> : '—',
    criterion: g.threshold, tone: g.status, fix: fixOf(g), note: g.reason,
    stale: stale && g.id !== 'static_margin',
    onOpen: () => s.set({ selectedGate: g.id, rightOpen: true }),
  }));
  // Summary tiles count safety screens (matching the status bar) plus any
  // competition-only ruleset rows not duplicated in safety screens.
  const DEDUP_RULE_IDS = new Set(['marginMinCal', 'marginMaxCal', 'railExitMinMps', 'landingSpeedMaxMps']);
  const uniqueRuleRows = ruleRows.filter((r) => !DEDUP_RULE_IDS.has(r.key.replace(/^rule:/, '')));
  const summaryRows = gateRows.length > 0 ? [...gateRows, ...uniqueRuleRows] : ruleRows;
  const n = (t: Tone) => summaryRows.filter((r) => r.tone === t).length;
  const fails = n('fail') + n('invalid');
  const cautions = n('caution');
  const unknowns = n('unknown');
  const needsRunCount = n('needs-run');
  const unverified = unknowns + needsRunCount;
  const verdict = !hasRun ? { text: 'Needs a flight run', tone: C.unknown, sub: 'Stability is checked live; rail exit, recovery and flutter need a simulation.' }
    : stale ? { text: 'Out of date', tone: C.changed, sub: `The design changed since ${runName(s.committed!.run!)}. Press ${shortcutLabel('run')} to re-check.` }
      : fails > 0 ? { text: `${fails} check${fails === 1 ? '' : 's'} failing`, tone: C.bad, sub: 'Each failing row says what to change and where.' }
        : unknowns > 0 ? { text: `${unknowns} check${unknowns === 1 ? '' : 's'} not verified`, tone: C.unknown, sub: 'The run left the modeled envelope or lacked an input; inspect the unknown rows below before relying on this flight.' }
          : cautions > 0 ? { text: `Passing with ${cautions} caution${cautions === 1 ? '' : 's'}`, tone: C.warn, sub: 'No failures. Cautions are worth a look before PDR/FRR.' }
            : { text: 'All checks pass', tone: C.ok, sub: 'Against the selected ruleset and the generic safety screens.' };
  const setRuleset = (id: RulesetId) => consoleActions.setWorkspace({ ruleset: id }, `Ruleset: ${id}`);
  const exportReport = (kind: 'html' | 'md') => {
    const inputs = buildReportInputs(verification);
    const base = projectFileName(inputs.vehicleName).replace(/\.astraea\.json$/, '');
    if (kind === 'html') downloadText(`${base}-verification.html`, verificationReportHtml(inputs), 'text/html');
    else downloadText(`${base}-verification.md`, verificationReportMarkdown(inputs), 'text/markdown');
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <StageHeader stage="verify" title="Verify" sub="Competition scorecard"
        info={<><p>The scorecard checks the design against the selected competition or certification ruleset, then Astraea's generic safety screens. Margin is the live value at liftoff with the motor loaded; everything else comes from the committed flight.</p><p>Confirm every threshold against your own year's handbook: rules change.</p></>}
        right={!candidateSelected ? <>
          <RulesetSummaryPill ruleset={ruleset} checks={checks} />
          <SelectField ariaLabel="Ruleset" width={230} value={workspace.ruleset ?? 'generic'} onChange={(v) => setRuleset(v as RulesetId)}
            options={[...Object.values(RULESETS).map((r) => ({ value: r.id, label: r.label })), { value: 'custom', label: 'Custom' }]} />
          <button type="button" className="ws-ghost inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] whitespace-nowrap" onClick={() => exportReport('html')}><Download size={12} aria-hidden="true" />PDR/FRR report</button>
          <button type="button" className="ws-ghost inline-flex h-7 items-center rounded-md px-2 text-[11.5px]" onClick={() => exportReport('md')} title="Export the verification summary as Markdown">.md</button>
        </> : undefined} />
      <div className="thin-scroll min-h-0 flex-1 overflow-auto" style={{ background: C.bg }}>
        <div className="mx-auto max-w-[1240px] space-y-3 p-4">
          {candidateSelected && <Note tone="warn" role="status"><strong>Checks not evaluated.</strong> The experimental candidate report has no pass/fail checks. Candidate computational/support statuses and observed-prefix readouts are in Flight.</Note>}
          {!candidateSelected && <p className="sr-only" role="status">{gateCountsText(gates)}</p>}
          {!candidateSelected && (
            <section className="ws-card flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4" data-verify-verdict>
              <div className="min-w-[260px] flex-1">
                <div className="ws-eyebrow">{ruleset.label}</div>
                <div className="mt-1 flex items-center gap-2.5">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: verdict.tone, boxShadow: `0 0 0 4px color-mix(in srgb, ${verdict.tone} 18%, transparent)` }} />
                  <span className="text-[20px] font-semibold tracking-[-0.015em]">{verdict.text}</span>
                </div>
                <div className="mt-1 text-[12px]" style={{ color: C.muted }}>{verdict.sub}</div>
              </div>
              <div className="flex items-stretch gap-0 divide-x divide-[var(--c-line)] rounded-lg" style={{ border: `1px solid ${C.line}` }}>
                {([['Pass', n('pass'), C.ok], ['Fail', fails, fails ? C.bad : C.dim], ['Caution', cautions, cautions ? C.warn : C.dim], [unknowns > 0 && hasRun ? 'Unknown' : 'Pending', unverified, unverified ? C.unknown : C.dim]] as const).map(([k, v, col]) => (
                  <div key={k} className="min-w-[78px] px-4 py-2 text-center">
                    <div className="font-geist-mono text-[20px] leading-none font-medium tnum" style={{ color: col }}>{v}</div>
                    <div className="mt-1 text-[10.5px] tracking-[0.06em] uppercase" style={{ color: C.dim }}>{k}</div>
                  </div>
                ))}
              </div>
              {!hasRun && <Button primary small onClick={() => { void s.run(); }} disabled={s.running || !s.native}><Play size={11} /> {s.running ? 'Running…' : 'Run simulation'}</Button>}
              <div data-run-provenance className="flex basis-full flex-wrap items-center gap-x-2.5 gap-y-1 pt-1 text-[11px]" style={{ color: C.dim, borderTop: `1px solid ${C.line}` }}>
                <span className="pt-2">Transonic / boattail <strong className="font-medium" style={{ color: C.muted }}>{transonicModelLabel(s.design.vehicle)}</strong></span>
                <span className="pt-2" aria-hidden="true">·</span>
                <span className="pt-2">US76 atmosphere (0–86 km)</span>
                <span className="pt-2" aria-hidden="true">·</span>
                {aboveMachScope
                  ? <span data-empirical-mach-caution className="pt-2 font-geist-mono" style={{ color: C.warn }}>Caution: peak M {maxMach.toFixed(2)} &gt; M {EMPIRICAL_MACH_LIMIT} empirical scope</span>
                  : <span className="pt-2">Empirical scope <span className="font-geist-mono" style={{ color: C.muted }}>M ≤ {EMPIRICAL_MACH_LIMIT}</span></span>}
                {verification.isStaged && <>
                  <span className="pt-2" aria-hidden="true">·</span>
                  <span className="pt-2" data-staging-lockout style={{ color: activeRun?.ignitionLockedOut ? C.warn : C.dim }}>
                    Ignition lockout <strong className="font-medium" style={{ color: activeRun?.ignitionLockedOut ? C.warn : C.muted }}>
                      {activeRun === undefined ? 'pending run' : activeRun.ignitionLockedOut ? `Locked out (${activeRun.ignitionTiltDeg?.toFixed(1) ?? '?'}°${activeRun.lockoutReason ? ` · ${activeRun.lockoutReason}` : ''})` : `Armed${activeRun.ignitionTiltDeg !== undefined ? ` (${activeRun.ignitionTiltDeg.toFixed(1)}°)` : ''}`}
                    </strong>
                  </span>
                  {booster && <>
                    <span className="pt-2" aria-hidden="true">·</span>
                    <span className="pt-2" data-booster-landing>Booster lands <strong className="font-geist-mono font-medium" style={{ color: C.muted }}>{show(booster.landingVelocity, 'speed', units, 1).text} {show(booster.landingVelocity, 'speed', units, 1).unit}</strong>, drift <strong className="font-geist-mono font-medium" style={{ color: C.muted }}>{show(booster.landingDistance, 'dist', units, 0).text} {show(booster.landingDistance, 'dist', units, 0).unit}</strong>{!booster.hasRecovery && <span style={{ color: C.warn }}> (ballistic)</span>}</span>
                  </>}
                </>}
                {verification.ensembleStale && <><span className="pt-2" aria-hidden="true">·</span><span className="pt-2" style={{ color: C.changed }}>Monte Carlo is from earlier inputs</span></>}
              </div>
            </section>
          )}
          {!candidateSelected && (
            <div className="@container">
            <div className="grid grid-cols-1 gap-3 @[980px]:grid-cols-[minmax(0,1fr)_340px]">
              <div className="space-y-3 min-w-0">
                <Card title={`Competition rules · ${ruleset.label}`} info={<><p>{ruleset.source}.</p><p>“Needs run” rows are judged from the committed flight. Margin rows are live.</p></>} bodyClassName="pb-1">
                  <ScoreTable rows={ruleRows} label="Ruleset checks" onFix={go} />
                  {ruleset.id === 'custom' && <div className="px-3.5 py-3"><RulesetPanel details /></div>}
                </Card>
                {gateRows.length > 0 && (
                  <Card title="Safety screens" info={<p>Astraea's generic checks for every design: static margin, rail exit, fin flutter, flight envelope, landing speed and run validity. Click a row for its full reasoning in the inspector.</p>} bodyClassName="pb-1">
                    <ScoreTable rows={gateRows} label="Safety screens" onFix={go} selected={sel} />
                  </Card>
                )}
                {verification.sections.length > 0 && ruleset.id !== 'custom' && (
                  <Card title="Recovery sections · landing energy" info={<p>Each nose cone and body tube starts a section unless coupled. Landing energy uses the nominal canopy Cd on flat circular area, without porosity or swing losses; real descents are often 15–30 % faster.</p>}>
                    <RulesetPanel details />
                  </Card>
                )}
              </div>
              <div className="min-w-0"><CopilotAdvisories /></div>
            </div>
            </div>
          )}
          {/* Validation is a different question from verification, so it looks different: model vs reality, not design vs requirement. */}
          <section className="ws-card px-4 py-3">
            <button type="button" data-validation-toggle aria-expanded={validationOpen} aria-controls={validationId} onClick={() => setValidationOpen(!validationOpen)} className="flex w-full items-center gap-2 text-left">
              <ChevronRight size={12} aria-hidden="true" className={`shrink-0 transition-transform${validationOpen ? ' rotate-90' : ''}`} style={{ color: C.dim }} />
              <FlaskConical size={14} color={C.s3} /><span className="text-[13px] font-medium">Validation</span>
              <span className="text-[12px]" style={{ color: C.dim }}>Compare against a real flight log, or calibrate drag to it</span>
            </button>
            <div id={validationId} hidden={!validationOpen} className="pt-3">
              <p className="mb-3 max-w-[680px] text-[12px] leading-relaxed" style={{ color: C.muted }}>Verification checks the design against requirements using the model. Validation checks the model against a real flight: load an altimeter or GPS log and compare apogee, velocity and descent rate. A drag fit to your own log reads Calibrated: fitted to one flight of this rocket, not a validation of Astraea's model.</p>
              <EvidenceStudio />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

const FIX: Record<string, { stage: StageRef; hint: string }> = {
  static_margin: { stage: 'airframe', hint: 'Move mass forward, or change fin span or position.' },
  rail_exit: { stage: 'mission', hint: 'Use a longer rail, or a motor with more thrust at liftoff.' },
  flutter: { stage: 'aero', hint: 'Thicker fins, a stiffer material, a tested shear modulus, or less speed.' },
  envelope: { stage: 'flight', hint: 'Check where Mach or angle of attack left the modeled range.' },
  landing_speed: { stage: 'recovery', hint: 'A larger main parachute or a higher drag coefficient lowers touchdown speed.' },
  validity: { stage: 'build', hint: 'The engine flagged this run; inspect Build → Trace JSON or review Flight conditions.' }
};

const STAGE_LABEL: Record<StageRef, string> = { design: 'Design', mission: 'Mission & Weather', airframe: 'Design', motor: 'Motor', aero: 'Aero', flight: 'Flight', recovery: 'Recovery', verify: 'Verify', build: 'Build' };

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
          <Button small onClick={() => s.set({ stage: fix.stage })}>Go to {STAGE_LABEL[fix.stage]} <ArrowRight size={12} /></Button>
        </InspectorSection>
      )}
    </div>
  );
}

function GateStatusLine({ g }: { g: Gate }) {
  return <span className="inline-flex items-center gap-2 text-[12px]"><GateStatusText status={g.status} /></span>;
}
