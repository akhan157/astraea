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
import type { MonteCarloRunOutcome } from '../sim/monteCarlo';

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
