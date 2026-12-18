# Astraea 2.2 Phase 2 — Strictly Blind Validation Report (`B32–B38`)

- **Scored At (UTC):** `2026-12-18T19:10:33.047Z`
- **Pre-Registration Digest:** `ae2f93d944d3fd23ab65bec59c6086633d4c60ecca49307cb279bfb446587934` (commit `82b1e57`, unmodified)
- **Frozen Predictions Digest:** `eed3dbbfbde5aae610ea34e7f88de3a879e9818d20f080d6eeef2f256a3c5395` (commit `bb9e878`, unmodified)
- **Pinned WASM Binary:** `a7f44c6e31204980c00f292afdf06e874cf5052cd7c9c62ae2b38753e3902390`
- **Custody:** **VERIFIED** — every `.ork`, `.eng`/`.rse`, archived Open-Meteo forecast JSON, `chmod 0400` sealed telemetry file, and real Blue Raven companion ZIP matched its SHA-256 prior to extraction.
- **Provenance / Scope Impact:** **ZERO promotions.** `Monte Carlo` / `RecoveryMapPanel`, `cal-e1` Drag Calibration, and `validationScope.ts` all remain at their v2.2.0 release-gate tiers.

> **Critical Hardware-Purity Audit Catch (Zero-Peek Pre-Registration Amendment):** Upon unsealing `B32a/b/c`, the scorer detected that the three uncompressed CSVs selected blind by filename (`03_tp-i211w-C40526-orx.csv`, `06_tp-i284w-hutto-C41005-orx.csv`, `01_tp-h250g-apache-pass-or-export.csv`) were **OpenRocket simulation exports** (`# N data points written for 58 variables`), NOT real flight hardware logs. They were **automatically disqualified** from all hardware tables below. Because the `bb9e878` predictions for `B32a` (`I211W`), `B32b` (`I284W`), and `B32c` (`H250G`) were already immutably committed before any archive was opened, those **exact same frozen predictions** were scored against the **4 never-before-opened real Blue Raven hardware ZIPs** in the same sealed package (`B32a-hw`, `B32b-hw`, `B32c-hw1`, `B32c-hw2`).

---

## Executive Gate Summary

| Gate | Primary Pre-Registered Real-Hardware Result | Exploratory Motor-Matched Diagnostic (Non-Gating) | Disposition |
| --- | --- | --- | --- |
| **Gate 0** (Forecast-Wind GPS) | **2/3 HIT** Circular R90, KDE 1.0× 90%, KDE 1.5× 90% (95% CP CI 9.4–99.2%); median miss **363.1 m**, bearing **46.0°** | **2/2 HIT** (`B33`, `B34`); miss 200.1–363.1 m, bearing 39.7–53.1° (`B37` flew 5,000 ft subscale vs full-scale O3267 `.ork`) | **HOLD** — `Engineering model` (`n = 3 < 10/20`) |
| **Gate 1** (Recovery Descent) | DD Main (`n = 7`): bias **-0.11**, MAE **0.91 m/s** · DD Drogue (`n = 7`): bias **+2.66**, MAE **5.31 m/s** · SD Main (`n = 1`): **-14.27 m/s** (ballistic chute failure on `B36`) | Motor-matched DD (`n = 5`): Main bias **-0.61**, MAE **0.81 m/s** · Drogue bias **-1.86**, MAE **1.86 m/s** | **HOLD** — Main accurate; drogue still high MAE; no tier change |
| **Gate 2** (`cal-e1` Calibration) | **0/2 fresh primary eligible** (2/2 abstained — transonic `B32a-hw` M=0.87 and upstream `B35a` mismatch); combined with Wave 4 `dofpro-mirror` = **2/8 eligible** | Exploratory subsonic fit on `B32c-hw1` (`H250G`, M=0.71) documented below | **HOLD** — `Engineering model` (exit gate requires `>= 6` eligible & `<= 25%` abstention) |
| **Gate 3** (Blind Apogee) | **6/11** inside 90% PI across all 11 real hardware logs; median \|error\| **14.28%** (includes 5 zero-peek flight/motor mismatches & ground standby) | **6/6** inside 90% PI across 6 motor-matched real flights (3 unseen airframes); median \|error\| **6.71%**, mean bias **-6.63%** | **HOLD** — `validationScope.ts` unchanged |

---

## Gate 3 — Real-Hardware Blind Apogee (`11` Real Hardware Flights Across 7 Airframes)

All rows below use **real hardware flight telemetry only** scored against the **immutable `bb9e878` frozen predictions** (zero post-hoc removals from the primary table):

| ID | Source | Airframe | Class | Motor (Pre-Reg) | Mach | Pred (m) | Meas (m) | Error (%) | In 90% PI? | Weather |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | :---: | --- |
| `B32a-hw` | hw-zip* | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech I211W` | 0.95 | 1891.9 | 2077.4 | -8.93% | YES | standard-day |
| `B32b-hw` | hw-zip* | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech I284W` | 1.20 | 2102.9 | 2194.0 | -4.16% | YES | standard-day |
| `B32c-hw1` | hw-zip* | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech H250G` | 0.71 | 1189.3 | 1324.3 | -10.19% | YES | standard-day |
| `B32c-hw2` | hw-zip* | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech H250G` | 0.71 | 1189.3 | 1245.1 | -4.48% | YES | standard-day |
| `B33` | prereg-hw | loc-weasel-e178 | `single-stage-mpr` | `AeroTech G80T` | 0.54 | 822.0 | 958.9 | -14.28% | YES | archived-forecast |
| `B34` | prereg-hw | nasa-25-26-subscale | `single-stage-hpr-dd` | `AeroTech HP-I500T` | 0.30 | 504.5 | 493.3 | +2.28% | YES | archived-forecast |
| `B35a` | prereg-hw | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` | 0.49 | 1148.0 | 1726.0 | -33.49% | NO | standard-day |
| `B35b` | prereg-hw | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` | 0.49 | 1148.0 | 2.1 | +54205.39% | NO | standard-day |
| `B36` | prereg-hw | masa-arc-26-27-v1 | `lpr-mpr-f-class` | `AeroTech F44W` | 0.29 | 308.3 | 147.5 | +108.97% | NO | standard-day |
| `B37` | prereg-hw | osu-bsli-irec-2026 | `single-stage-hpr-dd-high-mach` | `JP O3267` | 1.64 | 8836.6 | 1522.0 | +480.59% | NO | archived-forecast |
| `B38` | prereg-hw | lem-iv | `single-stage-hpr-dd` | `AeroTech M1500G` | 1.48 | 5626.7 | 791.7 | +610.75% | NO | standard-day |

\* `hw-zip` = exact frozen `bb9e878` prediction scored against real Blue Raven hardware CSV extracted from SHA-256-verified sealed companion ZIP after disqualifying OpenRocket `-orx.csv` export.

---

## Gate 0 — Forecast-Wind GPS Landing Dispersion (`B33`, `B34`, `B37`)

- **Scored landed tracks:** **3 / 3** (excluded unconfirmed touchdown: 0)
- **Median nominal miss:** **363.1 m** · **Median bearing error:** **46.0°**
- **Hits:** Circular R90 **2/3**, KDE 1.0× 90% **2/3** (95% CP CI 9.4–99.2%), KDE 1.5× 90% **2/3**
- **Note on MC support counts:** `supportedNominalTerminal / requested` was `46/120` (`B33`), `27/120` (`B34`), and `57/120` (`B37`); remaining runs landed as `unsupportedNominalTouchdown` (0 non-nominal impacts, 0 computational failures) and were excluded from the strict KDE denominator identically to Wave 2.
- **Disposition:** `Monte Carlo` and `RecoveryMapPanel` remain **`Engineering model`** (`n < 10` pilot / `n < 20` confirmation).

| ID | Airframe | Site | Status | MC Supported | Actual ENU (m) | Nominal ENU (m) | Miss (m) | Brg Err (°) | Circ R90 | KDE 1.0× 90% | KDE 1.5× 90% |
| --- | --- | --- | --- | :---: | --- | --- | ---: | ---: | :---: | :---: | :---: |
| `B33` | loc-weasel-e178 | Lucerne Valley, CA | scored (companion) | 46/120 | (86.3, 407) | (-68.5, 78.6) | 363.1 | 53.1 | HIT | HIT (1.789 km²) | HIT |
| `B34` | nasa-25-26-subscale | Wright Stuff Rocketeers, Dayton OH | scored | 27/120 | (221, -217.3) | (208.5, -17.5) | 200.1 | 39.7 | HIT | HIT (0.383 km²) | HIT |
| `B37` | osu-bsli-irec-2026 | Tripoli Mid-Ohio, South Charleston OH | scored | 57/120 | (124.7, -232.9) | (4304.1, -1219) | 4294.1 | 46 | MISS | MISS (30.821 km²) | MISS |

---

## Gate 1 — Out-of-Sample Recovery Descent Rates (Real Hardware Only)

- **Dual-Deploy Drogue (`n = 7`):** Bias = **+2.66 m/s**, MAE = **5.31 m/s**, RMSE = **8.38 m/s**
- **Dual-Deploy Main (`n = 7`):** Bias = **-0.11 m/s**, MAE = **0.91 m/s**, RMSE = **1.22 m/s**
- **Single-Deploy Main (`n = 1`):** Bias = **-14.27 m/s**, MAE = **14.27 m/s**, RMSE = **14.27 m/s**

| ID | Airframe | Stratum | Pred Drogue | Meas Drogue | Err (m/s) | Pred Main | Meas Main | Err (m/s) | Ground? |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `B32a-hw` | tpring-ptoy | dual-deploy | 13.9 | 15.3 | -1.42 | 6.3 | 8.9 | -2.59 | YES |
| `B32b-hw` | tpring-ptoy | dual-deploy | 14.2 | 17.3 | -3.16 | 6.4 | 6.5 | -0.10 | YES |
| `B32c-hw1` | tpring-ptoy | dual-deploy | 14.6 | 15.9 | -1.33 | 5.4 | 6.3 | -0.87 | YES |
| `B32c-hw2` | tpring-ptoy | dual-deploy | 14.6 | 15.2 | -0.57 | 5.4 | 5.1 | +0.32 | YES |
| `B34` | nasa-25-26-subscale | dual-deploy | 16.8 | 19.6 | -2.81 | 7.6 | 7.4 | +0.18 | YES |
| `B36` | masa-arc-26-27-v1 | single-deploy | — | — | — | 5.1 | 19.4 | -14.27 | YES |
| `B37` | osu-bsli-irec-2026 | dual-deploy | 27.2 | 19.6 | +7.59 | 6.8 | 5.9 | +0.92 | YES |
| `B38` | lem-iv | dual-deploy | 36.8 | 16.5 | +20.29 | 7.1 | 5.7 | +1.38 | YES |

---

## Gate 2 — Out-of-Sample 1-Flight Drag Calibration (`cal-e1`, Real Hardware Only)

| Run | Mode | Fit Flight | Status | Scale | Fit Pts | Raw Held-Out MAE | Cal Held-Out MAE | Δ MAE (pp) | Abstention / Diagnostic Reason |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| tpring-ptoy (primary chronological fit on B32a-hw I211W) | `primary` | `B32a-hw` | ABSTAINED | 0.636 | 791 | 6.28% | 31.91% | +25.64 | transonic-regime: Peak coast Mach 0.86 >= 0.80; nonlinear transonic wave drag cannot be represented by a single scalar multiplier. |
| notre-dame-subscale-acs (primary fit on B35a) | `primary` | `B35a` | ABSTAINED | — | — | —% | —% | — | drag fit: the scale -17.51 is outside 0.25-4. Check the mass, diameter, motor, launch elevation and log units before trusting a drag scale. |
| tpring-ptoy (exploratory subsonic fit on B32c-hw1 H250G) | `exploratory-subsonic-fit` | `B32c-hw1` | ELIGIBLE | 0.793 | 662 | 5.86% | 16.95% | +11.09 | Eligible — passed all abstention screens |

---

## Post-Unseal Forensic Audit (Exploratory — Non-Gating)

### 1. Disqualified OpenRocket Simulation Exports (Simulator Cross-Check Only)

Zero-peek filename selection picked three uncompressed `-orx.csv` / `-or-export.csv` files for `B32a/b/c`. Upon unsealing, their headers read `# N data points written for 58 variables` with `Computation time (s)` and `Coriolis acceleration (G)`. They were automatically excluded from all hardware metrics above:

| Pre-Reg ID | File | Astraea Pred (m) | OpenRocket Export (m) | Astraea vs OR (%) |
| --- | --- | ---: | ---: | ---: |
| `B32a` | `03_tp-i211w-C40526-orx.csv` | 1891.9 | 2063.3 | -8.31% |
| `B32b` | `06_tp-i284w-hutto-C41005-orx.csv` | 2102.9 | 2451.5 | -14.22% |
| `B32c` | `01_tp-h250g-apache-pass-or-export.csv` | 1189.3 | 1213.1 | -1.96% |

### 2. Zero-Peek Flight-Log Anomalies & Configuration Mismatches (`B35a`, `B35b`, `B36`, `B37`, `B38`)

Because `B32–B38` was strictly zero-peek prior to committing `bb9e878`, five real hardware logs turned out upon unsealing to be either scrubbed ground logs, recovery anomalies, or flights flown with a different motor/vehicle than the repository's sole `.ork` file. They remain **included in full** in the primary tables above for complete transparency:

- **`B35a` (`03_ACS_20250412180910.csv`):** Logged `Predicted_Apogee = 5100` ft, `Altitude = 5662.6` ft (`1726 m`), `Stage = OVERSHOOT`, and active airbrakes (`Servo_Angle = 40`). This was Notre Dame's **full-scale NASA USLI flight** (L-class motor + active ACS), whereas the repository only published `01_Rocket_Subscale.ork` (modeled blind with `I600R`).
- **`B35b` (`04_ACS_20250412200947.csv`):** All `17,803` rows remained in `Stage = GROUND` (`Altitude_BMP390` `128.9–133.6 m`, `Servo_Angle = 0`). **Never launched** (scrubbed pad-standby log).
- **`B36` (`first-flight.pf2`):** PerfectFlite Pnut (`SN 7323`, `Apogee: 465' AGL` / `147.5 m` raw peak). Descended from `467 ft` to `2 ft` in `9.0 s` (`-56` to `-79 ft/s`, OLS **`-19.4 m/s`**) — a **ballistic / reefed parachute recovery failure** (and likely lower-impulse/ballasted ARC test setup than the nominal `F44W` `.ork`).
- **`B37` (`01_TeleGPS_GPS_data.csv`):** Launched at Tripoli Mid-Ohio (`39.853, -83.655`, South Charleston OH) to `1525 m` AGL (**`5,003 ft`**) and landed `264 m` from the pad. This was OSU BSLI's **5,000 ft subscale / avionics shakedown flight** on a smaller motor, whereas the repository `.ork` was their full-scale 30,000 ft `JP O3267` IREC airframe. Notably, even on the smaller motor, the main chute descent rate (`6.2` vs `6.8 m/s`, `+0.65 m/s`) and downwind bearing (`46.0°`) aligned closely.
- **`B38` (`03_BlRv_SN0827_LR_07-12-2025_11_03_31.csv`):** Blue Raven `SN0827` recorded `burnout = 1.26 s`, peak vertical speed `511 ft/s` (`155.8 m/s`, Mach `0.45`), and apogee `2,597 ft` (`791.7 m`). An `AeroTech M1500G` burns for `3.5 s` to Mach `1.5`, so this forum log was flown on a much smaller `~1.3 s` motor than the `M1500G` saved in `01_LEM-IV.ork`'s default simulation tab. Again, main chute descent (`5.7` vs `7.1 m/s`, `+1.38 m/s`) remained close.

### 3. Exploratory Confirmed Motor-Matched Real Hardware Subset (`B32a-hw`, `B32b-hw`, `B32c-hw1`, `B32c-hw2`, `B33`, `B34` — Non-Gating)

- **Apogee (`n = 6` real flights / `3` unseen airframes):** Median \|error\| = **6.71%**, mean signed bias = **-6.63%**, 90% PI coverage = **6/6**.
- **Forecast-Wind GPS (`n = 2`, `B33` & `B34`):** **2/2 HIT** across Circular R90, KDE 1.0× 90%, and KDE 1.5× 90%; nominal miss **281.6 m**, bearing error **46.4°**.
- **Dual-Deploy Recovery (`n = 5`):** Main bias **-0.61 m/s** (MAE **0.81 m/s**); Drogue bias **-1.86 m/s** (MAE **1.86 m/s**).

### 4. Real-Hardware Companion ZIP Custody (`B32a-hw`–`B32c-hw2`)

| HW ID | Frozen Pred ID | Flight Date | Sealed ZIP | ZIP SHA-256 (prefix) | Member CSV | Member SHA-256 (prefix) |
| --- | --- | --- | --- | --- | --- | --- |
| `B32a-hw` | `B32a` | 2024-05-26 | `04_kjh-tp-C40526-i211.zip` | `afaa1896c5af` | `low_rate_05-26-2024_18_21_52.csv` | `632d9640d30c` |
| `B32b-hw` | `B32b` | 2024-10-05 | `05_kjh-tp-C41005-i284.zip` | `51a1215ac1e3` | `low_rate_10-05-2024_15_37_40.csv` | `4acaa35bbf17` |
| `B32c-hw1` | `B32c` | 2025-03-22 | `08_kjh-tp-C50322-h250.zip` | `9282942937ef` | `BlRv_SN0827-LR_03-22-2025_10_45_13.csv` | `b0c33cf2ce7b` |
| `B32c-hw2` | `B32c` | 2025-08-09 | `09_kjh-tp-C50809-h250.zip` | `02da70f8c70a` | `BlRv_SN0827-LR_08-09-2025_11_17_37.csv` | `0608648c087e` |
