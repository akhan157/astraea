/**
 * The verification verdict for surfaces outside Verify (status bar, stage
 * rail). It reads the same qualified, combined entries as the Verify
 * scorecard and the exported report, so no surface can show zero failures
 * while a competition rule fails.
 */
import { AlertTriangle, CheckCircle2, CircleAlert, CircleHelp, XCircle } from 'lucide-react';
import { C } from '../kit/theme';
import { verdictCountsText } from '../../application/verificationVerdict';
import { useVerificationData } from './RulesetPanel';

export function useVerificationVerdict() {
  const d = useVerificationData();
  return { counts: d.counts, verdict: d.verdict, entries: d.entries, failing: d.counts.fail > 0 };
}

/** Drop-in replacement for `GateSummary` that counts ruleset checks too. */
export function VerificationCountsSummary() {
  const { counts: c } = useVerificationVerdict();
  return (
    <span data-verification-counts className="inline-flex items-center gap-2.5 text-[11px]" aria-label={verdictCountsText(c)}>
      <span className="inline-flex items-center gap-1" style={{ color: C.ok }}><CheckCircle2 size={11} aria-hidden="true" />{c.pass} passed</span>
      {c.caution > 0 && <span className="inline-flex items-center gap-1" style={{ color: C.warn }}><CircleAlert size={11} aria-hidden="true" />{c.caution} caution</span>}
      <span className="inline-flex items-center gap-1" style={{ color: c.fail ? C.bad : C.dim }}><XCircle size={11} aria-hidden="true" />{c.fail} failed</span>
      {c.unknown > 0 && <span className="inline-flex items-center gap-1" style={{ color: C.unknown }}><CircleHelp size={11} aria-hidden="true" />{c.unknown} unknown</span>}
      {c.needsRun > 0 && <span className="inline-flex items-center gap-1" style={{ color: C.unknown }}><AlertTriangle size={11} aria-hidden="true" />{c.needsRun} need a run</span>}
    </span>
  );
}
