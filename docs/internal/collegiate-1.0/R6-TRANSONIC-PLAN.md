# R6 transonic fin drag: plan after five rejected low-order methods (2026-12-05)

**Status: halted at Step 1 (mesh-convergence pilot failed, 2026-12-05).** All four
three-mesh SU2 Euler pilot cases (`B1F1` and `B2F6` at `M = 0.95, 1.00`,
`h = 4.00 / 2.67 / 1.78 mm`) changed by 14.0–119.6 % between the two finest meshes
(gate: `< 5 %`; observed order `p = 0.09–0.63`). Per Step 1 ("Without this, no
surrogate is trained"), no surrogate was trained and no transonic model entered
the engine. Full pilot table: [RESULTS-R6-pilot.md](RESULTS-R6-pilot.md). The
explicit transonic-boattail and Mach ≥ 2.5 scope boundaries are locked in the
app UI and docs for collegiate 1.0.

## What is already ruled out (do not retry)

1. Single relief factor on the linear area rule (K varies 2.3–3.1× across bodies; RESULTS-R6-transonic-euler).
2. Transonic similarity sweep on boattail shapes (phase 3, held-out fail).
3. Tube-scoped similarity (phase 4: 38 % / 33 % mean error on unseen fins; RESULTS-R6-transonic-tube).
4. Per-panel transonic theory (fails body invariance; RESULTS-L2-L3-leads-exhausted).
5. Atmosphere explanations for the supersonic gap (RESULTS-L1-soundings).

The key fact from those: the fin drag rise depends on the body contraction
the fins sit on, so any method that sees one panel or one fin set in
isolation cannot work.

## Next approach (in order)

1. **Mesh-convergence pilot.** Three meshes (×1.5 refinement) on two existing
   SU2 Euler cases (`~/rocketry-data/cfd-r6`, B1F1 and B2F6, Mach 0.95 and
   1.0). Accept only if the fin increment changes < 5 % between the two finest
   meshes (Richardson estimate reported). Without this, no surrogate is trained.
2. **Digitize the NACA transonic fin–body references** (RM L52/L53 series
   fin–body interference at M 0.8–1.2) with two independent readings, as the
   ARCAS packet was. Held out from fitting; used only as a test.
3. **Grid-converged Euler + friction surrogate** over a parametric family:
   body fineness, boattail contraction ratio/angle, fin position relative to
   the contraction, fin sweep, thickness ratio, aspect ratio, fin count,
   Mach 0.8–1.3. Latin-hypercube design of ≥ 60 geometries, Gaussian-process or
   low-order polynomial-chaos surrogate of the fin increment ΔCA(M, geometry),
   with its own prediction variance carried into the calibrated interval.
4. **Frozen acceptance before training:** held-out shape families (not points)
   ≤ 15 % mean error on the fin increment; ARCAS-short and ARCAS-long transonic
   CA ≤ 15 %; Adventurer E/U MAPE ≤ 10 %; no flight in the 61-flight cohort
   worse by > 2 points. Stop rule: two consecutive rejected surrogates.
5. Only then a Rust implementation (surrogate coefficients as data), behind
   the default only after it passes.

A fast built-in 3D TSD/full-potential solver was considered. It would need its
own validation against the same Euler set, and transonic small-disturbance
theory is weakest exactly where the shock sits at the fin–body junction. The
surrogate route reuses validated CFD and is cheaper to verify.

## Boundary stated meanwhile (app and docs)

- Transonic (Mach 0.9–1.2) drag: the calibrated interval already includes the
  measured transonic residuals (12 of 15 transonic flights inside it under
  cross-validation). Known bias: vehicles with large fins near a boattail
  (Adventurer) fly 13–15 % high.
- **Mach 2.5 and above:** Qu8k and Proteus 6 (Mach 2.8–3.4) are 12–13 %
  short. Outside collegiate 1.0 scope; predictions above Mach 2.5 are labelled
  outside the validated range rather than blocking 1.0.
