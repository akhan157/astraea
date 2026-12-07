# Metrics, eligibility rules and tolerances (frozen 2026-12-03)

Nothing here may be changed after a comparison it governs has been run. A
needed change stops the programme and goes to the owner (goal stop rule).

## 1. Apogee (criterion 2)

**Measured value.** Maximum of the centred 5-sample running median of the AGL
altitude channel, in metres (the SC1 frozen definition). For a published
team-documented apogee (rule A5) the documented number is used as stated.

**Per-flight eligibility (all must hold):**

- A1 — an altitude channel with a declared unit (header, logger manual or
  source page), barometric or GNSS.
- A2 — an AGL reference: a native pad-zeroed AGL channel; or the median of
  ≥3 pre-liftoff samples; or, with fewer than 3, the logger's documented
  channel zero. GNSS uses the median of ≥3 pre-liftoff fixes.
- A3 — the peak is inside the record: at least one sample ≥1 s after the
  maximum shows descent. Touchdown is **not** required for apogee.
- A4 — the source does not mark the flight as anomalous (CATO, motor failure,
  early or failed deployment before apogee). Marking is read from the source
  page or file name only, never inferred from the model residual.
- A5 — for an E-status vehicle with no qualifying log, a measured apogee AGL
  published by the flying team, stated as measured (not simulated), is
  admissible and labelled "documented value".

**Prediction inputs.** Per flight: the as-flown motor (certified curve if one
exists, otherwise manufacturer), documented mass/CG, documented site
pressure/elevation, temperature and surface wind where recorded, otherwise the
documented defaults the app applies (shown in the report). No input is
adjusted per flight to reduce error.

**Metric.** Signed error e = (pred − meas)/meas. Per airframe:
MAPE = mean |e| over its eligible flights. **Pass: MAPE ≤ 10 %** for every
airframe in the frozen benchmark. Also reported: median signed e, flights
within ±10 %, n, and data status (D/E/U) — never pooled across statuses.

**Fitting rule.** No model parameter, constant, table or correction may be
fitted to any flight listed in EVIDENCE-INVENTORY §A or §B. Parameters may be
taken from: wind-tunnel or CFD references, static-fire/certification motor
data, published physics/empirical literature, and documented manufacturer
data. Every such source is cited in the method record.

**Regression rule (stop condition).** A method change that worsens any
measured flight's |e| by more than 2 percentage points stops the programme.

## 2. Components (criterion 3)

Reference conditions are those of the source (Mach, Re, α = 0 unless stated).

| Quantity | Reference | Band | Tolerance |
|---|---|---|---|
| CA (base-free) | ARCAS TN D-4013/4014 | M < 0.9 | MAE ≤ 10 % per body |
| CA (base-free) | ARCAS | 0.9 ≤ M ≤ 1.2 | MAE ≤ 15 % per body |
| CA | SU2 Euler + documented friction add-on (new runs, conditions frozen in the run record before solving) | M ≥ 1.5 | MAE ≤ 15 % per body |
| CP (% body length from tip) | ARCAS | each band | MAE ≤ 5 pp per body |
| Fin CNα, CP for equivalent-trapezoid conversion | closed-form strip integration of the same planform (fin_planform) | subsonic | CNα within 3 %, CP within 0.5 % body length |

## 3. Simulator agreement (criterion 3)

For each fixed case that RASAero II or OpenRocket can represent with
equivalent inputs (same geometry, motor file, mass/CG, launch conditions,
zero wind): |apogee_Astraea / apogee_ref − 1| ≤ 10 %. Discrepancies are
documented with the term-by-term drag and thrust comparison; no tuning to
the reference. If neither tool is runnable on this machine without a new
dependency, the programme stops and asks (goal stop rule).

## 4. Rows without a simulator reference

Each such row in COVERAGE-MATRIX.md lists (a) a subsystem reference check
with a tolerance and (b) a full-run acceptance check. Both are fixed there.

## 5. Uncertainty and other outputs (criterion 4)

- Each run shows apogee, the prediction interval (5–95 %) when the ensemble
  path runs, and the evidence line for its configuration (rows and data
  status that back it).
- Interval coverage = fraction of eligible measured flights inside their
  interval; width = (p95 − p05)/p50. Reported per airframe; no pass bar
  (reporting requirement only).
- Rail-exit speed, peak Mach, drogue/main descent rate, landing drift:
  measured error reported wherever the S4 evidence rules (docs/internal/
  execution-runs/S4-non-apogee-outputs/RESULT.md) admit an observation;
  otherwise the report states which measurement is missing.

## 6. Freeze protocol for untouched outcomes

1. Commit predictions for every §B flight with inputs, engine hash and model
   path in `PREDICTIONS-FROZEN.json`.
2. Only then open the §B logs, extract with §1, commit outcomes separately.
3. Score; report U results separately from D and E.
