# Coverage-10pct acceptance report (2026-12-04)

Branch `accuracy/coverage-10pct`. Nothing is merged, released or deployed.

**Verdict: the goal is not met in full.** Most of the coverage matrix passes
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
| R6 transonic | **fail.** Calibrated CP passes, but ARCAS CA reads 32–42 % low (bar 15 %). Subsonic CA also misses, by 13–21 % |
| R7 supersonic | apogee pass (S8 −3.4 %); CP within 2.2 pp of ARCAS. **CA against CFD not done** |
| R8 staging | pass. S10 is +3.3 % against OpenRocket; events on the timeline exactly |
| R9 clusters | pass. Analytic checks; symmetric cluster equals N× single motor |
| R10 air brakes | pass. Camoes −4.6 % against RocketPy; controller −0.04 % on reachable targets |
| R11 hybrid | pass. Defiance is +8.5 % against RocketPy. Halcyon replaced: RocketPy's grain ODE hangs |
| R12 liquid | pass. SEB is +0.7 % against RocketPy. Hedy replaced: it needs CoolProp |
| R13 dual deploy | pass. Terminal velocity analytic; event altitudes |
| R14 two-stage supersonic | **not demonstrated.** S11–S13 peak at Mach 1.05–1.37, below their own Mach 1.5 precondition |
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

1. **Transonic and subsonic CA against ARCAS.** This likely shares a cause with the Adventurer overshoot. Fin anchors appear only in TN D-4013 Fig. 1(b), and the reflex lip was omitted.
2. **Supersonic CA against SU2.** Run it only outside the rocketry programme's timed jobs. It may explain the −12 % on Qu8k and Proteus 6.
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
