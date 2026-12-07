# M4 — criterion-2 programme benchmark and sensor-equivalent apogee

**Harness.** `src/validation/programme/{manifest,programme}.ts`, run with
`node scripts/run-programme-benchmark.mjs ~/rocketry-data/dofpro-mirror ~/rocketry-data/bench-root --out <json>`.
Every flight goes through the normal app path: ORK import (M2/M3), the
documented DOFPro mass/CG applied with the existing `reconcileStageAggregate`,
the pinned motor curve, `simulateFlight` with app defaults (calibrated drag).
Measured apogee follows METRICS §1 exactly (Raven: native AGL channel via the
strict ragged-row decoder; MS5: pressure altitude above the pre-liftoff pad
median). Summaries are per airframe **and** data status, never pooled.

**Corrections made while building it (no flight outcome consulted):**

1. Raven rows are ragged (a finished channel drops its three cells), so the
   fixed-position reader in `/tmp/diag/raven.py` used for the BASELINE
   diagnosis misread every channel after the first short one. Accelerometer
   numbers there (first channel) stand; the barometric apogees quoted for
   the 11 G69N flights (738–970 m, 839 m) were wrong. Correct values below.
2. Raven writes missing values as `-1.#QNAN`; the strict decoder now reads
   them as NaN instead of rejecting the file (7 logs were rejected).
3. Undocumented site temperatures (Emerald Streak, G69N Oct-2018) first used
   15 °C / 68 °F; METRICS §1 requires the app default (ISA). Corrected.

**Method M4 — sensor-equivalent apogee.** Both logger types turn pressure
into height with the ISA lapse. For a constant-lapse atmosphere their AGL
reading equals the geometric AGL × T_ISA(pad pressure altitude) / T_pad,
exactly. The comparison therefore uses the prediction of what the altimeter
reads, from the same atmosphere the run used (factor 1 when the temperature
is undocumented). The measured-value rule is unchanged; the JSON keeps the
geometric prediction and the factor for every flight.

**Result (engine `1fe59f4f…`, JSON `~/rocketry-data/programme-m4.json`):**

| Airframe | n | Status | MAPE % | Median signed % | Within ±10 % | ≤10 % |
|---|---:|---|---:|---:|---:|---|
| Mini DX3 Modified (G69N) | 1 | D | 31.9 | 31.9 | 0/1 | FAIL |
| Mini DX3 Modified (G69N) | 10 | E | 35.1 | 30.0 | 0/10 | FAIL |
| Mini DX3 Standard | 3 | E | 6.2 | 5.9 | 3/3 | pass |
| Top Shot | 1 | D | 4.2 | −4.2 | 1/1 | pass |
| Top Shot | 5 | E | 4.2 | −4.7 | 5/5 | pass |
| Adventurer | 1 | D | 2.4 | 2.4 | 1/1 | pass |
| Adventurer | 1 | E | 15.0 | 15.0 | 0/1 | FAIL |
| Emerald Streak | 10 | E | 9.1 | −6.9 | 7/10 | pass |

Emerald Streak was −26.3 % median on legacy drag (BASELINE); it now flies
the calibrated method with correctly seated fins and the documented mass.

**Open.** G69N: the same outer airframe as the Standard Mini DX3 (which
scores 6.2 %), on a 38 mm G69N instead of 29 mm motors. The accelerometer
(first channel, valid) gives burn-phase specific force ≈ 13.0–13.6 g at
t ≈ 0.3 s, where the model has 15.5 g; at that speed drag is negligible, so
either liftoff mass is ≈ 0.59–0.61 kg rather than 0.546 kg or the delivered
thrust is 8–12 % below the 2007 NAR curve. The data cannot separate them and
no flight-fitted value is allowed. The 11 measured apogees also span
588–999 m on identical documented inputs, so even a predictor at their
median would have MAPE ≈ 16 %.
