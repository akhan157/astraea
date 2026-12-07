# R6 phase 4: tube-scoped transonic-similarity method rejected on unseen shapes

Run under RUN-RECORD-R6-transonic-tube.md (commit `591fce9`). All 18 runs
exited cleanly. The fit and test script is
`~/rocketry-data/cfd-r6/fit_tube.py`. Nothing entered the engine. A
prototype is kept under `~/rocketry-data/cfd-r6/method/engine-candidate/`;
its A_iso agrees with the frozen Python values within 1–3 %.

## Fit (ten plain-tube geometries, 20 points)

The k1 knots at χ = 0, 0.5 and 1.0 came out as 0.0664, 0.0558 and
−0.0082. The negative knot by itself fails acceptance condition 2.

## Held-out test (six unseen geometries)

| Geometry | Mach 0.95: Euler / model / error | Mach 1.0: Euler / model / error |
|---|---|---|
| B1F5 | 0.001 / 0.004 / 13 % | 0.010 / 0.014 / 21 % |
| B1F6 | 0.110 / 0.056 / 49 % | 0.159 / 0.117 / 26 % |
| B1F7 | 0.001 / 0.012 / 54 % | 0.018 / 0.029 / 57 % |
| B2F5 | 0.002 / 0.004 / 12 % | 0.012 / 0.014 / 12 % |
| B2F6 | 0.102 / 0.056 / 45 % | 0.155 / 0.117 / 24 % |
| B2F7 | 0.001 / 0.012 / 56 % | 0.017 / 0.029 / 59 % |
| **Mean** | **38.3 %, FAIL** | **33.2 %, FAIL** |

**The method is rejected.** The misses are systematic:

- The large, thick, 4-fin set (F6) is under-predicted by 25–50 %.
- The unswept rectangular fin (F7) is over-predicted by 55 %.

The τ^(−1/3) similarity scaling and the isolated-fin area term do not
capture the effects of sweep and fin count. The phase-3 tube results looked
good because those shapes resembled the training set.

## Status of the transonic lead

This is the fifth consecutive approach on the transonic gap (R6, and through
it the Adventurer cells and R16) that failed to improve its acceptance
criterion:

1. Isolated-fin transonic wave drag: checked, too small (RESULTS-C3-arcas-tripped).
2. Linear area rule: checked, about 2.5× too large and unconverged (same record).
3. Area rule with a single Euler relief factor: rejected (RESULTS-R6-transonic-euler).
4. Transonic similarity plus a cross term: rejected on held-out shapes (RESULTS-R6-transonic-sweep).
5. Tube-scoped transonic similarity: rejected on unseen shapes (this record).

The goal's stop rule — five consecutive approaches that fail to improve the
acceptance criterion under investigation — has fired.

What stays useful:

- Steady Euler with a sting is a qualified transonic reference. It matches
  the ARCAS fin rise within 14 %.
- There are now 34 converged fins-on/fins-off pairs over 22 shapes.
- A future method would need either a physics model with the right sweep
  and fin-count dependence (for example, swept-wing transonic drag-rise
  theory, applied per panel) or many more shapes. It would then need a
  fresh held-out set.
