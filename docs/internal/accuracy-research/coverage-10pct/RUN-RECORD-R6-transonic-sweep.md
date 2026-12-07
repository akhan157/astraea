# Frozen run record: R6 phase 3, a transonic-similarity fin method from a held-out Euler sweep

Owner approved the sweep on 2026-12-04. Written and committed before any
phase-3 solve. Phase 2 (RESULTS-R6-transonic-euler) rejected a single relief
factor on the linear area rule. Phase 1 qualified steady Euler with a sting
as the reference. Neither ARCAS nor any flight is used to build the
method.

## Physics and model (fixed now)

The linear area rule splits into two parts. A_iso is the wave drag of the
fins' own area distribution S_f. A_cross = A − A_iso is the cross term
between the body's area curvature and the fins'.

- **Fin part.** Kármán transonic similarity, rather than linear theory:
  - a thin section's transonic wave drag scales as τ^(5/3), not τ²;
  - its rise depends on χ = (1 − M²) / τ^(2/3);
  - τ = fin thickness / mean chord (area / span).
- **Cross part.** Carried by its own Mach-dependent relief factor.

Model:

  rise(M) = k1(χ) · A_iso · τ^(−1/3) + k2(M) · A_cross

- k1 is piecewise linear in χ, with knots at χ = 0, 0.5 and 1.0. Above
  χ = 1.0 it falls linearly to zero at χ = 2.0, and it is zero beyond.
- k2 is fitted at Mach 0.95 and 1.0. It is zero at Mach 0.8 and fades
  linearly from its Mach 1.0 value to zero at Mach 1.3.
- k1 likewise fades to zero at Mach 1.3, linearly from its Mach 1.0
  (χ = 0) value. Above Mach 1.0, χ < 0 and is not used.
- That makes five constants, fitted by least squares on the training set.
- "rise" is ΔE(M) − ΔE(0.8), as in phases 1 and 2.
- For several fin sets, the terms add.

## Geometries (D = 57.15 mm, tangent ogive, double-wedge fins, sting)

Bodies (nose / tube / boattail, in D):
- B1: 5 / 14 / none
- B2: 4 / 9 / none
- B3: 5 / 12 / 1.0 to 0.75
- B4: 5 / 14 / 2.0 to 0.6

Fin sets (n, root / tip / LE sweep / span / t in D, LE ahead of base):
- F1: 3, 1.5 / 0.75 / 0.75 / 1.0 / 0.05, 1.6
- F2: 4, 1.0 / 0.5 / 0.5 / 0.7 / 0.07, 1.2
- F3: 3, 2.0 / 0.6 / 1.4 / 1.2 / 0.04, 2.2
- F4: 4, 1.3 / 1.0 / 0.3 / 0.9 / 0.06, 1.5

Terms computed before solving (`method/sweep_terms.py`, spacing D/100):

| Id | n | τ | A_iso | A_cross |
|---|---|---:|---:|---:|
| G1 | 3 | 0.0533 | 0.2499 | 0.0000 |
| G2 | 4 | 0.0889 | 0.7740 | 0.0000 |
| G3 | 3 | 0.0500 | 0.1651 | 0.0121 |
| B1F1 | 3 | 0.0444 | 0.1735 | 0.0000 |
| B1F2 | 4 | 0.0933 | 0.6408 | 0.0000 |
| B1F3 | 3 | 0.0308 | 0.0966 | 0.0000 |
| B1F4 | 4 | 0.0522 | 0.4753 | 0.0000 |
| B2F1 | 3 | 0.0444 | 0.1735 | 0.0000 |
| B2F2 | 4 | 0.0933 | 0.6405 | −0.0001 |
| B2F3 | 3 | 0.0308 | 0.0965 | −0.0001 |
| B2F4 | 4 | 0.0522 | 0.4751 | −0.0001 |
| B3F1 | 3 | 0.0444 | 0.1928 | 0.0231 |
| B3F2 | 4 | 0.0933 | 0.7331 | −0.0616 |
| B3F3 | 3 | 0.0308 | 0.1029 | 0.0785 |
| B3F4 | 4 | 0.0522 | 0.5143 | 0.1040 |
| B4F1 | 3 | 0.0444 | 0.2088 | 0.0147 |
| B4F2 | 4 | 0.0933 | 0.8047 | 0.0140 |
| B4F3 | 3 | 0.0308 | 0.1130 | −0.0101 |
| B4F4 | 4 | 0.0522 | 0.5956 | 0.0040 |

**Training set:** G1, G2, G3 (phase-2 runs), B1F1, B1F3, B2F2, B2F4, B3F1,
B3F4, B4F2 and B4F3.

**Held-out test set:** B1F2, B1F4, B2F1, B2F3, B3F2, B3F3, B4F1 and B4F4.

## Runs

- Mach 0.8, 0.95 and 1.0.
- Fins-off once per body (12 runs); fins-on for all 16 sweep geometries
  (48 runs).
- Mesh, solver and far field as in phase 2. Wall size 4.0 mm, 1,500
  iterations (Addendum 1), mean of the last 500.

## Acceptance (fixed now)

Fit the five constants on the training set (22 points). On the held-out
set, the model qualifies if:

1. the mean absolute relative error of the predicted rise is at most 25 %
   at Mach 0.95, and also at Mach 1.0 (8 points each), with the relative
   error measured against max(|rise|, 0.02); and
2. k1 ≥ 0 at every knot.

If it fails, the method is rejected, nothing enters the engine, and this
counts as a failed approach on R6.

If it qualifies, it goes into the engine as an added axial term for
0.8 < M < 1.3, using the vehicle's own A_iso, A_cross and τ from the engine
implementation. It is then scored under METRICS: ARCAS transonic CA
(R6 bar 15 %), subsonic and supersonic bands kept, S1–S14, the
coverage-runner checks, and every measured flight under the 2-point
regression rule.

Raw data is under `~/rocketry-data/cfd-r6/` (`B*`, `G*`).
