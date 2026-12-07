# Coverage matrix (frozen 2026-12-03, before implementation)

Every row must (1) run through the normal app workflow (project → Flight run
→ result), (2) show the aero model, propulsion model and any fallback that
actually ran, and (3) pass its acceptance checks. "Baseline" is the state at
the branch base (`0e6962a`).

Common full-run check **F0** (applies to every row): the run reaches
touchdown with no engine error; total energy bookkeeping is consistent
(|ΔE_mech − W_thrust − W_drag − W_gravity| ≤ 1 % of W_thrust over ascent);
the result panel names the model path and every fallback; the saved project
reopens and reproduces the apogee to the last displayed digit.

| # | Row | Baseline | Reference route | Subsystem / component check | Full-run check |
|---|---|---|---|---|---|
| R1 | Single-stage, trapezoid fins, solid, subsonic | supported | measured flights (Mini DX3 Std/Mod, Cosmic Cargo) | ARCAS subsonic CA/CP (METRICS §2) | F0 + criterion 2 on its airframes |
| R2 | Freeform fins | refused by calibrated method → legacy | measured flights (Top Shot, Adventurer, Emerald Streak) | equivalent-trapezoid CNα/CP vs strip integration (METRICS §2) | F0 + criterion 2 on its airframes; result shows "freeform fin modelled as equivalent trapezoid" |
| R3 | Elliptical fins | refused → legacy | closed-form elliptical planform | same as R2, elliptical CNα within 3 % of slender-wing/Barrowman closed form | F0 |
| R4 | Boattail / extra transitions / fins on a transition | partly refused | OpenRocket or RASAero on equivalent input | per-component drag listed; boattail base pressure term present | F0 + simulator agreement ≤10 % |
| R5 | ORK import with mass/CG overrides | refused | OpenRocket file semantics | imported stage/component mass and CG equal the ORK override values to 1e-6 relative | Emerald Streak and DD Vulcanite ORKs import and fly |
| R6 | Transonic (0.8 ≤ M < 1.5) | supported | ARCAS + measured (Adventurer, M≈1.05) | ARCAS transonic CA ≤15 %, CP ≤5 pp | F0 + criterion 2 on Adventurer |
| R7 | Supersonic (M ≥ 1.5) | supported, CA unvalidated | SU2 Euler + friction; ARCAS CP | supersonic CA ≤15 % vs CFD; CP ≤5 pp vs ARCAS | F0 + simulator agreement ≤10 % on one supersonic fixed case |
| R8 | Two-stage (staging, separation, sustainer ignition delay) | staged runs exist | OpenRocket two-stage equivalent case | stage mass bookkeeping exact; separation at declared event ±1 integrator step; booster/sustainer drag split | F0 + simulator agreement ≤10 % |
| R9 | Clusters (N identical or mixed motors, one stage) | absent | analytic | total thrust = Σ motor thrust at every time sample; off-axis thrust moment = Σ r×F; propellant mass sums | F0; symmetric cluster flies within 0.5 % of single motor with N× thrust and mass |
| R10 | Air brakes (fixed schedule and apogee-target controller) | absent | RocketPy Camoes notebook (reference trajectory) | ΔCD·A applied only while deployed; deployment rate limit honoured | F0; controller run reaches target apogee within 2 %; Camoes reproduces RocketPy apogee within 10 % |
| R11 | Hybrid motor (tank + grain, oxidiser depletion, CG migration) | absent | RocketPy Halcyon / Defiance MkIV notebooks | mass flow integrates to loaded propellant mass within 0.5 %; CG path matches the declared tank/grain geometry | F0; RocketPy apogee within 10 % on equal inputs |
| R12 | Liquid motor (tanks, mass flow, CG migration) | absent | RocketPy Hedy / SEB liquid notebooks | same as R11 for tank masses | F0; RocketPy apogee within 10 % on equal inputs |
| R13 | Dual-deploy recovery (drogue at apogee, main at altitude) | supported | analytic terminal velocity; measured descent where S4 admits | steady descent rate within 2 % of √(2mg/ρCdA) at the same altitude | F0; event altitudes within one integrator step of declaration |
| R14 | Combination: two-stage supersonic | — | R7 + R8 references | R7 and R8 subsystem checks together | F0 + simulator agreement ≤10 % |
| R15 | Combination: hybrid + air brakes | — | R10 + R11 references | R10 and R11 subsystem checks together | F0 |
| R16 | Combination: freeform fins + transonic | — | Adventurer measured | R2 and R6 checks | F0 + criterion 2 on Adventurer |

Rows R9–R12 are new capabilities. Each is implemented only behind the same
model-path labelling as the rest of the app; until a row passes, the app
refuses that configuration with a named reason rather than approximating it.
