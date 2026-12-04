# Addendum 1 to the R6 run records: iteration count (owner decision, 2026-12-04)

This addendum applies to RUN-RECORD-R6-transonic-euler.md and
RUN-RECORD-R6-transonic-method.md. Both stay unchanged. It was committed at
14:11 UTC, before any of the runs it affects started.

**Change.** Runs that had not started at the time of this commit use 1,500
iterations instead of 4,000. Their result is still the mean over the last 500
iterations, and the convergence check is unchanged: the spread within that
window must be at most 2 % of the mean, and a case that fails is reported,
not dropped. Runs that were complete or already in progress keep their
4,000 iterations: `on_M1.0_h2.67` (ARCAS phase 1, fine mesh) and
`G1_off_M0.95` (generic).

**Why.** The owner asked for a faster turnaround. The machine (i9-14900K,
32 threads) is fully used by the two batches.

**Evidence, from the runs already complete.** Every completed case had its
CD within the larger of 1 % and 0.002 of its final value by iteration 150,
with two exceptions. ARCAS fins-on at Mach 0.8 settled by iteration 1,653,
on a near-zero value of −0.019. ARCAS fins-on at Mach 0.9 settled by
iteration 518. Both are within 1,500 iterations, and so is the start of
the last-500 window (iteration 1,000). The transonic cases at Mach 0.95 and
above settled within about 150 iterations.

**Effect on decisions.** None of the acceptance rules change: the 30 % band
in phase 1, the max/min ratio of at most 1.5 for K in phase 2, the Mach
points and the meshes.
