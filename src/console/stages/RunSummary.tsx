/**
 * After a run, the answer first: predicted apogee against the mission target
 * and the difference, then the first check that still needs attention with
 * what to do about it. Everything else stays one click away (Verify, the
 * results table).
 */
import { AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { runName, useWS, type StageRef } from '../store';
import { fixOf, goToFix, STAGE_LABEL } from './verifyFix';
import { useVerificationData } from './RulesetPanel';
import { C } from '../kit/theme';
import { ResultValue, ValueUnit } from '../kit/Value';
import { GateStatusText } from '../kit/Status';
import type { FlightRun, Gate } from '../data/contract';
import { DRIFT_FIX_HINT } from '../../application/driftGates';
import { apogeeTolerancePctOf } from '../../application/mission';
import type { VerdictEntry, VerdictStatus } from '../../application/verificationVerdict';

const ORDER: Gate['status'][] = ['fail', 'invalid', 'unknown', 'caution'];
const ENTRY_ORDER: VerdictStatus[] = ['fail', 'invalid', 'unknown', 'needs-run', 'caution'];

const RULE_FIX_STAGE: Readonly<Record<string, { stage: StageRef; hint: string }>> = {
  'rule:railExitMinMps': { stage: 'motor', hint: 'Use a longer rail, or a motor with more thrust off the pad.' },
  'rule:marginMinCal': { stage: 'airframe', hint: 'Move mass forward, or increase fin span or root chord.' },
  'rule:marginMaxCal': { stage: 'airframe', hint: 'Trim fin area or nose ballast to fly closer to 2 cal.' },
  'rule:driftMaxM': { stage: 'recovery', hint: DRIFT_FIX_HINT },
  'rule:descentTimeMaxS': { stage: 'recovery', hint: 'Fall faster under drogue: smaller drogue, lower main altitude.' },
  'rule:landingSpeedMaxMps': { stage: 'recovery', hint: 'A larger main parachute or a higher Cd lowers touchdown speed.' },
  'rule:sectionEnergyMaxJ': { stage: 'recovery', hint: 'Larger main, or put the heaviest section on its own chute.' },
  'rule:apogee': { stage: 'motor', hint: 'Change motor or ballast to bring apogee into the band.' },
};

/** The first check that still needs attention: failures, then invalid-run checks, then unknowns, then cautions. */
export function firstOpenFinding(gates: Gate[]): Gate | null {
  for (const status of ORDER) {
    const hit = gates.find((g) => g.status === status);
    if (hit) return hit;
  }
  return null;
}

/** First open combined verification entry, matching Verify's qualified verdict order. */
export function firstOpenVerdictEntry(entries: readonly VerdictEntry[]): VerdictEntry | null {
  for (const status of ENTRY_ORDER) {
    const hit = entries.find((e) => e.status === status);
    if (hit) return hit;
  }
  return null;
}

export function RunSummaryStrip({ run, stale, checksNoun = 'checks' }: { run: FlightRun; stale: boolean; checksNoun?: string }) {
  const s = useWS();
  const verification = useVerificationData();
  const target = s.design.mission.targetApogeeM;
  const tolPct = apogeeTolerancePctOf(s.design.mission);
  const apogee = run.summary.apogee.value;
  const pct = target !== undefined && target > 0 && Number.isFinite(apogee) ? ((apogee - target) / target) * 100 : null;
  const openEntry = firstOpenVerdictEntry(verification.entries);
  const matchingGate = openEntry ? verification.qualifiedGates.find((q) => q.gate.id === openEntry.key)?.gate : undefined;
  const fix = openEntry
    ? (matchingGate && openEntry.status !== 'needs-run' ? fixOf({ ...matchingGate, status: openEntry.status as Gate['status'] }) : null)
      ?? RULE_FIX_STAGE[openEntry.key]
      ?? openEntry.sources.map((src) => RULE_FIX_STAGE[src]).find((f) => f !== undefined)
      ?? { stage: 'verify' as StageRef, hint: 'Inspect Verify for full requirement details.' }
    : null;
  const { verdict, counts } = verification;
  return (
    <section aria-label="Run summary" data-run-summary className="@container flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] whitespace-nowrap" style={{ opacity: stale ? 0.7 : 1 }}>
      <span className="shrink-0 font-medium">{runName(run)}{stale && <span className="ml-1 text-[11px] font-normal" style={{ color: C.changed }}>· design changed since</span>}</span>
      <span className="flex shrink-0 items-baseline gap-1.5">
        Apogee <ResultValue r={run.summary.apogee} label="Predicted apogee" />
        {/* The strip drops detail by the room it has (0.12 audit), lowest priority first; screen readers keep all of it. */}
        {target !== undefined && <span className="sr-only @min-[500px]:not-sr-only @min-[500px]:inline-flex @min-[500px]:items-baseline @min-[500px]:gap-1.5"><span style={{ color: C.dim }}>vs target</span> <ValueUnit value={target} kind="dist" /></span>}
        {pct !== null && <span className="font-geist-mono text-[11.5px]" style={{ color: Math.abs(pct) <= tolPct ? C.ok : C.changed }}>({pct >= 0 ? '+' : '−'}{Math.abs(pct).toFixed(1)}%{Math.abs(pct) <= tolPct ? <span className="sr-only @min-[800px]:not-sr-only">, within {tolPct}%</span> : ''})</span>}
      </span>
      {verdict.kind === 'stale' ? (
        <span className="inline-flex items-center gap-1.5" data-run-summary-verdict="stale" style={{ color: C.changed }}>
          <AlertTriangle size={13} aria-hidden="true" />Out of date · rerun to re-check
        </span>
      ) : openEntry ? (
        <span className="flex min-w-0 flex-1 basis-[180px] items-center gap-2" data-first-finding={openEntry.key}>
          {/* On a narrow strip the prefix is for screen readers only: the status word beside the label says the same. */}
          <span className="sr-only shrink-0 @min-[800px]:not-sr-only" style={{ color: C.dim }}>{openEntry.status === 'caution' ? 'Worth a look:' : 'First to fix:'}</span>
          {/* The label truncates before its status and Go-to button, which stay on screen at 1280 px (0.12 audit). */}
          <span className="min-w-[3.5em] truncate font-medium" title={openEntry.label}>{openEntry.label}</span>
          <span className="shrink-0">
            {openEntry.status === 'needs-run' ? (
              <span data-gate-status="needs-run" className="shrink-0 rounded px-1.5 py-px text-[10.5px] font-medium" style={{ color: C.unknown, border: `1px solid color-mix(in srgb, ${C.unknown} 35%, transparent)` }}>Needs run</span>
            ) : (
              <GateStatusText status={openEntry.status as Gate['status']} />
            )}
          </span>
          {fix && <button type="button" onClick={() => goToFix(fix.stage, openEntry.key)} aria-label={`Go to ${STAGE_LABEL[fix.stage]}`} title={`Go to ${STAGE_LABEL[fix.stage]}`} className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] hover:bg-white/5 @min-[700px]:px-2" style={{ border: `1px solid ${C.line}`, color: C.accent }}><span className="hidden @min-[700px]:inline">Go to {STAGE_LABEL[fix.stage]}</span> <ArrowRight size={11} /></button>}
          {fix && <span className="hidden min-w-0 truncate @min-[900px]:block" style={{ color: C.muted }} title={fix.hint}>{fix.hint}</span>}
        </span>
      ) : verdict.kind === 'pass' ? (
        <span className="inline-flex items-center gap-1.5" data-run-summary-verdict="pass" style={{ color: C.ok }}><CheckCircle2 size={13} aria-hidden="true" />All {counts.pass} {checksNoun} passed</span>
      ) : verdict.kind === 'caution' ? (
        <span className="inline-flex items-center gap-1.5" data-run-summary-verdict="caution" style={{ color: C.warn }}><AlertTriangle size={13} aria-hidden="true" />{verdict.title}</span>
      ) : null}
    </section>
  );
}
