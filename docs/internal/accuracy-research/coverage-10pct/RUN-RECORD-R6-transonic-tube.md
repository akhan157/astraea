# Frozen run record: R6 phase 4, transonic-similarity fin method for fins on a constant-diameter section

Written and committed before any phase-4 solve. It follows
RESULTS-R6-transonic-sweep.md, which rejected the general model and showed
it working on plain-tube bodies. This phase limits the method to that
scope and tests it on geometries that have not been run.

## Scope (fixed now)

The term applies only to a fin set whose root chord lies entirely on a
constant-diameter body section. A fin set overlapping a boattail, a
transition or a fin can gets no term, and the run says so. ARCAS (fins over
the boattail) is outside scope, so R6 stays open whatever this phase finds.

## Model (fixed now)

  rise(M) = k1(χ) · A_iso · τ^(−1/3),  χ = (1 − M²) / τ^(2/3).

- k1 is piecewise linear on knots χ = 0, 0.5 and 1.0, falls linearly to
  zero at χ = 2.0, and is zero beyond.
- Above Mach 1.0, k1 fades linearly from k1(0) to zero at Mach 1.3.
- A_iso is the linear M = 1 wave drag of the fin set's own area
  distribution, at grid spacing D/100.
- τ is fin thickness divided by mean chord.
- For several in-scope fin sets, the terms add.

**Fit** by least squares on the ten plain-tube geometries already run (G1,
G2, B1F1–F4, B2F1–F4), at Mach 0.95 and 1.0: three constants from 20
points.

## Held-out test geometries (not run before this commit)

On bodies B1 (5 / 14) and B2 (4 / 9):

- F5: n = 3, root 1.2, tip 0.4, LE sweep 0.9, span 0.9, t 0.035,
  LE 1.25 D ahead of the base. τ = 0.0438, A_iso = 0.0743.
- F6: n = 4, root 1.8, tip 1.2, LE sweep 0.6, span 1.1, t 0.08,
  LE 1.9 D ahead. τ = 0.0533, A_iso = 0.6652 (B1) and 0.6650 (B2).
- F7: n = 3, rectangular 1.0 × 0.6, unswept, t 0.05, LE 1.1 D ahead.
  τ = 0.0500, A_iso = 0.1606 (B1) and 0.1605 (B2).

That gives six geometries (B1F5–F7, B2F5–F7), fins-on at Mach 0.8, 0.95 and
1.0, for 18 runs. The fins-off runs are the existing B1 and B2 runs.
Solver and mesh as in phase 3 (4.0 mm, 1,500 iterations, last-500 mean).

## Acceptance (fixed now)

On the six held-out geometries, the mean absolute relative error of the
predicted rise, against max(|rise|, 0.02), must be at most 25 % at
Mach 0.95 and also at Mach 1.0, with k1 ≥ 0 at every knot.

If it passes, the term goes into the engine for in-scope fin sets with
0.8 < M < 1.3. It is then scored under the METRICS regression rule on every
measured flight (no flight worse by more than 2 points) and on S1–S14, the
coverage-runner checks, and the ARCAS subsonic and supersonic bands. The
Adventurer cells (E and U) are the criterion-2 cells it is meant to move.
If it fails, the method is rejected, and this counts as a failed approach.
