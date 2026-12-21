/**
 * Prediction bands and landing-boundary containment from a classified Monte
 * Carlo ledger. Only supported nominal terminal runs count (the same strict
 * denominator as the landing footprint); every other run stays in the ledger.
 *
 * These are sample statistics of the declared input dispersions. They become
 * a calibrated prediction interval only when the ensemble includes the model
 * discrepancy (drag σ) derived from measured flights: see
 * `docs/accuracy.md` and `uncertaintyBand.ts`.
 */
import type { MonteCarloOutcomeCounts, MonteCarloRunOutcome } from '../sim/monteCarlo';

export interface Band { p10: number; p50: number; p90: number; n: number }

/** Nearest-rank percentile of a sorted sample (same rule as the engine's containment radii). */
export function percentileSorted(sorted: readonly number[], pct: number): number {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[idx];
}

function bandOf(values: number[]): Band | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (v.length === 0) return null;
  return { p10: percentileSorted(v, 10), p50: percentileSorted(v, 50), p90: percentileSorted(v, 90), n: v.length };
}

const eligible = (runs: readonly MonteCarloRunOutcome[]) => runs.filter((r) => r.outcome === 'supported-nominal-terminal');

export function apogeeBand(runs: readonly MonteCarloRunOutcome[]): Band | null {
  return bandOf(eligible(runs).map((r) => r.apogeeM ?? NaN));
}

export function landingSpeedBand(runs: readonly MonteCarloRunOutcome[]): Band | null {
  return bandOf(eligible(runs).map((r) => r.landingSpeedMps ?? NaN));
}

/** Descent rate at touchdown; null for ensembles recorded before the engine reported it. */
export function descentRateBand(runs: readonly MonteCarloRunOutcome[]): Band | null {
  return bandOf(eligible(runs).map((r) => r.landingDescentRateMps ?? NaN));
}

export interface Containment {
  /** Distance from the PAD (not the cloud mean) containing 50/90/99 % of samples. */
  p50: number;
  p90: number;
  p99: number;
  /** Samples inside the boundary, and the fraction of the eligible total. */
  inside: number;
  total: number;
  fraction: number;
  /** Farthest sample from the pad. */
  max: number;
}

/** Containment of eligible landings about the pad against a boundary radius. */
export function padContainment(points: ReadonlyArray<{ x: number; y: number }>, radiusM: number | undefined): Containment | null {
  const d = points.map((p) => Math.hypot(p.x, p.y)).filter(Number.isFinite).sort((a, b) => a - b);
  if (d.length === 0) return null;
  const inside = radiusM === undefined ? d.length : d.filter((x) => x <= radiusM).length;
  return {
    p50: percentileSorted(d, 50), p90: percentileSorted(d, 90), p99: percentileSorted(d, 99),
    inside, total: d.length, fraction: inside / d.length, max: d[d.length - 1],
  };
}

export type WaiverVerdictStatus = 'inside' | 'partial' | 'outside' | 'incomplete' | 'no-waiver' | 'no-samples';

export interface WaiverContainmentInput {
  /** Classified per-run ledger (preferred; counts and eligible points are derived when omitted). */
  runs?: readonly MonteCarloRunOutcome[];
  /** Explicit outcome counts; derived from `runs` when omitted. */
  counts?: Partial<MonteCarloOutcomeCounts>;
  /** Eligible supported nominal terminal landing coordinates; derived from `runs` when omitted. */
  eligiblePoints?: ReadonlyArray<{ x: number; y: number }>;
  /** Waiver boundary radius around the pad in meters. Undefined or non-positive yields `'no-waiver'`. */
  waiverRadiusM: number | undefined;
}

export interface WaiverExcludedCounts {
  total: number;
  unsupportedNominalTouchdown: number;
  nonNominalImpact: number;
  timeLimitEndpoint: number;
  computationalFailure: number;
  unaccounted: number;
}

export interface WaiverContainmentVerdict {
  /**
   * Canonical waiver verdict:
   * - `'inside'` ONLY when `requested > 0`, `supportedNominalTerminal === requested`,
   *   `excluded.total === 0`, and zero supported runs breach `waiverRadiusM`
   *   (`outsideBoundary === 0` and `inside === requested`).
   * - `'outside'` when P90 exceeds `waiverRadiusM` (severe waiver breach).
   * - `'incomplete'` when `supportedNominalTerminal < requested` or `excluded.total > 0`
   *   (while P90 of supported runs is not already outside).
   * - `'partial'` when every requested run is supported nominal terminal and P90 is inside,
   *   but at least one run (or P99) breaches `waiverRadiusM`.
   * - `'no-samples'` when zero supported nominal terminal samples exist.
   * - `'no-waiver'` when no valid positive `waiverRadiusM` is configured.
   */
  status: WaiverVerdictStatus;
  /** True ONLY when `status === 'inside'`. */
  allInside: boolean;
  /** Total requested runs in the ensemble. */
  requested: number;
  /** Supported nominal terminal runs included in the footprint. */
  supportedNominalTerminal: number;
  /** Supported nominal terminal runs landing within `waiverRadiusM`. */
  inside: number;
  /** Supported nominal terminal runs landing outside `waiverRadiusM`. */
  outsideBoundary: number;
  /** `inside / requested` (0 when `requested === 0`). */
  fractionOfRequested: number;
  /** `inside / supportedNominalTerminal` (0 when `supportedNominalTerminal === 0`). */
  fractionOfSupported: number;
  /** Excluded / missing run counts that cannot be ignored when judging containment. */
  excluded: WaiverExcludedCounts;
  /** Pad containment over supported nominal terminal landings, or null when none. */
  containment: Containment | null;
  /** Concise human-readable verdict reporting `X of N requested` plus any excluded counts. */
  summary: string;
  /** Breakdown of excluded runs (ballistic/non-nominal, timeout, unsupported, failed), or null if none. */
  excludedSummary: string | null;
}

function plural(n: number, singular: string, pluralWord = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

function formatExcludedSummary(excluded: WaiverExcludedCounts): string | null {
  if (excluded.total === 0) return null;
  const parts: string[] = [];
  if (excluded.nonNominalImpact > 0) parts.push(plural(excluded.nonNominalImpact, 'ballistic/non-nominal impact'));
  if (excluded.timeLimitEndpoint > 0) parts.push(plural(excluded.timeLimitEndpoint, 'timeout'));
  if (excluded.unsupportedNominalTouchdown > 0) parts.push(plural(excluded.unsupportedNominalTouchdown, 'unsupported touchdown'));
  if (excluded.computationalFailure > 0) parts.push(plural(excluded.computationalFailure, 'computational failure'));
  if (excluded.unaccounted > 0) parts.push(plural(excluded.unaccounted, 'uncompleted run'));
  return parts.length > 0 ? `${excluded.total} excluded (${parts.join(', ')})` : `${excluded.total} excluded`;
}

/**
 * Canonical Monte Carlo waiver-containment evaluator.
 *
 * Fail-closed denominator contract: never returns `'inside'` when
 * `supportedNominalTerminal < requested`, when any non-nominal / timeout /
 * unsupported / failed run occurred, or when any landing breaches the waiver
 * radius. Always reports containment against `requested` runs alongside
 * excluded ballistic/timeout counts.
 */
export function evaluateWaiverContainment(input: WaiverContainmentInput): WaiverContainmentVerdict {
  const runs = input.runs;
  let derivedSupported = 0;
  let derivedUnsupported = 0;
  let derivedNonNominal = 0;
  let derivedTimeout = 0;
  let derivedFailure = 0;
  if (runs) {
    for (const r of runs) {
      switch (r.outcome) {
        case 'supported-nominal-terminal': derivedSupported += 1; break;
        case 'unsupported-nominal-touchdown': derivedUnsupported += 1; break;
        case 'non-nominal-impact': derivedNonNominal += 1; break;
        case 'time-limit-endpoint': derivedTimeout += 1; break;
        case 'computational-failure': derivedFailure += 1; break;
      }
    }
  }

  const points: ReadonlyArray<{ x: number; y: number }> = input.eligiblePoints
    ?? (runs ? eligible(runs).flatMap((r) => (r.endpoint ? [r.endpoint] : [])) : []);

  const validWaiver = input.waiverRadiusM !== undefined && Number.isFinite(input.waiverRadiusM) && input.waiverRadiusM > 0;
  const containment = padContainment(points, validWaiver ? input.waiverRadiusM : undefined);

  const unsupportedNominalTouchdown = Math.max(0, input.counts?.unsupportedNominalTouchdown ?? derivedUnsupported);
  const nonNominalImpact = Math.max(0, input.counts?.nonNominalImpact ?? derivedNonNominal);
  const timeLimitEndpoint = Math.max(0, input.counts?.timeLimitEndpoint ?? derivedTimeout);
  const computationalFailure = Math.max(0, input.counts?.computationalFailure ?? derivedFailure);
  const classifiedExcluded = unsupportedNominalTouchdown + nonNominalImpact + timeLimitEndpoint + computationalFailure;

  const supportedNominalTerminal = Math.max(
    0,
    input.counts?.supportedNominalTerminal ?? (runs ? derivedSupported : (containment?.total ?? 0)),
  );
  const requested = Math.max(
    0,
    input.counts?.requested ?? (runs ? runs.length : supportedNominalTerminal + classifiedExcluded),
  );
  const unaccounted = Math.max(0, requested - supportedNominalTerminal - classifiedExcluded);
  const excludedTotal = classifiedExcluded + unaccounted;

  const excluded: WaiverExcludedCounts = {
    total: excludedTotal,
    unsupportedNominalTouchdown,
    nonNominalImpact,
    timeLimitEndpoint,
    computationalFailure,
    unaccounted,
  };
  const excludedSummary = formatExcludedSummary(excluded);

  const inside = validWaiver && containment ? containment.inside : 0;
  const outsideBoundary = validWaiver && containment ? containment.total - containment.inside : 0;
  const fractionOfRequested = requested > 0 ? inside / requested : 0;
  const fractionOfSupported = supportedNominalTerminal > 0 ? inside / supportedNominalTerminal : 0;

  if (!validWaiver) {
    const summary = requested > 0
      ? `${supportedNominalTerminal} of ${requested} requested runs supported${excludedSummary ? `; ${excludedSummary}` : ''} (no waiver boundary set).`
      : 'No waiver boundary set.';
    return {
      status: 'no-waiver',
      allInside: false,
      requested,
      supportedNominalTerminal,
      inside: 0,
      outsideBoundary: 0,
      fractionOfRequested: 0,
      fractionOfSupported: 0,
      excluded,
      containment,
      summary,
      excludedSummary,
    };
  }

  if (requested === 0 || containment === null || containment.total === 0 || supportedNominalTerminal === 0) {
    const summary = requested > 0
      ? `0 of ${requested} requested runs inside boundary${excludedSummary ? `; ${excludedSummary}` : ''}.`
      : 'No dispersion samples available.';
    return {
      status: 'no-samples',
      allInside: false,
      requested,
      supportedNominalTerminal,
      inside: 0,
      outsideBoundary: 0,
      fractionOfRequested: 0,
      fractionOfSupported: 0,
      excluded,
      containment: null,
      summary,
      excludedSummary,
    };
  }

  const radius = input.waiverRadiusM!;
  const anyWaiverBreach = outsideBoundary > 0 || containment.max > radius || containment.p99 > radius;
  const p90Outside = containment.p90 > radius;
  const completeSupported = supportedNominalTerminal >= requested && containment.total >= requested && excludedTotal === 0;

  let status: WaiverVerdictStatus;
  if (completeSupported && !anyWaiverBreach) {
    status = 'inside';
  } else if (p90Outside) {
    status = 'outside';
  } else if (!completeSupported) {
    status = 'incomplete';
  } else {
    status = 'partial';
  }

  const pct = (fractionOfRequested * 100).toFixed(1);
  const baseLine = `${inside} of ${requested} requested runs (${pct}%) inside boundary`;
  const detailParts: string[] = [];
  if (outsideBoundary > 0) detailParts.push(`${plural(outsideBoundary, 'waiver breach', 'waiver breaches')}`);
  if (excludedSummary) detailParts.push(excludedSummary);
  const summary = detailParts.length > 0 ? `${baseLine}; ${detailParts.join('; ')}.` : `${baseLine}.`;

  return {
    status,
    allInside: status === 'inside',
    requested,
    supportedNominalTerminal,
    inside,
    outsideBoundary,
    fractionOfRequested,
    fractionOfSupported,
    excluded,
    containment,
    summary,
    excludedSummary,
  };
}
