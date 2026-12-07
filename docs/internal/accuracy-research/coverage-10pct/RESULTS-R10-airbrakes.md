# R10 — air brakes

**Capability.** `astraea_core::six_dof::Airbrakes` adds `CD_b(level, Mach)·A_b`
to the axial drag while deployed, never under a canopy; with
`override_airframe` the table replaces the airframe drag while deployed
(RocketPy's `override_rocket_drag`). Level comes from a time schedule
(linear, closed outside it) or an apogee controller: after burnout, while
climbing, it predicts the closed-brake apogee with the vertical quadratic-drag
coast `h + ln(1 + k v²/g)/(2k)`, `k = ρ·CD·A/(2m)`, and opens in proportion to
the overshoot (full open at `band`, default 5 % of the target). Carried on the
vehicle (`RocketVehicle.airbrakes` → DTO → engine), validated in the engine
and in the project file, edited in **Aero stage → Air brakes**, and named in
the run's model manifest (`airbrakes`).

**Subsystem checks** — `crates/astraea-core/tests/airbrakes.rs`: bilinear,
clamped CD; schedule interpolation and closed outside; controller closed while
powered or descending, open on overshoot; malformed inputs refused. UI and
file: `AirbrakesPanel.test.tsx`, `projectJson.test.ts` (round-trip; malformed
refused).

**Full-run checks** — RocketPy 1.13.0 Camoes notebook inputs (team motor
curve, 121-point brake CD table with `override_rocket_drag`, the notebook's
time controller sampled at its 10 Hz as step holds), standard atmosphere,
107 m site, no wind, 12 m rail at 84°. Reference: `camoes_ref.py` →
`camoes_ref.json` (private, `~/rocketry-data/rocketpy/runs`). Astraea:
`CAMOES_REF=… CAMOES_THRUST=… node scripts/run-coverage-rows.mjs <SimModels>`.

| Check | Result |
|---|---|
| Run reaches touchdown | pass |
| Camoes with brakes vs RocketPy (≤10 %) | 2844.1 m vs 2980.5 m, −4.6 %, pass |
| Controller reaches targets inside the reachable 2826.5–3676.1 m range (≤2 %) | 3039 → 3037.8, 3251 → 3249.8, 3464 → 3462.7 m (−0.04 % each), pass |

Recorded, not tuned: without brakes Astraea gives 3676.1 m against RocketPy's
3270.7 m (+12.4 %), because RocketPy flies the team's own drag curve while
Astraea computes its built-up drag; the brake effect therefore differs
(−832 m vs −290 m) even though the braked flights agree within 5 %. A first
controller check used fixed targets (2700, 3000 m); 2700 m lies below the
full-open apogee and is unreachable by any controller, so the check now takes
targets inside the measured reachable range.

**Regression.** Full vitest 209 files / 2,371 tests; Rust core and engine
suites pass; no DOFPro benchmark flight moved.
