# R6 lead 1: transonic fin drag — Euler qualifies as a reference; the area-rule method fails its consistency test

Run under RUN-RECORD-R6-transonic-euler.md (phase 1),
RUN-RECORD-R6-transonic-method.md (phase 2) and
RUN-RECORD-R6-addendum-1-iterations.md. No engine change was adopted. The
engine is identical to commit `5f75634`, and every benchmark number in
ACCEPTANCE-REPORT is unchanged.

## Phase 1: does steady Euler reproduce the ARCAS fin rise? Yes.

ARCAS-long, fins on minus fins off, pressure CA on the walls (sting and base
excluded). The rise is measured above Mach 0.8.

| Mach | Euler ΔE, 4.0 mm | Euler ΔE, 2.67 mm | Euler rise R_E (fine) | Tunnel rise R_T | R_E / R_T |
|---:|---:|---:|---:|---:|---:|
| 0.8 | −0.018 | — | 0 | 0 | — |
| 0.9 | +0.067 | — | +0.085 (coarse) | +0.061 | 1.39 (not scored) |
| 0.95 | +0.159 | +0.185 | +0.203 | +0.181 | **1.12** |
| 1.0 | +0.179 | +0.194 | +0.212 | +0.248 | **0.86** |
| 1.05 | +0.134 | — | — | — | — |
| 1.2 | +0.074 | — | +0.092 (coarse) | +0.081 | 1.14 (not scored) |

The fine-mesh rise is referenced to the coarse Mach 0.8 point, which is the
only Mach 0.8 run. The coarse values are 0.98 at Mach 0.95 and 0.79 at
Mach 1.0.

**Both scored points are within the 30 % band, so Euler qualifies.**
Inviscid flow reproduces the tunnel's transonic fin drag peak. The missing
drag is therefore wave drag from fin–body interference, not viscous
separation. Every case's last-500 window had a spread of at most 0.05 % of
its value (convergence bar 2 %). One exception is ARCAS fins-on at Mach 0.8,
where the mean is close to zero (−0.019): its absolute spread was 0.002, or
10 % of the mean. That point serves only as the rise baseline.

## Phase 2: is one relief factor K(M) enough? No.

K_G(M) = [ΔE(M) − ΔE(0.8)] / A_G, with A_G frozen before solving.

| Geometry | A_G | K at Mach 0.95 | K at Mach 1.0 |
|---|---:|---:|---:|
| G1: 3 fins, plain tube | 0.2499 | 0.095 | 0.229 |
| G2: 4 thick fins, short plain tube | 0.7740 | 0.144 | 0.165 |
| G3: 3 fins over a boattail | 0.1772 | 0.217 | 0.516 |
| max / min (bar 1.5) | | **2.30, FAIL** | **3.13, FAIL** |

**The method is rejected under its frozen rule, and nothing entered the
engine.** This counts as one failed approach on R6. The scatter has a
pattern. Euler's relief relative to linear theory is weakest for fins over
the boattail contraction (G3) and strongest for thick fins on a plain tube
(G2). A single scale factor on the linear M = 1 area rule therefore cannot
carry the fin-location effect. A correlation with a second parameter, such as
the overlap of fin area with the body's contraction, would need many more
generic geometries and its own held-out set before it could be tested
honestly. Three points cannot support it.

The remaining phase-2 Mach points (0.9, 1.05 and 1.2) were stopped once the
qualifying test failed, since they could not change the verdict.

## Correction to the phase-2 record

The ARCAS area-rule values listed in RUN-RECORD-R6-transonic-method.md
(0.8679 long, 0.8599 short) came from a script that extended the fin root
inward without carrying the leading-edge sweep along with it. The correct
value is 0.7645 for ARCAS-long, and an independent engine implementation
gives 0.760 and 0.768. The G1–G3 values in the record were built correctly,
and the engine reproduces them within 1.5 %: 0.253, 0.785 and 0.179. ARCAS
was a scoring case only, so no fitted quantity used the wrong value.

## Status of the transonic gap

- R6 transonic CA still fails: 31.8 % and 22.1 % MAE, against a bar of 15 %.
- The Adventurer still fails. Its U MAPE is 13.5 %, and its E flight is
  +15.0 %.
- R16 inherits both failures.
- The new asset is a qualified independent reference: steady Euler with a
  sting, at 4.0 mm and 2.67 mm on these geometries. Any future transonic
  fin method can be built and checked against it without using ARCAS or
  flights.

Raw data is under `~/rocketry-data/cfd-r6/`: `mesh.py`, `mesh_generic.py`,
`post.py`, `post_g.py`, the solver histories, `method/arearule.py`, and the
engine prototype in `method/engine-candidate/`.
