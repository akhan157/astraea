# R11 / R12 — hybrid and liquid (tank) motors

**Capability.** A motor may carry a **mass table**: sampled total motor mass
and motor CG measured forward from the aft end (`MotorSpec.massTable`, TS and
engine). With a table, motor mass and CG follow it instead of the solid law
(mass ∝ delivered impulse, CG at mid-length), and the CG and inertia rates
include the motor CG's own motion (`x_c' = ṁ m_dry (x_mot − x_dry)/M² +
m_mot x_mot'/M`, `d_mot' = x_mot' − x_c'`). Without a table the engine is
unchanged bit for bit (no DOFPro flight moved). Validated in the engine and in
TS (`validateMotorSpec`): ≥2 points from t = 0, rising times, positive mass,
CG inside the motor, first point = loaded mass, last = dry mass.

**App workflow.** Motor stage → import a RockSim `.rse` file. The parser now
reads the RockSim engine-database layout that ThrustCurve.org and RockSim
actually publish (`<engine …><data><eng-data t f m cg/>`); for an engine typed
`hybrid` (or `liquid`) the per-sample `m` (propellant remaining) and `cg`
become the mass table. **Defect fixed on the way:** before this change no
real ThrustCurve `.rse` imported at all (the parser only knew a child-element
layout and failed with "diameter and length must be present"); G78, J570W,
J825R and the NAR G69N `.rse` now import (G69N 136.3 N·s, matching its
`.eng`). A West Coast Hybrids H100 hybrid `.rse` imports with a 28-point
table; the Contrail G100 file is refused because it repeats a time stamp.

**Subsystem checks.** `engParser.test.ts` (solid record has no table; hybrid
samples become the table; multi-engine file refused). Full-run (engine
telemetry): mass lost over the burn equals the loaded propellant (0.00 %).

**Full-run checks against RocketPy 1.13.0** (`tank_ref.py` → `tank_ref.json`,
private; notebook cells run as written, standard atmosphere, no wind, each
flight ended at apogee; the motor flown by Astraea is RocketPy's own motor
object sampled at 400 points: thrust, total mass, CG from the nozzle;
Astraea's airframe is the notebook's nose/body/fins/tail with its dry mass
and CG, built-up drag). `TANK_REF=… node scripts/run-coverage-rows.mjs <SimModels>`:

| Row | Case | Motor | CG travel | Astraea | RocketPy | Δ |
|---|---|---|---:|---:|---:|---:|
| R11 | Defiance (hybrid, N2O tank + grain) | 33.37 → 13.83 kg, 11.7 s | 0.645 m | 10132.7 m, M 1.40 | 9339.5 m, M 1.37 | +8.5 % |
| R12 | Berkeley SEB (liquid, propane/LOX/pressurant tanks, 8–20 s burn) | 19.85 → 3.52 kg | 0.855 m | 2836.5 m, M 0.61 | 2818.1 m, M 0.59 | +0.7 % |

Both pass the ≤10 % bar. As with Camoes, RocketPy flies each team's own drag
curve while Astraea computes its built-up drag. Halcyon (hybrid) was the first
choice but RocketPy 1.13.0's grain-regression ODE does not finish for its
inputs on this machine (still running after 200 s with SciPy 1.18 or 1.15);
Defiance replaced it. Hedy was set aside for SEB because it needs CoolProp
and adds hold-down and fins on a boattail. The liquid tanks use RocketPy's
fixed-density fluids (no CoolProp). Placement: Astraea seats the motor at the
vehicle aft end; the notebooks place the nozzle 0.16 m (Defiance) and 0.13 m
(SEB) forward of it. Defiance's fins, as written, extend 0.27 m behind its tail;
both tools fly them as written.
