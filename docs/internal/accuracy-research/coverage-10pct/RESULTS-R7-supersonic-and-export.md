# R7 — supersonic simulator agreement; ORK export and flight-horizon fixes

**Case S8 (chosen before any comparison; recorded in SIMULATOR-CASES after the runs, so not pre-registered).**
The Standard Mini DX3 with 0.45 kg nose ballast (to keep it stable on a
heavy motor), built by `scripts/diagnostics/make-supersonic-case.mjs` and
written with Astraea's own ORK exporter, so both tools read the same file;
AeroTech J570W (OpenRocket: its own database curve, `OrRun.java <ork> --set
AeroTech J570W 0.038 0.479`; Astraea: the pinned ThrustCurve curve); sea
level, ISA, no wind, 1.83 m rail at 88°.

| | Astraea | OpenRocket 24.12 |
|---|---:|---:|
| Apogee | 3917.5 m | 4053.4 m |
| Max Mach | 1.69 | 1.74 |
| Difference | −3.4 % (pass ≤10 %) | |

F0 on the same flight passes (energy residual 0.44 %).

**Defects found while building the case (all fixed, with tests):**

1. *Exporter put parachutes and mass parts directly under the stage*, which
   OpenRocket refuses to open ("Mass Component not currently compatible with
   component: Stage"): any Astraea-exported ORK with a chute or mass part was
   unreadable in OpenRocket. They are now nested in the body tube before them
   (Astraea's own placement rule); a part ahead of the first tube is refused.
2. *Exporter wrote no deploy event*, so OpenRocket opened the chute at the
   motor's ejection charge (at burnout for a `-0` motor): the first comparison
   read 911.6 m with C_D 99.996 from 3.9 s. The exporter now writes the event
   Astraea actually flies (`recoveryChutes`: drogue → `apogee`, main →
   `altitude`).
3. *Exporter wrote no motor mount*; flagged mount tubes now carry
   `<motormount>`.
4. *300 s flight horizon.* High flights under small canopies ended as
   `timeout` mid-descent (this case; the Adventurer before its chute fix). The
   engine and the TS mirror now run to 3600 s; a flight that touched down
   before 300 s is unchanged (no DOFPro flight moved; all suites pass).

**F0 quadrature.** F0 now integrates thrust work from the motor curve on 1 ms
substeps and drag power as ½ρu³·CD·A from interpolated airspeed, density and
CD·A, because the display telemetry is sparse during short burns (11 samples
over 2 s here). The left side (mechanical energy change) is unchanged.

**All row checks** (`run-coverage-rows.mjs` with every reference set): 36 of
36 pass — R1, R2, R3, R5, R6/R16, R7, R9, R10, R11, R12, R13 F0 and their row
checks. Not covered by this script: R4 (boattail/transition simulator case),
R8 and R14 (staging: the production engine has no stage handoff), R15.

## R4 — boattail (case S9, recorded before its first run)

`dx3-boattail.ork` (Standard Mini DX3 + 50 mm conical boattail 41 → 30 mm),
AeroTech H128W: Astraea 1361.7 m vs OpenRocket 1270.8 m (+7.2 %, pass);
F0 0.26 %; calibrated method flies the boattail.
