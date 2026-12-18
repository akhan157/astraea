# Astraea 2.2 Phase 2 — Blind Validation Audit Report (`B32–B38`)

- **Scored At (UTC):** `2026-12-18T19:28:04.466Z`
- **Pre-Registration Digest:** `ae2f93d944d3fd23ab65bec59c6086633d4c60ecca49307cb279bfb446587934` (commit `82b1e57`, byte-identical; revised from initial draft `efeedb8` before predictions ran — see Custody Disclosures)
- **Frozen Predictions Digest:** `eed3dbbfbde5aae610ea34e7f88de3a879e9818d20f080d6eeef2f256a3c5395` (commit `bb9e878`, byte-identical)
- **Pinned WASM Binary:** `a7f44c6e31204980c00f292afdf06e874cf5052cd7c9c62ae2b38753e3902390` (local gitignored binary)
- **Up-Front Hash Verification:** **PASSED** — all `.ork`, `.eng`/`.rse`, archived Open-Meteo JSON, sealed telemetry, companion GPS, and `B32` companion ZIP hashes verified prior to reading outcomes.
- **Provenance / Scope Impact:** **ZERO promotions.** `Monte Carlo` / `RecoveryMapPanel`, `cal-e1` Drag Calibration, and `validationScope.ts` all remain at their v2.2.0 release-gate tiers.

> **Critical Audit Reclassifications (Preserving Frozen Commits `82b1e57` & `bb9e878` Untouched):**
> 1. **Historical Overlap Reclassification (`B37` = `B6` OSU Nomad):** Automated SHA-256 scanning across all `281` prior JSON manifests in `docs/internal/` detected that `B37` shares the exact design (`e03cc595`), motor (`12ff3e19`), and TeleGPS log (`6fe0e3d3`) hashes of `B6-OSU-Nomad-Test` in `docs/internal/collegiate-1.0/B2-B6-SEALED-MANIFEST.json`. The zero-overlap claim in `blind-cohort-prereg-v2.2.md` was therefore erroneous. `B37` is **reclassified as historical replay** and excluded from all novel-cohort metrics below.
> 2. **Disqualified OpenRocket Simulation Exports (`B32a/b/c`):** The three pre-registered uncompressed CSVs (`-orx.csv` / `-or-export.csv`) were OpenRocket simulation exports (`# N data points written for 58 variables`), NOT real flight hardware. They are disqualified from hardware tables; the **as-registered novel primary cohort therefore contains zero scorable `B32` flights**. Scoring the immutable `bb9e878` frozen predictions against the four real Blue Raven companion ZIPs (`B32a-hw`..`B32c-hw2`) is reported strictly in a separate **Post-Unseal Amended Hardware Stratum**.
> 3. **Frozen Prediction `250 m` Main-Deploy Fallback:** In `bb9e878`, `orkParser` did not retain `.ork` parachute deployment altitudes, so all dual-deploy frozen predictions silently used the `250 m` fallback instead of `.ork` XML altitudes (`91.44 m`–`457.20 m`). Disclosed programmatically below.

---

## Executive Gate Summary (Novel Real-Hardware Cohort Only, Excluding `B37 = B6` Replay)

| Gate | As-Registered Novel Primary Result | Post-Unseal Amended / Exploratory Diagnostic (Non-Gating) | Disposition |
| --- | --- | --- | --- |
| **Gate 0** (Retrospective Archived-Forecast GPS) | **2/2 HIT** (`B33` isolated `TkSpjutWea`, `B34`) on Circular R90, KDE 1.0× 90%, KDE 1.5× 90%; 95% CP CI **15.8%–100.0%**, one-sided 80% lower bound **44.7%**; median miss **198.8 m**, bearing **59.9°**; same-run KDE/circ ratio **1.278** (> 0.50 target) | Retrospective launch-hour weather (not T−3h/T−6h prospective); MC supported runs 46/120 (38.3%) & 27/120 (22.5%) | **HOLD** — `Engineering model` (retrospective weather, `n = 2 < 10/20`, 80% LCB 44.7% < 75%, sharpness > 0.50) |
| **Gate 1** (Recovery Descent, Hardware-Event Aligned) | Prereg novel DD (`n = 2`, `B34` & `B38`): Main bias **+0.79**, MAE **0.79 m/s** · Drogue bias **+8.71**, MAE **11.58 m/s** · SD (`n = 1`, `B36`): **-14.27 m/s** | Post-unseal amended `B32` DD (`n = 4`): Main bias **+0.03**, MAE **0.41 m/s** · Drogue bias **-1.58**, MAE **1.58 m/s** | **HOLD** — No tier promotion (drogue high MAE on `B38`, single-deploy `B36` anomaly, frozen `250 m` fallback) |
| **Gate 2** (`cal-e1` Drag Calibration) | **0/0** valid as-registered novel multi-flight airframes (`B35b` never launched; `B32` prereg CSVs disqualified) | Amended `tpring-ptoy` chronological fit (`B32a-hw`, peak coast M=0.865): **ABSTAINED** (combined valid `2/7` with Wave 4 `dofpro-mirror`). Exploratory subsonic fit (`B32c-hw1`, M=0.71) passed all screens (**ELIGIBLE**) yet regressed held-out MAE by **+11.10 pp** (screen failure vs <= 2.0 pp rule) | **HOLD** — `Engineering model` (screen failed no-regression check; eligible `2/7` < `>= 6`) |
| **Gate 3** (Blind Apogee) | As-registered novel launched (`n = 5`, excl. 0-launch `B35b`): **2/5** in 90% PI, median \|err\| **33.49%**, mean signed **+134.85%** (all 6 logs incl. `B35b`: mean **+9146.60%**) | Post-unseal amended `B32` (`n = 4`, 1 airframe / 3 frozen preds): **4/4** in 90% PI, median \|err\| **6.70%**. Exploratory motor-matched subset (`n = 6`, 3 airframes): **6/6** in 90% PI, median \|err\| **6.70%**, mean **-6.63%** | **HOLD** — `validationScope.ts` unchanged |

---

## Gate 3 — Blind Apogee (Strictly Separated Strata)

### 3A. As-Registered Novel Primary Real-Hardware Logs (`n = 6` logs: `5` launched flights + `1` zero-launch ground standby; `B32` disqualified, `B37` reclassified as `B6`)

- **Launched flights only (`n = 5`):** Median \|error\| = **33.49%**, Mean signed error = **+134.85%**, 90% PI coverage = **2/5**
- **All 6 attempted novel logs (including 0-launch pad standby `B35b`):** Median \|error\| = **71.23%**, Mean signed error = **+9146.60%**, 90% PI coverage = **2/6**

| ID | Launched? | BlindSafe? | Airframe | Class | Motor (Pre-Reg) | Mach | Pred (m) | Raw Peak (m) | 5-pt Med Peak (m) | Error (%) | In 90% PI? | Parser |
| --- | :---: | :---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | --- |
| `B33` | YES | true | loc-weasel-e178 | `single-stage-mpr` | `AeroTech G80T` | 0.54 | 822.0 | 958.9 | 958.9 | -14.28% | YES | `featherweight-blue-raven` |
| `B34` | YES | false* | nasa-25-26-subscale | `single-stage-hpr-dd` | `AeroTech HP-I500T` | 0.30 | 504.5 | 493.3 | 491.8 | +2.28% | YES | `altus-metrum-telemetrum` |
| `B35a` | YES | true | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` | 0.49 | 1148.0 | 1725.9 | 1725.2 | -33.49% | NO | `missileworks-rrc3` |
| `B35b` | NO (pad) | true | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` | 0.49 | 1148.0 | 2.1 | 1.9 | +54205.39% | NO | `missileworks-rrc3` |
| `B36` | YES | true | masa-arc-26-27-v1 | `lpr-mpr-f-class` | `AeroTech F44W` | 0.29 | 308.3 | 147.5 | 142.3 | +108.97% | NO | `perfectflite-pf2` |
| `B38` | YES | false* | lem-iv | `single-stage-hpr-dd` | `AeroTech M1500G` | 1.48 | 5626.7 | 791.7 | 789.8 | +610.75% | NO | `featherweight-blue-raven` |

\* See Mandatory Disclosures §4 below for `packageBlindSafe: false` basis (`B34`, `B38`) and the `B34` independence caveat.

### 3B. Post-Unseal Amended Real-Hardware Stratum (`B32a-hw`–`B32c-hw2`, `n = 4` real Blue Raven flights / 1 airframe / 3 frozen `bb9e878` predictions)

- **Amended `B32` hardware aggregate:** Median \|error\| = **6.70%**, Mean signed error = **-6.94%**, 90% PI coverage = **4/4**
- **Amendment disclosures:** Selected after unsealing disqualified `-orx.csv` OpenRocket exports. `B32c-hw1` (Seymour, TX) and `B32c-hw2` (Hearne, TX) originate from `ds-forum-thread-openrocket-sims-vs-real-flights` (different package and launch elevations than pre-registered `B32c` Apache Pass 140 m) and reuse the single frozen `B32c` prediction. Selection rule: all real Blue Raven LR logs in that package matching one of the 3 frozen motors (`I211W`, `I284W`, `H250G`); `H268`, `H180`, `lpv2` logs, and duplicate `C50322` ZIP were excluded. All 4 ZIP hashes were present in the local ingestion `manifest.json` prior to pre-registration (with empty parsed columns), though git history alone cannot prove local untracked ZIPs were unopened prior to scoring.

| HW ID | Frozen Pred ID | Airframe | Motor | Mach | Pred (m) | Raw Peak (m) | 5-pt Med Peak (m) | Error (%) | In 90% PI? | Parser |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | --- |
| `B32a-hw` | `B32a` | tpring-ptoy | `AeroTech I211W` | 0.95 | 1891.9 | 2077.4 | 2076.7 | -8.93% | YES | `featherweight-blue-raven` |
| `B32b-hw` | `B32b` | tpring-ptoy | `AeroTech I284W` | 1.20 | 2102.9 | 2194.0 | 2193.4 | -4.16% | YES | `featherweight-blue-raven` |
| `B32c-hw1` | `B32c` | tpring-ptoy | `AeroTech H250G` | 0.71 | 1189.3 | 1324.3 | 1323.9 | -10.19% | YES | `featherweight-blue-raven` |
| `B32c-hw2` | `B32c` | tpring-ptoy | `AeroTech H250G` | 0.71 | 1189.3 | 1245.1 | 1244.5 | -4.48% | YES | `featherweight-blue-raven` |

---

## Gate 0 — Retrospective Archived-Forecast Weather Diagnostic (`B33`, `B34`; `B37` Reclassified as `B6`)

- **Protocol classification:** **Retrospective archived-forecast weather diagnostic** (NOT a prospective T−3h / T−6h pilot: Open-Meteo Historical Forecast API was queried at the launch hour without an explicit forecast issuance cycle or enforced T−3h/T−6h lead, and flights are archival).
- **Novel landed tracks:** **2 / 2** (`B37` excluded as historical replay of `B6`).
- **Hits:** Circular R90 **2/2**, KDE 1.0× 90% **2/2**, KDE 1.5× 90% **2/2**.
- **Confidence bounds (KDE 1.0× 90%):** Exact two-sided 95% Clopper–Pearson CI = **15.8%–100.0%**; **one-sided 80% lower bound = 44.7%** (fails `>= 75%` pilot / `>= 80%` confirmation requirement).
- **Nominal accuracy:** Median miss = **198.8 m** · Median bearing error = **59.9°**.
- **Sharpness & MC support disclosures:** Median same-run KDE-to-circular-R90 area ratio = **1.278** (`B33`: 1.335, `B34`: 1.220). This is a same-run circular-area ratio (NOT the matched v2.1 baseline comparison required by `2.2-frontier-plan.md:99`) and **exceeds the `<= 0.50` sharpness bound** on every track. Contours were built only from `supportedNominalTerminal` runs (46/120 = 38.3% for `B33`, 27/120 = 22.5% for `B34`).
- **`B33` tracker isolation:** `06_2023-02-11_1_Weasel_G80T-12_GroundGPS.csv` contains `5` distinct trackers (`TkSpjutVul`: 2992, `TkSpjutWea`: 2467, `THSustainer`: 92, `E178_TK_02`: 24, `Langholz T1`: 58). Isolated strictly to `TkSpjutWea` within `09:20:00–09:30:00 PST` (`308` rows) matching onboard `17:22:43–17:25:40 UTC`.
- **Disposition:** `Monte Carlo` and `RecoveryMapPanel` remain **`Engineering model`**.

| ID | Airframe | Site | Tracker / Source | MC Supported | Actual ENU (m) | Nominal ENU (m) | Miss (m) | Brg Err (°) | Circ R90 | KDE 1.0× 90% (ratio) | KDE 1.5× 90% |
| --- | --- | --- | --- | :---: | --- | --- | ---: | ---: | :---: | :---: | :---: |
| `B33` | loc-weasel-e178 | Lucerne Valley, CA | companion (`TkSpjutWea`) | 46/120 (38.3%) | (-159.4, -96.7) | (-68.5, 78.6) | 197.5 | 80.2 | HIT | HIT (1.789 km², 1.335×) | HIT |
| `B34` | nasa-25-26-subscale | Wright Stuff Rocketeers, Dayton OH | primary | 27/120 (22.5%) | (221.0, -217.3) | (208.5, -17.5) | 200.1 | 39.7 | HIT | HIT (0.383 km², 1.220×) | HIT |

---

## Gate 1 — Out-of-Sample Recovery Descent Rates (Hardware-Event Aligned, Novel Cohort Only)

Main parachute deployment altitude is extracted directly from recorded hardware events (`BlueRaven:Main_fired` or `TeleMega:state_name=main`) whenever present, eliminating mid-descent heuristic mis-detections (and refusing to fall back to an assumed design altitude when undetected).

- **As-registered novel dual-deploy (`n = 2`, `B34` collegiate + `B38` mismatched-motor):** Main bias **+0.79 m/s**, MAE **0.79 m/s**, RMSE **1.11 m/s** · Drogue bias **+8.71 m/s**, MAE **11.58 m/s**, RMSE **14.50 m/s**.
- **As-registered novel single-deploy (`n = 1`, `B36`):** Bias **-14.27 m/s**, MAE **14.27 m/s** (consistent with ballistic/reefed canopy descent).
- **Post-unseal amended `B32` dual-deploy (`n = 4`, 1 airframe):** Main bias **+0.03 m/s**, MAE **0.41 m/s**, RMSE **0.49 m/s** · Drogue bias **-1.58 m/s**, MAE **1.58 m/s**, RMSE **1.84 m/s**.
- **Combined novel dual-deploy (`n = 6`, 3 airframes):** Main bias **+0.28 m/s**, MAE **0.54 m/s**, RMSE **0.76 m/s** · Drogue bias **+1.85 m/s**, MAE **4.91 m/s**, RMSE **8.50 m/s**.
- **Exploratory motor-matched dual-deploy (`n = 5`, `B32a-hw`–`B32c-hw2` + `B34`):** Main bias **+0.03 m/s**, MAE **0.33 m/s** · Drogue bias **-1.84 m/s**, MAE **1.84 m/s**.

| ID | Stratum | Class | Main Event Alt (m) | Detection Source | Pred Drogue | Meas Drogue | Err (m/s) | Pred Main | Meas Main | Err (m/s) | Ground? |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `B34` | `prereg-novel-hardware` | dual-deploy | 210.4 | `hardware-event (TeleMega:state_name=main)` | 16.8 | 19.7 | -2.87 | 7.6 | 7.6 | +0.02 | YES |
| `B36` | `prereg-novel-hardware` | single-deploy | — | `single-deploy` | — | — | — | 5.1 | 19.4 | -14.27 | YES |
| `B38` | `prereg-novel-hardware` | dual-deploy | 70.7 | `hardware-event (BlueRaven:Main_fired)` | 36.7 | 16.4 | +20.30 | 7.1 | 5.5 | +1.57 | YES |
| `B32a-hw` | `post-unseal-amended-hw` | dual-deploy | 112.1 | `hardware-event (BlueRaven:Main_fired)` | 13.9 | 15.1 | -1.27 | 6.3 | 6.0 | +0.33 | YES |
| `B32b-hw` | `post-unseal-amended-hw` | dual-deploy | 111.7 | `hardware-event (BlueRaven:Main_fired)` | 14.2 | 17.3 | -3.14 | 6.4 | 6.4 | +0.03 | YES |
| `B32c-hw1` | `post-unseal-amended-hw` | dual-deploy | 69.3 | `hardware-event (BlueRaven:Main_fired)` | 14.6 | 15.9 | -1.33 | 5.4 | 6.2 | -0.77 | YES |
| `B32c-hw2` | `post-unseal-amended-hw` | dual-deploy | 67.6 | `hardware-event (BlueRaven:Main_fired)` | 14.6 | 15.2 | -0.57 | 5.4 | 4.9 | +0.52 | YES |

---

## Gate 2 — Out-of-Sample 1-Flight Drag Calibration (`cal-e1`, Real Hardware Only)

- **Valid fresh multi-flight airframes:** **1** (`tpring-ptoy` post-unseal amended hardware; `B35` is NOT a valid multi-flight airframe because `B35b` remained in `GROUND` and never launched).
- **Eligibility:** **0/1** fresh primary eligible (combined with Wave 4 `dofpro-mirror` = **2/7** valid attempted multi-flight airframes, far below the `>= 6` eligible & `<= 25%` abstention exit gate).
- **Abstention-screen failure on exploratory subsonic fit:** `B32c-hw1` (`H250G`, subsonic) passed **every** abstention screen (**ELIGIBLE**, `scale = 0.793`), yet **worsened held-out mixed-motor MAE by +11.10 pp** (`5.85%` -> `16.95%` across one same-motor `H250G` and two higher-impulse motors), violating the `<= 2.0 pp` no-regression gate (`2.2-frontier-plan.md:142`). Physics sensitivity check: on this drag-dominated 48.5 mm airframe (`coastMassKg = 0.805`), `1 / 0.793 = 1.261` closely matches the simulated apogee ratio `1.259`; one plausible contributor to the low inferred `Cd` is fitting a higher-elevation Seymour TX (~418 m ASL) flight under standard-day 140 m assumptions, though other unmodeled effects were not isolated in a controlled comparison.
- **Disposition:** `cal-e1` remains **`Engineering model`**.

| Run | Mode | Fit Flight | Status | Scale | Fit Pts | Raw Held-Out MAE | Cal Held-Out MAE | Δ MAE (pp) | Abstention / Diagnostic Reason |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| tpring-ptoy (amended-hw chronological fit on B32a-hw I211W) | `post-unseal-amended-hw` | `B32a-hw` | ABSTAINED | 0.636 | 791 | 6.28% | 31.91% | +25.64 | transonic-regime: Peak coast Mach 0.86 >= 0.80; nonlinear transonic wave drag cannot be represented by a single scalar multiplier. |
| notre-dame-subscale-acs (single-flight upstream screen audit on B35a; B35b never launched) | `invalid-pair-audit` | `B35a` | ABSTAINED | — | — | —% | —% | — | drag fit: the scale -17.51 is outside 0.25-4. Check the mass, diameter, motor, launch elevation and log units before trusting a drag scale. |
| tpring-ptoy (exploratory subsonic fit on B32c-hw1 H250G) | `exploratory-subsonic-fit` | `B32c-hw1` | ELIGIBLE | 0.793 | 662 | 5.85% | 16.95% | +11.10 | Passed all abstention screens (yet regressed held-out MAE > 2.0 pp) |

---

## Reclassified Historical Overlap (`B37` = `B6` OSU Nomad — Excluded from Novel Aggregates)

SHA-256 scanning across `281` prior manifests in `docs/internal/` matched `B37` byte-for-byte against `docs/internal/collegiate-1.0/B2-B6-SEALED-MANIFEST.json` (`B6-OSU-Nomad-Test`) on design (`e03cc595b77b`), motor (`12ff3e19fe78`), and TeleGPS log (`6fe0e3d3339d`). `B37` is preserved here for audit traceability only:

| ID | Prior Match | Apogee Pred (m) | Apogee Meas (m) | Err (%) | GPS Actual ENU (m) | GPS Pad Dist (m) | GPS Miss (m) | GPS Brg Err (°) | KDE 1.0× | Pred/Meas Main (m/s) | Main Err (m/s) |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | :---: | --- | ---: |
| `B37` | `B6` OSU Nomad | 8836.6 | 1522.0 | +480.59% | (124.7, -232.9) | 264.2 | 4294.1 | 46.0 | MISS | 6.8 / 5.9 | +0.92 |

---

## Mandatory Disclosures & Programmatic Post-Unseal Forensics

### 1. Frozen-Prediction `250 m` Dual-Deploy Fallback Disclosure (`bb9e878`)

`orkParser` does not retain OpenRocket `<deployevent>` / `<deployaltitude>` fields on imported parachutes, so `build-prereg-v2.2.mjs` recorded deployment events as `apogee` and `predict-b32-b38.mjs` hit its `?? 250` m fallback on every dual-deploy vehicle. Frozen commit `bb9e878` is preserved untouched; actual `.ork` XML main-deploy altitudes are:

| ID | Airframe | Overlap? | `.ork` XML Main Chute | `.ork` XML Main Deploy Alt (m) | Frozen `bb9e878` Sim Alt (m) |
| --- | --- | :---: | --- | ---: | ---: |
| `B32a` | tpring-ptoy | NO | Main Chute - 30 inch AeroTech Thin Mill ( CD = 0.800 ) | 91.44 | 250.0 |
| `B32b` | tpring-ptoy | NO | Main Chute - 30 inch AeroTech Thin Mill ( CD = 0.800 ) | 91.44 | 250.0 |
| `B32c` | tpring-ptoy | NO | Main Chute - 30 inch AeroTech Thin Mill ( CD = 1.000 ) | 91.44 | 250.0 |
| `B34` | nasa-25-26-subscale | NO | Main Parachute | 228.60 | 250.0 |
| `B37` | osu-bsli-irec-2026 | YES (`B6`) | Main Parachute | 457.20 | 250.0 |
| `B38` | lem-iv | NO | Light HP Parachute [Cd 2.2 (2.2 oz) 6.66 in^3] | 91.44 | 250.0 |

### 2. Disqualified OpenRocket Simulation Exports (Simulator Cross-Check Only)

| Pre-Reg ID | File | Astraea Pred (m) | OpenRocket Export (m) | Astraea vs OR (%) |
| --- | --- | ---: | ---: | ---: |
| `B32a` | `03_tp-i211w-C40526-orx.csv` | 1891.9 | 2063.3 | -8.31% |
| `B32b` | `06_tp-i284w-hutto-C41005-orx.csv` | 2102.9 | 2451.5 | -14.22% |
| `B32c` | `01_tp-h250g-apache-pass-or-export.csv` | 1189.3 | 1213.1 | -1.96% |

### 3. Programmatic Forensics on Novel Log Anomalies & Configuration Mismatches

- **`B35a` (`03_ACS_20250412180910.csv`):** Parsed via fallback `missileworks-rrc3` header heuristic. Recorded `Predicted_Apogee = 5100`, `maxServoAngle = 40`, `maxAltitudeColumn = 5662.6`, `BMP390` `117.6–1846.5 m`, stages `{"GROUND":13407,"BURN":44,"COAST":46,"OVERSHOOT":62,"DESCENT":953}`. Consistent with a higher-altitude active-ACS flight (likely full-scale NASA USLI) rather than the repository's `01_Rocket_Subscale.ork` + `I600R`.
- **`B35b` (`04_ACS_20250412200947.csv`):** All `17803` rows remained in `Stage = GROUND` (`BMP390` `128.9–133.6 m`, `maxServoAngle = 0`). **Zero-launch pad standby log**; excluded from launched-flight aggregates while preserved in the full attempted-log table.
- **`B36` (`first-flight.pf2`):** PerfectFlite Pnut `SN 7323` recorded header apogee `465 ft` (`141.7 m`) and OLS descent rate `19.36 m/s` vs predicted `5.09 m/s` — consistent with a reefed or undeployed parachute (and possibly lower impulse or higher ballast than the default `F44W` `.ork`).
- **`B38` (`03_BlRv_SN0827_LR_07-12-2025_11_03_31.csv`):** Blue Raven recorded burnout at `1.26 s`, peak upward velocity `511 ft/s` (`155.8 m/s`), and apogee `2597.3 ft` (`791.7 m`). This burn duration and velocity profile are consistent with a substantially smaller motor than the `AeroTech M1500G` saved in `01_LEM-IV.ork` (which also parses as 2 stages due to an unpowered stub and contains a `Dummy chuite to simulate tumbling`). Main chute descent after `Main_fired` at `70.7 m` was `5.52 m/s` vs predicted `7.08 m/s` (`+1.57 m/s`).

### 4. Custody, Pre-Registration Revision & Independence Disclosures

- src/engine/astraea_engine.wasm is gitignored and verified against local SHA-256.
- External corpus paths under /home/ak/rocketry-data/flight-library/ are local and not tracked in git.
- Pre-reg (82b1e57), frozen predictions (bb9e878), and scoring were pushed together after scoring; digests prove internal consistency and local commit sequence rather than external third-party timestamping.
- B33 and B37 pad coordinates and UTC launch hours were taken from first-row metadata recorded in the package manifest (launch metadata, not flight outcomes).
- B34 and B38 carried packageBlindSafe=false from catalog scouting because repository/forum prose mentioned flight summaries while raw telemetry files remained chmod 0400 uninspected. B34 design file (03_NASA_25-26_ACTUAL_Subscale_Rocket.ork) sits alongside a Subscale Flight Analysis folder in the same repo as B9-Reserve and may reflect post-flight mass/drag tuning.
- **Pre-registration revision:** Initial draft efeedb8 (digest 9fefe592..., B32–B39 incl. B9-Reserve and LEM-IV tagged two-stage) was revised prior to running predictions in 82b1e57 (digest ae2f93d9..., B32–B38, removing B9-Reserve and reclassifying LEM-IV as single-stage).
- **Exploratory motor-matched novel subset (`n = 6` flights across `3` airframes — non-gating, includes post-unseal amended `B32` and `B34` whose independence is caveated above):** Median \|error\| = **6.70%**, Mean signed error = **-6.63%**, 90% PI coverage = **6/6**.

### 5. Post-Unseal Amended Companion ZIP Custody (`B32a-hw`–`B32c-hw2`)

| HW ID | Frozen Pred ID | Flight Date | Site / Package Note | Sealed ZIP | ZIP SHA-256 (prefix) | Member CSV | Member SHA-256 (prefix) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `B32a-hw` | `B32a` | 2024-05-26 | Same package (openrocket-sims-vs-real-flights), C40526 | `04_kjh-tp-C40526-i211.zip` | `afaa1896c5af` | `low_rate_05-26-2024_18_21_52.csv` | `632d9640d30c` |
| `B32b-hw` | `B32b` | 2024-10-05 | Same package (openrocket-sims-vs-real-flights), Hutto TX C41005 | `05_kjh-tp-C41005-i284.zip` | `51a1215ac1e3` | `low_rate_10-05-2024_15_37_40.csv` | `4acaa35bbf17` |
| `B32c-hw1` | `B32c` | 2025-03-22 | Cross-package (openrocket-sims-vs-real-flights vs H250G prereg); Seymour TX (~418 m ASL) vs prereg Apache Pass (140 m) | `08_kjh-tp-C50322-h250.zip` | `9282942937ef` | `BlRv_SN0827-LR_03-22-2025_10_45_13.csv` | `b0c33cf2ce7b` |
| `B32c-hw2` | `B32c` | 2025-08-09 | Cross-package (openrocket-sims-vs-real-flights vs H250G prereg); Hearne TX (~84 m ASL) vs prereg Apache Pass (140 m); reuses B32c frozen pred | `09_kjh-tp-C50809-h250.zip` | `02da70f8c70a` | `BlRv_SN0827-LR_08-09-2025_11_17_37.csv` | `0608648c087e` |
