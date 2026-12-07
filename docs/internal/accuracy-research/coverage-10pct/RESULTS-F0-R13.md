# F0 (common full-run check) and R13 (recovery)

`node scripts/run-coverage-rows.mjs <SimModels>` with `MOTOR_ROOT`, `CAMOES_REF`,
`CAMOES_THRUST`, `TANK_REF` set now applies **F0** to a flight of every row it
covers: touchdown; ascent energy bookkeeping from telemetry
`|Σ m·v·Δv + m·g·Δh − W_thrust − W_drag| ≤ 1 %` of the thrust work (variable-
mass power balance, trapezoidal on the recorded samples, thrust along the body
axis via the angle of attack); the manifest names the drag model; and a JSON
round trip of the inputs reproduces the apogee bit for bit.

| Row | Flight | Energy residual | Result |
|---|---|---:|---|
| R1 | Standard Mini DX3 G77R (trapezoid fins) | 0.04 % | pass |
| R2 | Top Shot E12 (freeform fins; manifest names the conversion) | 0.04 % | pass |
| R3 | Mini DX3 with elliptical fins (manifest names the conversion) | 0.03 % | pass |
| R5 | Emerald Streak C6 (ORK stage override imported) | 0.44 % | pass |
| R6 / R16 | Adventurer J510W, M 1.06, freeform fins | 0.23 % | pass |
| R9 | 2× C6 cluster | 0.31 % | pass |
| R13 | Standard Mini DX3 H128W, main canopy | 0.74 % | pass |

**R13.** Main deploys at its declared 150 m (event at 150.0 m); steady descent
below 110 m equals the analytic terminal velocity `√(2mg/(ρ·CD·A))` within
0.37 % worst over 341 samples.

**Defect found by F0.** The Adventurer ORK flight timed out (300 s horizon,
still descending at 1,062 m). The ORK importer ignored `<deployevent>`, so the
list-order rule flew the file's first chute — its 1.143 m main, set to open at
200 m — as the drogue at apogee. The importer now maps `apogee` → drogue and
`altitude` → main (and reports the file's own main altitude, since Astraea
opens the main at the flight setting). Test: `orkParser.test.ts`. Apogee-only
benchmark numbers do not change (no DOFPro flight moved).
