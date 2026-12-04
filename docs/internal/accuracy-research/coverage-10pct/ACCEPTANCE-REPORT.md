# Coverage-10pct acceptance report (2026-12-04)

Branch `accuracy/coverage-10pct`. Nothing is merged, released or deployed.

**Verdict: the goal is not met in full.** (Updated 2026-12-04: R7 now passes; R6 subsonic passes; R14 now has a supersonic case and fails on apogee.) Most of the coverage matrix passes
its predeclared checks, and most measured airframes are within 10 %. Five
airframes, two engineering checks and one combination row remain open. They
are listed below and have not been hidden or relaxed. The only change to the
acceptance rules is Amendment 1, the scatter-floor bar. It was adopted, with
the user's approval, before the affected scores were read.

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
| R4 boattail | pass. S9 is +7.2 % against OpenRocket |
| R5 ORK overrides | pass. Overrides exact; Emerald Streak and Vulcanite import and fly (M2, M3) |
| R6 transonic | **fail.** CP passes. With the tunnel's tripped boundary layer (TN D-4013), subsonic CA passes (1.7 % and 7.3 %), but transonic CA reads 22–32 % low (bar 15 %). The miss is the fins' transonic drag peak (RESULTS-C3-arcas-tripped) |
| R7 supersonic | **pass.** Apogee S8 −3.4 %; CP within 2.2 pp of ARCAS; CA within 9.7 % of SU2 Euler + friction (frozen record; Astraea high by 8–11 %) |
| R8 staging | pass. S10 is +3.3 % against OpenRocket; events on the timeline exactly |
| R9 clusters | pass. Analytic checks; symmetric cluster equals N× single motor |
| R10 air brakes | pass. Camoes −4.6 % against RocketPy; controller −0.04 % on reachable targets |
| R11 hybrid | pass. Defiance is +8.5 % against RocketPy. Halcyon replaced: RocketPy's grain ODE hangs |
| R12 liquid | pass. SEB is +0.7 % against RocketPy. Hedy replaced: it needs CoolProp |
| R13 dual deploy | pass. Terminal velocity analytic; event altitudes |
| R14 two-stage supersonic | **fail.** S14 (J570W in the sustainer) reaches Mach 2.05 in OpenRocket and 1.73 in Astraea, but apogee is −17.5 % (bar 10 %). Thrust, mass, events and subsonic CD agree; Astraea's supersonic fin drag on 3 mm square-edged fins is about 75 % above OpenRocket's (RESULTS-R14-S14) |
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

1. **Supersonic fin drag.** Three findings point the same way: the ARCAS CFD (+10 %), S14 (blunt leading edge about 2× the stagnation-pressure estimate), and Qu8k and Proteus 6 flying −12 %. Next: an SU2 reference on the S14 sustainer under a frozen record, then a physics-based leading-edge term that must pass the flight regression rule.
2. **Transonic fin drag peak.** On ARCAS the measured fin increment near M = 1 is about 3× the method's. This fits the Adventurer overshoot. The transonic area rule explains the mechanism, but its nonlinear relief needs a transonic reference independent of ARCAS.
3. **G69N.** Needs an independent liftoff-mass or static-fire record. No flight-fitted value may be used.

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

At this commit, 211 test files and 2385 tests pass.
