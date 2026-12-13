/**
 * After a run, the answer first: predicted apogee against the mission target
 * and the difference, then the first check that still needs attention with
 * what to do about it. Everything else stays one click away (Verify, the
 * results table).
 */
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { runName, useWS } from '../store';
import { useGates } from '../gates';
import { fixOf } from './Verify';
import { C } from '../kit/theme';
import { ResultValue, ValueUnit } from '../kit/Value';
import { GateStatusText } from '../kit/Status';
import type { FlightRun, Gate } from '../data/contract';

const ORDER: Gate['status'][] = ['fail', 'invalid', 'unknown', 'caution'];

/** The first check that still needs attention: failures, then invalid-run checks, then unknowns, then cautions. */
export function firstOpenFinding(gates: Gate[]): Gate | null {
  for (const status of ORDER) {
    const hit = gates.find((g) => g.status === status);
    if (hit) return hit;
  }
  return null;
}

export function RunSummaryStrip({ run, stale }: { run: FlightRun; stale: boolean }) {
  const s = useWS();
  const gates = useGates();
  const target = s.design.mission.targetApogeeM;
  const apogee = run.summary.apogee.value;
  const pct = target > 0 && Number.isFinite(apogee) ? ((apogee - target) / target) * 100 : null;
  const finding = firstOpenFinding(gates);
  const fix = finding ? fixOf(finding) : null;
  const passed = gates.filter((g) => g.status === 'pass').length;
  return (
    <section aria-label="Run summary" data-run-summary className="@container flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] whitespace-nowrap" style={{ opacity: stale ? 0.7 : 1 }}>
      <span className="shrink-0 font-medium">{runName(run)}{stale && <span className="ml-1 text-[11px] font-normal" style={{ color: C.changed }}>· design changed since</span>}</span>
      <span className="flex shrink-0 items-baseline gap-1.5">
        Apogee <ResultValue r={run.summary.apogee} label="Predicted apogee" />
        {/* The strip drops detail by the room it has (0.12 audit), lowest priority first; screen readers keep all of it. */}
        <span className="sr-only @min-[500px]:not-sr-only @min-[500px]:inline-flex @min-[500px]:items-baseline @min-[500px]:gap-1.5"><span style={{ color: C.dim }}>vs target</span> <ValueUnit value={target} kind="dist" /></span>
        {pct !== null && <span className="font-geist-mono text-[11.5px]" style={{ color: Math.abs(pct) <= 5 ? C.ok : C.changed }}>({pct >= 0 ? '+' : '−'}{Math.abs(pct).toFixed(1)}%{Math.abs(pct) <= 5 ? <span className="sr-only @min-[800px]:not-sr-only">, within 5%</span> : ''})</span>}
      </span>
      {finding ? (
        <span className="flex min-w-0 flex-1 basis-[180px] items-center gap-2" data-first-finding={finding.id}>
          {/* On a narrow strip the prefix is for screen readers only: the status word beside the label says the same. */}
          <span className="sr-only shrink-0 @min-[800px]:not-sr-only" style={{ color: C.dim }}>{finding.status === 'caution' ? 'Worth a look:' : 'First to fix:'}</span>
          {/* The label truncates before its status and Go-to button, which stay on screen at 1280 px (0.12 audit). */}
          <span className="min-w-[3.5em] truncate font-medium" title={finding.label}>{finding.label}</span><span className="shrink-0"><GateStatusText status={finding.status} /></span>
          {fix && <button type="button" onClick={() => s.set({ stage: fix.stage })} aria-label={`Go to ${fix.stage[0].toUpperCase() + fix.stage.slice(1)}`} title={`Go to ${fix.stage[0].toUpperCase() + fix.stage.slice(1)}`} className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] hover:bg-white/5 @min-[700px]:px-2" style={{ border: `1px solid ${C.line}`, color: C.accent }}><span className="hidden @min-[700px]:inline">Go to {fix.stage[0].toUpperCase() + fix.stage.slice(1)}</span> <ArrowRight size={11} /></button>}
          {fix && <span className="hidden min-w-0 truncate @min-[900px]:block" style={{ color: C.muted }} title={fix.hint}>{fix.hint}</span>}
        </span>
      ) : gates.length > 0 ? (
        <span className="inline-flex items-center gap-1.5" style={{ color: C.ok }}><CheckCircle2 size={13} aria-hidden="true" />All {passed} checks passed</span>
      ) : null}
    </section>
  );
}
