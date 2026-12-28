/**
 * One qualification and verdict rule for every verification surface: the
 * Verify scorecard, its header pill, the status bar, Build's pre-export list
 * and the exported PDR/FRR report. Each surface counts the same qualified
 * results, so a failed rule can never disappear from one of them.
 *
 * Qualification happens once, before anything is counted or rendered:
 * - a flight-derived rule with no current run reads "needs run";
 * - a flight-derived pass from a run whose validity is not PASS reads
 *   "unknown" (the engine does not vouch for it);
 * - a flight check from a run of an earlier design reads "needs run".
 * A failure is never softened by qualification.
 *
 * Generic safety screens and competition rules that measure the same
 * quantity are combined into one entry carrying the stricter outcome, so the
 * overall count neither double-counts nor drops a failure.
 */
import { RAIL_EXIT_MARGIN_RULESETS, type RuleCheck, type RulesetId } from './rulesets';

export type QualifiedCheckStatus = RuleCheck['status'] | 'needs-run';
export type VerdictStatus = QualifiedCheckStatus | 'invalid' | 'n/a';

export interface QualifiedRuleCheck extends Omit<RuleCheck, 'status'> {
  status: QualifiedCheckStatus;
  /** The ruleset's own evaluation before qualification. */
  rawStatus?: RuleCheck['status'];
  /** Why the status differs from the raw evaluation. */
  qualifier?: string;
}

/** Rules judged live from stability (no flight needed). */
export const LIVE_RULE_IDS: ReadonlySet<string> = new Set(['marginMinCal', 'marginMaxCal']);

/** Competition rules that measure the same quantity as a generic safety screen. */
export const RULE_TO_GATE: Readonly<Record<string, string>> = {
  marginMinCal: 'static_margin',
  marginMaxCal: 'static_margin',
  railExitMinMps: 'rail_exit',
  landingSpeedMaxMps: 'landing_speed',
  driftMaxM: 'drift_radius',
};

/** Gates judged live (no flight needed); every other gate comes from the committed run. */
export const LIVE_GATE_IDS: ReadonlySet<string> = new Set(['static_margin', 'geometry_sanity']);

export interface RuleQualificationContext {
  /** A run of the current inputs is available. */
  hasRun: boolean;
  /** That run's engine validity (PASS, FAIL, UNKNOWN, NOT_APPLICABLE). */
  validity?: string;
  /** Selected ruleset ID (used to qualify rail-exit stability rules honestly). */
  rulesetId?: RulesetId;
}

export function qualifyRuleChecks(checks: readonly RuleCheck[], ctx: RuleQualificationContext): QualifiedRuleCheck[] {
  const railExitMarginRule = ctx.rulesetId !== undefined && RAIL_EXIT_MARGIN_RULESETS.has(ctx.rulesetId);
  return checks.map((c) => {
    const isRailExitMargin = c.id === 'marginMinCal' && railExitMarginRule;
    if (LIVE_RULE_IDS.has(c.id) && !isRailExitMargin) return { ...c, rawStatus: c.status };
    if (!ctx.hasRun && c.status !== 'fail' && c.status !== 'caution') {
      return {
        ...c,
        status: 'needs-run',
        rawStatus: c.status,
        qualifier: isRailExitMargin
          ? 'Rule applies at rail exit; needs a valid flight run of the current design (checked from loaded liftoff static margin as proxy).'
          : 'Needs a flight run of the current design.',
      };
    }
    if (ctx.hasRun && ctx.validity !== undefined && ctx.validity !== 'PASS' && c.status === 'pass') {
      return {
        ...c,
        status: 'unknown',
        rawStatus: c.status,
        qualifier: isRailExitMargin
          ? `Run validity is ${ctx.validity}; rail-exit stability rule is not vouched until the run stays inside the engine envelope.`
          : `Run validity is ${ctx.validity}; flight-derived rules are not vouched until the run stays inside the engine envelope.`,
      };
    }
    if (isRailExitMargin && c.status === 'pass') {
      return { ...c, rawStatus: c.status, qualifier: 'Checked with loaded liftoff static margin as proxy for rail exit.' };
    }
    return { ...c, rawStatus: c.status };
  });
}

export interface GateLike {
  id: string;
  label: string;
  status: VerdictStatus;
}

export interface QualifiedGate<G extends GateLike = GateLike> {
  gate: G;
  status: VerdictStatus;
  qualifier?: string;
}

/** A flight gate from a run of earlier inputs is not a result for this design. */
export function qualifyGates<G extends GateLike>(gates: readonly G[], ctx: { outdated: boolean }): QualifiedGate<G>[] {
  return gates.map((gate) => {
    if (ctx.outdated && !LIVE_GATE_IDS.has(gate.id)) {
      return { gate, status: 'needs-run', qualifier: `From a run of earlier inputs (was ${gate.status}); run again to re-check.` };
    }
    return { gate, status: gate.status };
  });
}

/** Higher is stricter. A failure always wins; an unverified result beats a caution or a pass. */
export const SEVERITY: Readonly<Record<VerdictStatus, number>> = {
  fail: 7,
  invalid: 6,
  unknown: 5,
  'needs-run': 4,
  caution: 3,
  pass: 2,
  info: 1,
  'n/a': 0,
};

export function stricter(a: VerdictStatus, b: VerdictStatus): VerdictStatus {
  return SEVERITY[b] > SEVERITY[a] ? b : a;
}

export interface VerdictEntry {
  key: string;
  label: string;
  status: VerdictStatus;
  /** Every check folded into this entry: gate ids and `rule:<id>`. */
  sources: string[];
}

/**
 * The overall check list: each safety screen, with any equivalent rule folded
 * in at the stricter outcome, then every rule that has no equivalent screen.
 */
export function combineChecks(gates: readonly { id: string; label: string; status: VerdictStatus }[], rules: readonly { id: string; label: string; status: VerdictStatus }[]): VerdictEntry[] {
  const entries: VerdictEntry[] = gates.map((g) => ({ key: g.id, label: g.label, status: g.status, sources: [g.id] }));
  const byKey = new Map(entries.map((e) => [e.key, e]));
  for (const r of rules) {
    const target = byKey.get(RULE_TO_GATE[r.id] ?? '');
    if (target !== undefined) {
      target.status = stricter(target.status, r.status);
      target.sources.push(`rule:${r.id}`);
    } else {
      entries.push({ key: `rule:${r.id}`, label: r.label, status: r.status, sources: [`rule:${r.id}`] });
    }
  }
  return entries;
}

export interface VerdictCounts {
  total: number;
  pass: number;
  /** Failures, including run-invalid screens. */
  fail: number;
  caution: number;
  unknown: number;
  needsRun: number;
  info: number;
}

export function countVerdict(entries: readonly { status: VerdictStatus }[]): VerdictCounts {
  const counts: VerdictCounts = { total: entries.length, pass: 0, fail: 0, caution: 0, unknown: 0, needsRun: 0, info: 0 };
  for (const e of entries) {
    if (e.status === 'pass') counts.pass++;
    else if (e.status === 'fail' || e.status === 'invalid') counts.fail++;
    else if (e.status === 'caution') counts.caution++;
    else if (e.status === 'unknown') counts.unknown++;
    else if (e.status === 'needs-run') counts.needsRun++;
    else counts.info++;
  }
  return counts;
}

export type VerdictKind = 'fail' | 'stale' | 'needs-run' | 'unknown' | 'pending' | 'caution' | 'pass' | 'empty';

export interface Verdict {
  kind: VerdictKind;
  title: string;
  detail: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One verdict from the counts. A failure is never hidden behind "out of date" or "needs a run". */
export function overallVerdict(
  counts: VerdictCounts,
  ctx: { hasRun: boolean; outdated: boolean; apogeeOutOfBand?: boolean },
): Verdict {
  if (counts.fail > 0) {
    return {
      kind: 'fail',
      title: `${plural(counts.fail, 'check')} failing`,
      detail: ctx.outdated
        ? 'Flight results are from an earlier design and are not counted; run again to re-check the rest.'
        : !ctx.hasRun
          ? 'Flight checks still need a run of this design.'
          : 'Each failing row says what to change and where.',
    };
  }
  if (ctx.outdated) return { kind: 'stale', title: 'Out of date', detail: 'The design changed since the last run; its flight results are not counted.' };
  if (!ctx.hasRun) return { kind: 'needs-run', title: 'Needs a flight run', detail: 'Stability is checked live; rail exit, recovery and flutter need a simulation.' };
  if (counts.unknown > 0) return { kind: 'unknown', title: `${plural(counts.unknown, 'check')} not verified`, detail: 'The run left the modeled envelope or lacked an input; inspect the unknown rows before relying on this flight.' };
  if (counts.needsRun > 0) return { kind: 'pending', title: `${plural(counts.needsRun, 'check')} pending`, detail: 'Some checks still need a current result.' };
  if (counts.total === 0) return { kind: 'empty', title: 'No checks evaluated', detail: 'Nothing was judged against a requirement.' };
  if (counts.caution > 0) {
    return {
      kind: 'caution',
      title: `Passing with ${plural(counts.caution, 'caution')}`,
      detail: ctx.apogeeOutOfBand
        ? 'No failures. Cautions are worth a look before PDR/FRR, and predicted apogee is outside the competition target band.'
        : 'No failures. Cautions are worth a look before PDR/FRR.',
    };
  }
  if (ctx.apogeeOutOfBand) {
    return {
      kind: 'caution',
      title: 'Safety checks pass · apogee outside target band',
      detail: 'No failures, but predicted apogee is outside the competition target band.',
    };
  }
  return { kind: 'pass', title: 'All checks pass', detail: 'Against the selected ruleset and the generic safety screens.' };
}

/** Short counts text shared by the status bar, screen readers and the report. */
export function verdictCountsText(c: VerdictCounts): string {
  const parts = [`${c.pass} passed`];
  if (c.caution > 0) parts.push(`${c.caution} caution`);
  parts.push(`${c.fail} failed`);
  if (c.unknown > 0) parts.push(`${c.unknown} unknown`);
  if (c.needsRun > 0) parts.push(`${c.needsRun} need a run`);
  return parts.join(' · ');
}
