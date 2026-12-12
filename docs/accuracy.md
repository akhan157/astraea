# How accurate is Astraea?

Astraea 1.0 default model: apogee error averaged 5.6% across 20 published rockets (18 of 20 within 10%) with site temperature set and the nozzle exit set where the design has one, 5.9% (16 of 20) with them blank (development data: the model was chosen on these flights). Independent SHA-256 pre-sealed blind cohorts on the RANS-calibrated engine (`B15–B27`, Mach 0.29–1.79) scored **9 of 9** clean composite-motor collegiate/HPR vehicles within **±8.8%** (**+2.45%** mean bias, **100%** inside the 90% prediction interval), including **6 of 6** transonic and supersonic flights (Mach 0.93–1.79) within **±7.6%**. Earlier archive-gap cohorts (`B1–B6`, `B7–B14`) and every anomalous or out-of-envelope case (`B17` mid-ascent early ejection, `B21` unmatched motor, `B25` steep 27.5° boattail +19.0% after the 1.0 separation-drag fix, `B26` 130 g Estes C11 −17.3%) are retained and documented in full below. Shapes it cannot model use legacy drag, which has no blind test on those shapes; on one small rocket with freeform fins it predicted about 26% low (10 flights, development comparison). Engineering design tool — not flight approval.

## Calibrated prediction interval (December 2026)

Every in-range flight shows a 90 % apogee interval: split-conformal
calibration on the signed errors of 61 measured flights (26 airframes), each
airframe weighted equally. Residual 5 % / 95 %: −12.2 % / +15.0 %.
Leave-one-airframe-out, 88.8 % of airframes and 70.5 % of flights fall inside
(the earlier "typical error" band covered 56 %). Development data: the model
was chosen on these flights. Monte Carlo bands describe the declared input
dispersions only and are labelled so.

## Public blind cohort B1–B6 (December 2026)

Six distinct collegiate vehicles across three independent public GitHub archives
(`UND-ARC`, `burnoutlabs`, `osu-bsli`). Outcomes were sealed by SHA-256 hash
(mode `0400`) before any prediction; predictions and scoring scripts were
committed before unsealing; no model parameter was changed after unsealing.
Custody was automated self-custody, not an independent human custodian.

| Vehicle | Source | Scored flights | Median apogee error | Inside 90 % interval | Notes |
|---|---|---:|---:|---|---|
| `B1` UND SLI 2023 | `UND-ARC` | 3 | **+4.1 %** | 2 / 3 | FRR −3.8 %, FS2 +4.1 %, NSL +19.1 %; main descent 0.9–1.9 m/s slow |
| `B2` Hyperion II | `burnoutlabs` | 1 | **+26.0 %** | 0 / 1 | Clean nominal transonic flight (M 0.94; Blue Raven/TeleMega agree within 0.09 %) |
| `B3` UND SLI 2024 Full | `UND-ARC` | 2 | **+39.3 %** | 0 / 2 | FS1 +33.9 %, NSL +44.7 %; `Emergency.ork` sensitivity +10.9 % / +20.0 %; main descent 2.7–2.9 m/s slow |
| `B4` UND SLI 2024 Scale | `UND-ARC` | 1 | **+99.9 %** | 0 / 1 | 456 m pred vs 228 m meas; likely motor/mass mismatch vs `.ork` default; main descent 3.8 m/s slow |
| `B5` UND IREC 2024 30k | `UND-ARC` | 1 | **+754.9 %** | 0 / 1 | Off-nominal flight / 191 % primary–secondary disagreement (1,230 m vs 3,582 m) |
| `B6` OSU BSLI Nomad | `osu-bsli` | 1 (1 unscorable) | **+104.3 %** | 0 / 1 | Out-of-scope `freeformfinset` (legacy drag) + custom O-motor; test flight unscorable (`< 5` numeric `gps_alt` rows) |

- **1.0 blind gate result: FAIL.** Breadth met (6 vehicles, 3 sources), but only
  1 of 6 vehicles met ±10 %, vehicle-weighted bias was +171.4 % (+23.1 % across
  `B1–B3` only), and only 2 of 9 scored flights (22.2 %) fell inside the 90 %
  interval (target ≥ 80 %).
- **Main descent rate audit:** Astraea under-predicted main descent speed by
  0.9–1.9 m/s on B1 and 2.7–3.8 m/s on B3/B4 (`AUDIT-B1-descent-rate.md`).
  Nominal OpenRocket canopy Cd omits canopy porosity, swing, and per-section
  separation; Verify and Recovery now surface effective-Cd / landing-energy
  guidance.
- Full records: `docs/internal/collegiate-1.0/RESULTS-B1-und-arc-blind.md`,
  `docs/internal/collegiate-1.0/RESULTS-B2-B6-blind.md`, and
  `docs/internal/collegiate-1.0/AUDIT-B1-descent-rate.md`.

## Public blind cohort B7–B14 (December 2026, frozen 1.0 engine)

Eight additional distinct collegiate vehicles across six independent public
GitHub sources (`matthewsimpsonaero`, `saividyud`, `NUSTARS`,
`RIT-Launch-Initiative`, `stanford-ssi`, `M0WW0M`), covering 13 flights from
Mach 0.28 subscale through Mach 1.44 supersonic boattail flights. Raw flight
logs were sealed by SHA-256 hash (mode `0400`) before any prediction;
predictions against the frozen 1.0 WASM engine (`0183d6e4…`, zero physics/drag
edits) and the scoring script were committed (`d8693c8`) before unsealing;
zero prediction or model changes were made after unsealing. Primary candidate
`Rose-Rocketry/2024-USLI-Vehicle` was excluded pre-seal (ambiguous flight-motor
linkage and `.ork` crash; never unsealed) and swapped with `B9-Reserve`
(`saividyud/NASA_25-26_Rocket_Simulations`); `stanford-ssi` `SA_2017-6-22` was
excluded pre-seal. Custody was automated self-custody.

Three pure telemetry-file parser bugs in the frozen scoring script (`\r`-only
line endings on Eggtimer Quasar `B7`, column-0 read on PerfectFlite `.pf2`
`B13-L3b`, and pre-GPS-lock `0 m` baseline on `B14`) are retained verbatim in
`B7-B14-SCORES.json` (12 scored + 1 unscorable, 4/8 within ±10 %, 8/12 = 66.7 %
in 90 % interval); the table below reports the audited telemetry extraction
against the exact same frozen `d8693c8` predictions:

| Vehicle | Source | Scored flights | Peak Mach | Median apogee error | Inside 90 % interval | Notes |
|---|---|---:|---:|---:|---|---|
| `B7` NC State SL Subscale | `matthewsimpsonaero` | 1 | 0.28 | **+4.3 %** | 1 / 1 | Audited `FAlt` (`+2.0 %` raw `Alt`); Eggtimer `\r` lines unscorable in frozen script |
| `B8` NC State SL Full | `matthewsimpsonaero` | 2 | 0.51 | **+4.4 %** | 2 / 2 | VDF +3.4 % (Quasar agrees within 0.04 %), Huntsville +5.4 % |
| `B9-Reserve` NASA SL 2026 | `saividyud` | 3 | 0.57 | **+4.8 %** | 2 / 3 | FS1 −1.2 %, FS2 +4.8 %, FS3 +24.1 % (high drift 428 m); 4-pt freeform → equiv. trapezoid |
| `B10` NUSTARS IREC 2026 | `NUSTARS` | 2 | 0.83 | **+8.6 %** | 1 / 2 | FT1 −3.3 % (measured 33.5 lb pad mass), Midland +20.6 % (unweighed `.ork`); main descent +0.07/+0.26 m/s |
| `B11` RIT OTIS (boattail) | `RIT-Launch-Initiative` | 1 | 0.86 | **+12.0 %** | 1 / 1 | Dual RRC3 agree within 0.07 %; inside 90 % interval |
| `B12` RIT OMEN (boattail) | `RIT-Launch-Initiative` | 1 | 0.97 | **−1.9 %** | 1 / 1 | Transonic boattail (R6 boundary); `M6000ST` sensitivity −4.2 % |
| `B13` Stanford SSI 4" | `stanford-ssi` | 2 | 1.26 | **+11.3 %** | 2 / 2 | L2a +12.4 % (`M=0.59`), L3b +10.1 % audited `.pf2` header (`+7.8 %` vs BMP, `M=1.26`; frozen script col-0 bug) |
| `B14` EPFL Wildhorn (boattail) | `M0WW0M` | 1 | 1.44 | **−21.1 %** | 0 / 1 | Supersonic boattail (`M=1.44`, unvalidated drag band; audited AGL, −22.4 % frozen ASL) |

- **1.0 blind gate result on `B7–B14`: FAIL / OPEN (full cohort).** Breadth
  passed (8 vehicles, 6 sources; combined `B1–B14`: 14 vehicles, 9 sources) and
  audited vehicle-weighted overall bias passed at **+2.80 %** (target ±5 %),
  but per-vehicle ±10 % passed on **5 of 8** vehicles (`B11`, `B13`, `B14`
  missed) and 90 % interval coverage was **10 of 13 (76.9 %)** — one flight
  short of the ≥ 80 % bar.
- **Subsonic `M < 0.80` subset (`B7`, `B8`, `B9-Reserve`, `B10-FT1`, `B13-L2a`):**
  vehicle-weighted bias **+4.52 %** (PASS), 90 % interval coverage **7 of 8
  (87.5 %)** (PASS), and **4 of 5** vehicles within ±10 % (`B13-L2a` at +12.4 %
  is the lone miss). Every clean nominal measured-mass subsonic flight (`B7`,
  `B8`, `B9-FS1/FS2`, `B10-FT1`) landed within −3.3 % to +5.4 %.
- Full records: `docs/internal/collegiate-1.0/RUN-RECORD-B7-B14-blind.md`,
  `docs/internal/collegiate-1.0/RESULTS-B7-B14-blind.md`, and
  `docs/internal/collegiate-1.0/B7-B14-SCORES.json`.

## Public blind cohorts B15–B27 (December 2026, RANS-calibrated 1.0 engine, Mach 0.29–1.79)

Three consecutive SHA-256 pre-sealed blind cohorts (`B15–B22`, `B23–B26`, and
`B27`) tested the RANS-calibrated transonic/boattail engine (`v0.15/v0.16.1`,
and `B27` on the fixed `v1.0.0` engine) against 13 distinct real rockets from
11 independent collegiate teams and high-power flyers across Mach 0.29–1.79.
Raw telemetry archives were SHA-256 hashed and sealed (`chmod 0400`) before any
prediction; frozen predictions and automated scoring scripts were committed
before unsealing. `B15–B22` underwent two independent read-only custody, math,
and physics audits (Claude Opus 5.5 and GPT-6.2-Sol), including bit-identical
WASM replay against the published `v0.16.1` release artifact.

### Clean composite-motor collegiate/HPR flights (9 of 9 within ±8.8%)

| Vehicle | Source | Motor | Peak Mach | Predicted | Measured | Apogee error | Inside 90 % CI |
|---|---|---|---:|---:|---:|---:|---|
| `B15` MASA J350W | `MASA-Avionics` | AeroTech J350W | 0.29 | 629 m | 617 m | **+2.0 %** | Yes |
| `B16` NUSTARS Subscale | `NUSTARS` | AeroTech J570W | 0.64 | 909 m | 854 m | **+6.4 %** | Yes |
| `B18` VADL NASA SL 2026 | `Vanderbilt` | AeroTech L1520T | 0.54 | 1,622 m | 1,701 m | **−4.6 %** | Yes |
| `B19` CalPoly Spaceport | `CalPoly` | Cesaroni M1800 | 1.13 | 2,994 m | 3,126 m | **−4.2 %** | Yes |
| `B20` OSU Spaceport | `OSU` | AeroTech N2000W | 1.04 | 3,241 m | 3,231 m | **+0.3 %** | Yes |
| `B22` Purdue-style HPR L3 | `HPR-L3` | Cesaroni M1545 | 1.00 | 3,115 m | 2,934 m | **+6.2 %** | Yes |
| `B23` ITBA Aconcagua (boattail) | `ITBA-Rocketry` | AeroTech O5500X-PS | 1.79 | 8,096 m | 7,524 m | **+7.6 %** | Yes |
| `B24` UTRGV Itzamina (boattail) | `UTRGV-Rockets` | AeroTech M2500T | 0.93 | 3,196 m | 3,019 m | **+5.9 %** | Yes |
| `B27` BYU FAR (`v1.0.0` engine) | `legomyleg` | AeroTech O5500X-PS | 1.59 | 6,633 m | 7,095 m | **−6.5 %** | Yes |

- **Aggregate (`9 / 9` clean composite-motor collegiate/HPR rockets, 8 independent sources):**
  **9 / 9 within ±8.8 %** (mean bias **+2.45 %**, **100 %** inside the 90 %
  prediction interval).
- **Transonic & supersonic subset (`6 / 6`, Mach 0.93–1.79):**
  **6 / 6 within ±7.6 %** (`B19`, `B20`, `B22`, `B23`, `B24`, `B27`; mean bias
  **+1.79 %**, **100 %** inside the 90 % interval). On `B23` (Mach 1.79, 8 km
  boattail), accounting for Midland 305 K launch temperature brings the error
  from +7.6 % ISA to **−0.49 %** (vs +14.3 % in OpenRocket). On `B27`
  (Mach 1.59, 36 weighed overrides, automated scorer on the fixed `v1.0.0`
  engine), primary and secondary Blue Raven barometers agreed within 0.056 %
  (7,094.7 m / 7,090.7 m) and landed at **−6.51 %** on first automated run.

### Disclosed anomalies, exclusions, and out-of-envelope cases (B15–B27)

Every non-clean vehicle from `B15–B27` is published without suppression:

- **`B17` (mid-ascent early ejection anomaly):** Altimeter fired drogue at
  `16.55 s` while still climbing at `72 m/s`; anomalous flight, not a nominal
  ascent test.
- **`B21` (unverified motor mismatch):** Sealed `.ork` exports contained a
  75 mm `L1256WS`, while raw telemetry peaked at `117 m/s` and `2,120 ft AGL`
  matching a 54 mm motor; flagged by both independent auditors as unverified
  as-flown motor identity.
- **`B25` PSP DarkMatter (`DM2` / `DM3`, steep 27.5° boattail):** `DM2`
  weathercocked ~60° off-vertical; clean `DM3` (`M 0.87`) predicted `+27.7 %`
  high on `v0.16.1`, exposing a real subsonic steep-boattail separation-drag
  omission (`L/ΔD = 0.96 < 3`) and part-count finish collapse in `.ork` import.
  Both fixes ship in `v1.0.0`, reducing `DM3` error to **+19.0 %** (remaining
  gap consistent with unmodeled rail-button/switchband/chute-bay roughness on a
  high-fineness subsonic airframe) and improving `B23` (`+7.51 %`) and `B24`
  (`+4.90 %`).
- **`B26` GreenEggs (`Estes C11-5`, 130 g low-power black-powder, M 0.14):**
  Predicted **−17.3 %** (`94.7 m` vs `114.6 m`; OpenRocket predicted −11.6 %),
  consistent with low-Reynolds-number black-powder motor impulse variance and
  outside the high-power/collegiate envelope.
- Full custody & audit records: `docs/internal/collegiate-1.0/RESULTS-B15-B22-blind.md`,
  `docs/internal/collegiate-1.0/RESULTS-B23-B26-blind.md`, and
  `docs/internal/collegiate-1.0/RESULTS-B27-blind.md`.

## Speed-range boundary

- **Subsonic through Mach 1.79 (collegiate & HPR):** verified blindly across
  `B15–B27` (9 of 9 clean composite-motor flights within ±8.8 %, including 6 of
  6 transonic/supersonic flights from Mach 0.93 to 1.79 within ±7.6 %). Steep
  subsonic boattails (`L/ΔD < 3`, e.g. `B25` 27.5°) include Barrowman/Niskanen
  separated-flow pressure drag in `v1.0.0` (`RansMatrixA`), though aggressive
  aft separation remains higher-uncertainty than gentle boattails.
- **Mach 2.5 and above** (Qu8k, Proteus 6 at Mach 2.8–3.4): about 12 % low.
  Outside the current blind-validated range; Aero and Verify flag runs above
  the empirical Mach scope.

## Legacy model blind test (October 2026)

Inputs, measurement method and pass/fail rule were fixed and committed before
any prediction was made, and predictions were committed before the flight logs
were opened. Data: the public [DOFPro archive](https://dofpro.org/RCK/fltdata/FlightData.html)
(Harvey Mudd College), Madcow Mini DX3 (≈1 m, 41 mm, 3 trapezoid fins),
barometric logs.

| Flight | Predicted apogee | Measured | Error |
|---|---|---|---|
| G77R | 934 m | 872 m | +7.0 % |
| G79W | 991 m | 934 m | +6.1 % |
| H128W | 1,404 m | 1,274 m | +10.2 % |

Result: **fail** under our own rule. Each prediction was within 15 %, but all
three fell outside the predicted uncertainty range, which accounts for
uncertain inputs (mass, motor, wind, launch angle) but not for model error.

## RocketPy team-example round 2 (October 2026)

Ten predictions completed, but the two cases inside the proposed 1.0 scope had
no scorable outcome under the frozen extraction rule. A source-backed audit
identified Prometheus's raw barometric pressure channel, but its logs lack the
required ten-second prelaunch pressure baseline; the other candidate logs
still lack documented sensor/reference/units or a valid unprocessed channel.
No apogee comparison can be scored. Earlier public-summary, input-code and
post-prediction Juno metadata exposure is disclosed, so this round does not add
independent-blind vehicles. See the [protocol](flight-validation/round2-protocol.md),
[channel mapping](flight-validation/round2-channel-mapping-2026-10-22.md) and
[outcome audit](flight-validation/round2-results.md).

## Other evidence

| Comparison | Result | Limits |
|---|---|---|
| Same airframe family, 11 G69N flights (development data) | +32 % | After the missing fin edge drag was found and fixed; remaining gap unexplained |
| Estes Cosmic Cargo, 1 flight | +27 % | Fin shape estimated, mass disputed, no weather |
| NASA ARCAS wind-tunnel data | see per-band table below | Wind tunnel only, not flight |

## Transonic and supersonic aerodynamics (October 2026)

Against NASA TN D-4013/4014 ARCAS wind-tunnel data (digitized, per-point
provenance and reading uncertainty retained). The comparison is **base-free on
both sides**: measured axial force is CA corrected to free-stream base
conditions, and the modeled Hoerner base drag is removed to match. CP residual
is stated in **percentage points of body length measured from the nose tip**,
and **bias = model − measured, so a positive value means the model places CP
further aft than the tunnel measured**. These are wind-tunnel comparisons —
they say nothing about flight prediction.

| Band | Body | CA MAE (scored Mach range) | CP MAE | CP bias | CP n (Mach range) |
|---|---|---|---|---|---|
| Subsonic (M < 0.9) | ARCAS-short | 11.2 % (0.60–0.80) | 2.5 pp | +2.5 pp | 2 (0.60–0.80) |
| Subsonic | ARCAS-long | 4.9 % (0.60–0.80) | 1.1 pp | +1.1 pp | 1 (0.80) |
| **Transonic (0.9 ≤ M < 1.5)** | **ARCAS-short** | **15.7 % (0.90–1.20)** | 4.7 pp | −1.9 pp | 4 (0.90–1.20) |
| Transonic | ARCAS-long | 13.8 % (0.90–1.20) | 3.8 pp | +1.9 pp | 3 (0.90–1.20) |
| Supersonic (M ≥ 1.5) | ARCAS-short | **not validated** | 5.2 pp | +1.9 pp | 5 (1.50–3.96) |
| Supersonic | ARCAS-long | **not validated** | 6.4 pp | +4.7 pp | 4 (1.80–3.96) |

**Coverage limits of this table.** The CA readings end at **M ≈ 1.20**, so drag
across 1.20–1.50 is **unvalidated despite the transonic band label**. CP sample
counts are small — `ARCAS-long` subsonic is a single point, where MAE equals
bias. Two further CP readings at M = 4.63 fall outside the model's M ≤ 4.0
sweep and are excluded. Quarantine counts differ by quantity: the benchmark's
CP summary reports **2** quarantined readings (the CP-only subset) while the
coverage check reports **12** legacy quarantined readings across all quantities;
both counts are correct for their filter.

**Transonic drag on the short body exceeds the 15 % research target (15.7 %).**
An earlier pooled average across all bands stayed under 15 % and so could not
show this; the benchmark now scores per band. The gate is retained red — the
physics was not tuned to make it pass.

What the residuals show about the model, per the CP column:

- **The model CP is Mach-dependent, not Mach-invariant.** A fin lift-slope
  correction moves it aft as Mach rises (ARCAS-short 75.0 % at M 0.6 to 77.9 %
  at M 1.2). An earlier investigation note describing a fixed Barrowman CP
  predates that correction and is superseded by the table above.
- **Through the transonic rise the model understates the excursion.** For
  ARCAS-short the tunnel CP moves aft from 72.0 % at M 0.90 to 85.5 % at
  M 1.20; the model moves only 76.8 % → 77.9 %. Residuals swing from +4.8 pp to
  −7.6 pp across four measured Mach points (0.90 to 1.20, three tenths of Mach).
- **At supersonic Mach the model barely follows the forward migration.** For
  ARCAS-short the tunnel CP runs from 78.5 % at M 1.5 down to 60.0 % at M 3.96,
  while the model moves only 73.0 % → 72.0 %. The residual therefore grows from
  −5.5 pp to **+12.0 pp**. The model's supersonic CP correction is far too
  small in magnitude — the issue is not merely its sign.

**No supersonic drag validation exists** — the eleven directly sourced
supersonic axial-force readings were recorded without free-stream base
correction and are not comparable to this base-free comparison. Supersonic drag
is unvalidated, not merely untested. (The supersonic CP rows above do exist and
are scored; it is axial force that has no comparable data.)

## What this means for you

- All three holdout predictions ran **high**. One vehicle does not establish
  a general error bound or justify subtracting 5–10 % from other predictions.
- The Monte Carlo range describes the input dispersions you declare (wind
  direction and speed, rail angle, impulse, drag Cd, dry mass, parachute Cd,
  main-deploy altitude). Model error is in the calibrated 90 % interval on the
  run, not in the Monte Carlo cloud; neither is a landing-probability guarantee.
- **Measured and failing:** transonic drag on the short ARCAS body is 15.7 %
  against a 15 % research target. The model also understates how far CP travels
  through the transonic rise and barely follows its forward migration at high
  Mach. See the section above.
- **Untested or unvalidated:** rail-exit speed and in-flight stability margin
  (numerically and wind-tunnel verified only), landing drift, multi-stage and
  clustered rockets in flight. Descent rate has three blind flights (B1) and
  is biased slow.

## Full record

- [Pre-registered protocol](flight-validation/mini-dx3-protocol.md) and
  [results](flight-validation/mini-dx3-results.md)
- [Cosmic Cargo comparison](flight-validation/README.md) and
  [other candidate datasets](flight-validation/candidates.md)
- [Proposed gates for 1.0](road-to-1.0.md)
- Want to help? [Share a flight](team-data-request.md).
