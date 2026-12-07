# Frozen run record: transonic fin-interference method from generic Euler runs (R6 lead 1, phase 2)

Written and committed before any phase-2 solve. Phase 1
(RUN-RECORD-R6-transonic-euler.md) tests whether Euler reproduces the
ARCAS fin rise. Phase 2 builds the candidate method only from geometries
that are not ARCAS. ARCAS and the flights are used only to score it.

## Physics

Near Mach 1, a finned body's wave drag follows its cross-sectional area
distribution S(x) (the transonic area rule). The fins add area, and the
cross term between the fin area and the body's own contraction is the
interference. Linear slender-body theory at M = 1,
D/q = −(1/2π) ∫∫ S″(x) S″(ξ) ln|x − ξ| dx dξ, overpredicts this drag
(ARCAS-long: 0.87, against about 0.2 from Euler on the coarse mesh). The
nonlinear relief is carried by a Mach-dependent factor K(M), which is taken
from Euler.

## Area-rule term A (fixed now)

A is the linear M = 1 wave drag of S_on minus that of S_off, on the body's
reference area. S(x) is the body area plus the exposed fin cross-section,
which is n × local thickness integrated over the fin's span outside the body.
The body continues aft of the base as a cylinder at the base radius. The
integral uses a uniform grid at spacing D/100 (D = maximum body diameter)
with exact cell integrals of the log kernel, as in
`~/rocketry-data/cfd-r6/method/arearule.py`. The spacing is part of the
method definition, because a fin with an unswept leading or trailing edge
makes the continuum integral diverge logarithmically.

Values computed before any phase-2 solve: G1 0.2499, G2 0.7740, G3 0.1772,
ARCAS-long 0.8679 and ARCAS-short 0.8599.

## Geometries (all D = 57.15 mm, tangent ogive, double-wedge fins, sting at base radius)

| Id | Nose / tube / boattail (D) | Fins | Root / tip / LE sweep / span / t (D) | LE ahead of base (D) |
|---|---|---|---|---|
| G1 | 5 / 14 / none | 3 | 1.5 / 0.75 / 0.75 / 1.0 / 0.06 | 1.6 |
| G2 | 4 / 10 / none | 4 | 1.2 / 0.6 / 0.6 / 0.8 / 0.08 | 1.3 |
| G3 | 5 / 12 / 1.2 to 0.72 D | 3 | 1.8 / 0.6 / 1.2 / 0.9 / 0.06 | 2.0 (fins over the boattail) |

The mesh script is `~/rocketry-data/cfd-r6/mesh_generic.py`, with the same
far field, sizing and solver settings as phase 1 (4.0 mm wall, 4000
iterations, last-500 mean). On G1 and G2 the sting is 2 % smaller in
radius, so it forms its own surface, and the surface is excluded from the
forces. Fins-on and fins-off at Mach 0.8, 0.9, 0.95, 1.0, 1.05 and 1.2.

## Relief factor and consistency test

For each geometry, K_G(M) = [ΔE(M) − ΔE(0.8)] / A_G, where ΔE is the Euler
fins-on minus fins-off pressure CA.

**The method qualifies only if** max K_G / min K_G ≤ 1.5 at both Mach 0.95
and 1.0. Otherwise the method is rejected. That counts as one failed
approach, and nothing enters the engine.

## Method, if it qualifies

ΔCA_tr(M) = K̄(M) × A(vehicle), where K̄ is the mean of K_G over G1–G3 at
each Mach. K̄ is interpolated linearly between Mach points. It is zero at
M ≤ 0.8 and fades linearly from its Mach 1.2 value to zero at Mach 1.4. The
term is added to power-off and power-on drag for 0.8 < M < 1.4. Fin
geometry outside the double-wedge case uses the same S(x) construction with
the vehicle's own section, as `arearule.py` does.

## Scoring (METRICS §2 and §1, unchanged)

- ARCAS short and long, tripped: CA MAE in the transonic band ≤ 15 % (R6),
  with the subsonic band and CP still passing.
- Every measured flight: |e| may not grow by more than 2 points (regression
  stop rule). Per-airframe MAPE is reported against the Amendment 1 bar.
- S1–S14 simulator cases and all coverage-runner checks must still pass.

Raw data is under `~/rocketry-data/cfd-r6/`.
