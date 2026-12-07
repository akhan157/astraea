# Coverage-10pct acceptance report (2026-12-04)

Branch `accuracy/coverage-10pct`. Nothing is merged, released or deployed.

## Follow-up goal after `db2a866`: all three leads exhausted

The follow-up goal set out to close the failures left at `db2a866` with physics or
documented inputs. Its leads, in order, were launch-day soundings, a
boundary-layer-confined site anomaly, and per-panel transonic theory. **The
goal stopped because every lead is exhausted, and no failure was closed.**

- [RESULTS-L1-soundings](RESULTS-L1-soundings.md): a new opt-in
  `atmosphereTable` flight option, frozen in run record `1154699`.
  - Gate: the held-out flights passed it (DDT +2.3 → +0.7 %, FMJ1 −1.4 → −2.1 %).
  - Targets: Qu8k −12.2 % and Proteus 6 −13.3 % with the measured launch-day air.
  - **Consequence:** this supersedes the atmosphere explanation below.
    Measured air does not close the supersonic gap.
- [RESULTS-L2-L3-leads-exhausted](RESULTS-L2-L3-leads-exhausted.md):
  - Lead 2 cannot beat the measured air.
  - Lead 3 fails structurally. The fin rise depends on the body shape, which a
    per-panel method cannot see. Under the most generous scoring it still misses
    by ≥ 48 % against a 25 % bar.

| Success criterion of the follow-up goal | Verdict |
|---|---|
| Every counted airframe MAPE ≤ 10 % (with Amendments 1, 2) | **Not met.** Adventurer E 15.0 %, U 13.5 %, Qu8k 12.2 %, Proteus 6 13.3 % (12.2 % without a sounding), Thunder & Lightning 11.3 %, G69N (bar 16.4) |
| R6: ARCAS transonic CA within 15 % | **Not met.** ARCAS-short 15.7 %, ARCAS-long 13.8 %, unchanged |
| R16 | **Not met.** It inherits the Adventurer and R6 failures |
| No measured flight worse by > 2 points against `db2a866` | **Met.** Without a table every benchmark is bit-identical, checked against a `db2a866` wasm rebuild. With soundings the largest increase is Proteus 6 at +1.1 points |
| ARCAS subsonic bands, S1–S14, simulator agreement still pass | **Met.** ARCAS subsonic CA 11.2 % / 4.9 %. S1–S14 and simulator agreement are unchanged: no table is passed, and the engine outputs are bit-identical. Engine and app tests pass: 211 files, 2385 tests |
| Run record before the first scored run, plus a held-out test for each accepted method | **Met.** L1 is frozen in `1154699`, ahead of results in `e89f87c`, and it passed its held-out gate |

## Earlier report (goal ending at `db2a866`)

**Verdict: the goal is not met, and the stop rule "five consecutive
approaches that fail to improve the acceptance criterion under
investigation" has fired on the transonic gap (R6)** (RESULTS-R6-transonic-tube).

The input-limited airframes were resolved by the owner's Amendment 2
(RESULTS-A2). The counted criterion-2 failures that remain are:

- Adventurer E (15.0 %) and U (13.5 %): transonic fin drag. Five methods
  have been tried and rejected.
- Qu8k and Proteus 6 (−12.2 %): the aero matches RASAero II exactly. The gap
  is the coast atmosphere (RESULTS-S2). An ISA column would bring Qu8k to
  −9.3 % but leaves Proteus 6 at −11.4 %, and no atmosphere change has been
  made.

R6 and R16 stay open. Amendments 1 and 2 are the only rule changes. Both
were approved by the owner and committed before the quantities they govern
were computed. The engine source is unchanged since `5f75634`.

## Criterion 1: frozen package

The coverage matrix, evidence inventory, metrics, baseline,
`PREDICTIONS-FROZEN.json` and Amendment 1 are each recorded in their own
commits. Results live in separate `RESULTS-*.md` files, and no earlier file
was edited after the fact. One wording correction, to S8, is recorded in
SIMULATOR-CASES.

## Criterion 2: measured flights, per-airframe MAPE

Bar: ≤ max(10 %, scatter floor + 5 pp).

| Set | Airframes | Pass | Fail |
|---|---|---|---|
| DOFPro programme, D and E flights (M4) | 5 | Emerald Streak 9.1, Top Shot 4.2, Mini DX3 Std 6.2 | G69N 31.9 / 35.1 (bar 16.4); Adventurer E 15.0 |
| Blind U flights (U1) | 2 | Vulcanite 6.2 | Adventurer 13.5 (+13.8 median) |
| R40 rebuild (published flights) | 20 | 17 (mean abs error 5.8 % on 23 flights; RASAero II scores 5.4 % on the same flights) | Qu8k and Proteus 6 (−12.2 %, Mach 3.4); Thunder & Lightning (+11.3 %) |

Notes on the failures:

- **G69N.** The accelerometer shows 13.0–13.6 g at burn, against 15.5 g in the model. The cause is either liftoff mass or delivered thrust, and the data cannot tell which. The same documented inputs produced apogees from 588 to 999 m.
- **Adventurer.** It flies high on every flight, which points to an under-prediction of transonic axial force. This fits the ARCAS finding under criterion 3.

## Criterion 3: coverage rows

| Row | Result |
|---|---|
| R1 trapezoid / subsonic | pass (F0, OpenRocket S1–S2, flights) |
| R2, R3 freeform and elliptical fins | pass. Equivalent trapezoid: CNα within 3 %, CP within 0.5 % of length (M1) |
| R4 boattail | pass. S9 is +7.3 % against OpenRocket |
| R5 ORK overrides | pass. Overrides exact; Emerald Streak and Vulcanite import and fly (M2, M3) |
| R6 transonic | **fail.** Steady Euler (with a sting) reproduces the tunnel's transonic fin rise within 14 % on the fine mesh, so the missing drag is inviscid fin–body interference. A single relief factor on the linear area rule failed its frozen consistency test (K varies 2.3–3.1× across three generic bodies), and nothing entered the engine ([RESULTS-R6-transonic-euler](RESULTS-R6-transonic-euler.md)). CP passes. With the tunnel's tripped boundary layer (TN D-4013), subsonic CA passes (1.7 % and 7.3 %), but transonic CA reads 22–32 % low (bar 15 %). The miss is the fins' transonic drag peak (RESULTS-C3-arcas-tripped) |
| R7 supersonic | **pass.** Apogee S8 +2.8 %; CP within 2.2 pp of ARCAS; ARCAS CA within 9.7 % of SU2 Euler + friction (frozen record; Astraea high by 8–11 %) |
| R8 staging | pass. S10 is +3.3 % against OpenRocket; events on the timeline exactly |
| R9 clusters | pass. Analytic checks; symmetric cluster equals N× single motor |
| R10 air brakes | pass. Camoes −4.6 % against RocketPy; controller −0.04 % on reachable targets |
| R11 hybrid | pass. Defiance is +8.5 % against RocketPy. Halcyon replaced: RocketPy's grain ODE hangs |
| R12 liquid | pass. SEB is +0.7 % against RocketPy. Hedy replaced: it needs CoolProp |
| R13 dual deploy | pass. Terminal velocity analytic; event altitudes |
| R14 two-stage supersonic | **pass.** S14 reaches Mach 2.05 in OpenRocket and 1.97 in Astraea. The square-fin revision reduces the apogee difference from −17.5 % to −5.9 % (bar 10 %). Across 61 eligible measured flights the largest error increase is 0.20 percentage points (bar 2). [S14 follow-up](RESULTS-R14-S14-CFD.md) |
| R15 hybrid + air brakes | pass |
| R16 freeform + transonic | inherits the Adventurer and R6 failures |

F0 (energy bookkeeping, mass and event checks) passes all 45 row checks.

## Criterion 4: user-facing error and evidence

The expected-error band is generated from 61 measured flights. In
leave-one-airframe-out testing it covers 56 % of flights, at a mean width of
±7.2 %; it is shown as a typical error, not a 90 % interval. Each recorded run
names the checks behind its configuration and its known gaps (C4).

Outputs no qualified flight has measured: rail-exit speed, descent rates and
drift. Time to apogee is not scored.

## Open physics leads, in priority order

1. **Transonic fin drag peak.** On ARCAS the measured fin increment near M = 1 is about 3× the method's. This fits the Adventurer overshoot. An independent reference now exists: Euler with a sting matches the tunnel rise. One scale factor on the linear area rule is not enough, because the relief depends on where the fins sit relative to the body's contraction. The next step is a generic-geometry sweep large enough to fit a two-parameter correlation and hold some geometries out.
2. **High-Mach drag.** RESULTS-S2: Astraea's aero coefficients, thrust and mass match RASAero II exactly on Qu8k and Proteus 6. The gap comes from the coast atmosphere: Astraea carries the site temperature anomaly up the whole column. Without it (ISA), Qu8k is −9.3 % and Proteus 6 −11.4 %. Next: a boundary-layer-confined site anomaly from a published profile, scored under the regression rule. Proteus 6 fin wave drag is cleared (RESULTS-S1-proteus6-fin-wave). Astraea's supersonic apogees run 3–11 points below RASAero II's on the same inputs, growing with Mach. The next step needs RASAero II's own term breakdown, which means Wine, a new dependency, so it waits for the owner. Earlier note: Qu8k and Proteus 6 use rounded fins and remain about 12 % low on apogee. The S14 comparison covers square fins through Mach 2, with a residual forward axial-force error of 14–17 % against Euler plus friction.
3. **G69N.** Needs an independent liftoff-mass or static-fire record. The programme requires documented inputs.

## Stop condition (2026-12-04), resolved by Amendment 2

The input-data search (option 1) found no liftoff-mass, static-fire or
as-flown records. The owner's fallback (option 2) became Amendment 2. After
the screen, the counted failures are Adventurer E (15.0 %), Adventurer U
(13.5 %), Qu8k (−12.2 %) and Proteus 6 (−12.2 %). Eight cells are reported
as input-inconsistent (RESULTS-A2-input-consistency). The original record
follows.

Criterion 2 needs every airframe in the frozen benchmark to pass. Two cannot
pass under the programme's rules:

| Airframe | MAPE / bar | Why no permitted method change can pass it |
|---|---|---|
| Mini DX3 Modified G69N (11 flights) | 31.9 % / 16.4 % (D), 35.1 % (E) | The flight accelerometer reads 13.0–13.6 g at burn against 15.5 g modelled. The documented liftoff mass or delivered thrust is wrong, and the data cannot tell which. Fitting either to these flights is forbidden (METRICS §1). |
| Thunder & Lightning (1 flight) | 11.3 % / 10 % | RASAero II, given the same published inputs, is +11.5 %. Two independent drag models agree, which points to the inputs, not the physics. |

Unblocking needs one of the following owner decisions:

- **Data:** an independent liftoff-mass or static-fire record for G69N, and
  corrected as-flown inputs for Thunder & Lightning. Public sources searched
  in earlier rounds did not have them.
- **Criterion:** for example, excluding airframes whose documented inputs are
  shown to be inconsistent with their own flight log, or with two
  independent simulators. A rule like this must be decided before any new
  scores are read.

The physics leads (transonic fin interference, high-Mach rounded fins) remain
open whichever option is chosen.

## Reproduce

Run `. /tmp/astraea-tool/env.sh` first. Raw inputs are in `~/rocketry-data`.

```
pnpm build:engine && pnpm exec vitest run
node scripts/run-coverage-rows.mjs <SimModels dir>
node scripts/run-programme-benchmark.mjs <dofpro-mirror> <motor-root> --out programme.json
node scripts/score-frozen-predictions.mjs <dofpro-mirror> PREDICTIONS-FROZEN.json out.json
node scripts/run-simulator-agreement.mjs <SimModels dir> <motor-root> <openrocket-cases.txt>
node scripts/score-arcas-calibrated.mjs
node scripts/generate-error-band.mjs
```

At commit `5f75634`, 211 test files and 2385 tests pass. Later commits change only documentation; the engine source is unchanged.
