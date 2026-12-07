# Track 2: calibrated apogee prediction interval (2026-12-05)

## Method (declared in the script header before coverage was computed)

`scripts/generate-prediction-interval.mjs`: split-conformal prediction with
leave-one-airframe-out (LOAO) calibration on the **signed** apogee errors
(predicted ÷ measured − 1) of the same 61 reproducible measured flights the
criterion-4 error band uses (R40 rebuild `results-dw.json`, DOFPro programme
`programme-dw.json`, blind U flights). Each airframe carries equal total
weight. The interval is the weighted 5th–95th percentile of the residuals:
a measured apogee lies in `[pred / (1 + q95), pred / (1 + q05)]`.

Measured residuals contain both model discrepancy and the error of real teams'
documented inputs, so this is a combined predictive interval: it replaces the
"typical error" line as the uncertainty statement, not the Monte Carlo input
dispersion (which stays labelled "input dispersion only").

## Result

| Quantity | Value |
|---|---|
| Flights / airframes | 61 / 26 |
| Residual 5 % / 50 % / 95 % | −12.2 % / +2.3 % / +15.0 % |
| LOAO coverage, airframe-weighted | **88.8 %** (target ≥ 80 %) |
| LOAO coverage, per flight | 70.5 % (43/61) |
| Mean LOAO width | 26.3 percentage points |
| By regime (per flight) | subsonic 25/39, transonic 12/15, supersonic 6/7 |

The old band (mean absolute error, read as ± typical error) covered 34/61 (56 %).

The per-flight figure is lower because 11 of the 61 flights are one airframe
(Mini DX3 G69N, +32 to +35 %), whose documented inputs disagree with its own
accelerometer (ACCEPTANCE-REPORT, Amendment 2). Weighting airframes equally
is the 1.0 gate's own rule ("each vehicle equal weight").

## Limits

- **Development data.** The model was chosen on these flights. This is a
  cross-validated estimate; the blind test is the quarantined cohort.
- The interval is shown only where the error band applies (built-up drag,
  site temperature set, within Mach 3.44 and 32.5 km). Outside, nothing is shown.
- Rail-exit speed, stability margin, descent rate and drift have no measured
  flight in this cohort; they are numerically / wind-tunnel verified only.

## Where it appears

- Flight results panel: `90 % interval lo–hi m (…coverage 89 % of rockets, 70 % of flights; development data)`.
- Verification summary (PDR/FRR) "Model limits" section.
- Monte Carlo: labelled input-dispersion-only bands, with a pointer to the calibrated interval.

Reproduce: `node scripts/generate-prediction-interval.mjs ~/rocketry-data/r40-rebuild/results-dw.json ~/rocketry-data/programme-dw.json ~/rocketry-data/untouched-scored.json docs/internal/accuracy-research/coverage-10pct/PREDICTIONS-FROZEN.json`
