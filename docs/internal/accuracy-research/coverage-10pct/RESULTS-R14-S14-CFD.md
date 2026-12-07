# R14 S14 square-fin drag follow-up

Four SU2 runs completed under the [frozen record](RUN-RECORD-R14-S14-CFD.md)
at commit `32e3361`. The fine runs were interrupted and repeated from the
initial condition with the same inputs. Every final case ran 2000 iterations.

## Independent pressure reference

All coefficients use the 41 mm body reference. The forward reference sums
pressure on the wall and fin leading edges and adds the Niskanen turbulent
friction correction over 0.16793 m² of wetted area.

| Mach | SU2 leading edge, coarse | SU2 leading edge, fine | Pitot estimate | Previous Astraea fin rise | Revised Astraea leading edge |
|---:|---:|---:|---:|---:|---:|
| 1.7 | 0.404 | 0.452 | 0.530 | 0.728 | 0.498 |
| 2.0 | 0.429 | 0.476 | 0.564 | 0.800 | 0.518 |

The leading-edge and forward-wall sums had at most 0.38% spread over the
last 300 iterations. Refinement raised the leading-edge result by 11–12%,
so the mesh sensitivity remains material. The aft-face pressure estimates
also moved with refinement. The coarse/fine fin trailing-edge coefficients
were −0.098/+0.002 at Mach 1.7 and −0.120/−0.031 at Mach 2.0. The body base
coefficients were 0.180/0.198 and 0.119/0.143 respectively. The model comparison
below removes both aft terms.

| Mach | Fine forward pressure | Friction add-on | CFD plus friction | Previous Astraea | Revised Astraea | Revised error |
|---:|---:|---:|---:|---:|---:|---:|
| 1.7 | 0.487 | 0.242 | 0.730 | 1.394 | 0.854 | +17.0% |
| 2.0 | 0.511 | 0.222 | 0.733 | 1.402 | 0.838 | +14.3% |

The revised method uses the existing Niskanen square-edge pressure relation
(2009, §3.4.4) scaled by cos² of the leading-edge sweep and the fin frontal
area. The square fin faces use the calibrated skin-friction relation, with
the existing area and interference treatment. Their aft-face term still uses
the calibrated base relation. This addresses the square-fin build-up. The
Mach 1.05 square-fin endpoint also feeds the existing transonic blend.

## Flight checks

| Simulator case | Previous Astraea | Revised Astraea | OpenRocket | Revised signed error |
|---|---:|---:|---:|---:|
| S14, two-stage supersonic | 2285.6 m | 2607.4 m | 2770.0 m | −5.9% |
| S8, single-stage supersonic | 3917.5 m | 4166.1 m | 4053.4 m | +2.8% |
| S9, boattail | 1361.7 m | 1363.5 m | 1270.8 m | +7.3% |
| S10, subsonic staging | 1249.3 m | 1249.3 m | 1209.2 m | +3.3% |

**R14 passes.** S14 reached Mach 1.970 in Astraea and Mach 2.052 in OpenRocket,
above the predeclared Mach 1.5 minimum. The revised apogee is within 10% of the
original OpenRocket run. S1–S7 and all 49 checks emitted by the fully configured
coverage runner passed. The runner used the archived OpenRocket results.

The measured-flight regression check ran 32 eligible programme D/E flights,
23 R40 published flights and the six original U flights as retrospective
checks. Only two eligible predictions moved. Standard Mini DX3 H128W went
from +9.10% to +9.30% signed apogee error (+0.20 percentage points absolute). Standard
Vulcanite J270W went from −1.40% to −1.58% signed error (+0.19 points absolute).
Both are below the two-point regression limit. The rounded-fin Qu8k and
Proteus 6 results are still about 12% low.

The optional exact-parity check against the historical native-engine corpus
reported 17,108 coefficient mismatches on the baseline and 20,730 with the
revision. Both builds diverge from that historical model, and the square-fin
change adds discrepancies. The present programme evaluates accuracy against
independent component references and measured-flight regression.

Raw meshes, solver histories, model breakdowns and flight reruns are under
`~/rocketry-data/cfd-s14/`. The baseline WASM hash begins `c1b471ad`, the
numerical candidate `55f5b259`, and the final build with the updated manifest
`c53a34b3`. `summarize.py` in that directory reads the solver histories and
computes the independent forward-force comparison.
