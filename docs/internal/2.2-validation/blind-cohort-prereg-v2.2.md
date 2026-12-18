# Astraea 2.2 Phase 2 — Pre-Registered Blind Validation Cohort (`B32–B38`)

> **Post-Scoring Audit Errata (2026-12-18 — Original `82b1e57` JSON & `bb9e878` Predictions Preserved Byte-Identical):**
> 1. **`B37` Historical Overlap (`B6` OSU Nomad):** Independent SHA-256 verification against `docs/internal/collegiate-1.0/B2-B6-SEALED-MANIFEST.json` revealed that `B37` shares byte-identical design (`e03cc595b77b`), motor (`12ff3e19fe78`), and TeleGPS log (`6fe0e3d3339d`) hashes with `B6-OSU-Nomad-Test`. The "Zero Overlap" statement below was therefore erroneous; `B37` is reclassified as a historical replay and excluded from all novel aggregates in `B32-B38-SCORED.json` / `B32-B38-BLIND-REPORT.md`.
> 2. **Pre-Reg Draft Revision:** This manifest (`82b1e57`, digest `ae2f93d944d3...`) replaced initial draft `efeedb8` (`9fefe592...`) before predictions ran (removing `B9-Reserve` and reclassifying `LEM-IV` from two-stage to single-stage `B38`).
> 3. **Gate 1 Airframe Count Typo:** The Gate 1 row in §1 below originally stated `6` independent airframes; the actual count across the listed Gate 1 flights (`B32`, `B34`, `B36`, `B37`, `B38`) was **`5`** (`4` excluding `B37` replay).
> 4. **`B32a/b/c` Simulation Exports & `250 m` Main-Deploy Fallback:** Upon unsealing, the three `B32` `-orx.csv`/`-or-export.csv` files were OpenRocket simulation exports (disqualified in scoring), and `orkParser` did not retain `.ork` parachute deployment altitudes, causing all dual-deploy rows in `bb9e878` to simulate with a `250 m` fallback.
> 5. **`B34`/`B38` `packageBlindSafe: false` & Retrospective Weather:** `B34` and `B38` carried `packageBlindSafe: false` from catalog scouting (prose mentioned flight summaries while raw CSVs remained `chmod 0400` uninspected), and Open-Meteo Historical Forecast launch-hour queries are retrospective diagnostics rather than prospective T−3h/T−6h forecasts.

- **Pre-Registered At (UTC):** `2026-12-18T18:56:39.031Z`
- **Manifest SHA-256 Digest:** `ae2f93d944d3fd23ab65bec59c6086633d4c60ecca49307cb279bfb446587934`
- **Pinned WASM Binary (`src/engine/astraea_engine.wasm`):** `a7f44c6e31204980c00f292afdf06e874cf5052cd7c9c62ae2b38753e3902390`
- **Custody Status:** **SEALED / ZERO-PEEK (with Errata above)** — all design `.ork`, motor `.eng`/`.rse`, archived Open-Meteo historical-forecast wind profiles, and sealed telemetry SHA-256 digests were locked *before* prediction run `bb9e878`.
- **Overlap Status (Corrected — see Erratum 1):** Intended to exclude all `B1–B30`, `dofpro-mirror`, and Wave 2 GPS tracks; post-scoring SHA-256 audit identified `B37 = B6` OSU Nomad, which is reclassified out of all novel metrics.

## 1. Cohort Summary by Scientific Gate

| Gate | Primary Eligible Count | Independent Airframes | Notes |
| --- | ---: | ---: | --- |
| **Gate 0 — GPS Landing Dispersion (Forecast Winds)** | 3 | 3 | Archived Open-Meteo operational forecast profiles cached & hashed across 3 independent sites/airframes (`B33`, `B34`, `B37`); `Benchmarked` requires `n >= 20` |
| **Gate 1 — Recovery Descent (Dual-Deploy + Single)** | 6 DD + 1 Single | 6 | Independent out-of-sample check of drogue MAE and collegiate main bias |
| **Gate 2 — 1-Flight Drag Calibration (`cal-e1`)** | 5 flights | 2 fresh (+6 dofpro = 8 total) | `T'Pring's P'Toy` (3), `Notre Dame Subscale` (2, ACS flagged) |
| **Gate 3 — Expanded Blind Apogee & Multi-Class** | 10 | 7 | Spans Subsonic, Transonic, High-Mach O-class (`B37`), LPR F-class (`B36`), and HPR M-class (`B38`) |

## 2. Pre-Registered Primary Blind Flights (`B32–B38`)

| ID | Airframe | Class | Motor (Provenance) | Gates | Weather Input | Sealed Log SHA-256 (12) |
| --- | --- | --- | --- | --- | --- | --- |
| `B32a` | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech I211W` (`explicit-in-log-filename`) | gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Undocumented (standard day) (150 m) | `97f90de1c411` |
| `B32b` | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech I284W` (`explicit-in-log-filename`) | gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Hutto, TX (200 m) | `26fc49076db5` |
| `B32c` | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech H250G` (`explicit-in-log-filename`) | gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Apache Pass, TX (140 m) | `7a84b4f52f2b` |
| `B33` | loc-weasel-e178 | `single-stage-mpr` | `AeroTech G80T` (`explicit-in-log-filename`) | gate0-gps-pilot, gate3-blind-apogee | Open-Meteo `2023-02-11 17Z` (868 m) | `b348b373dbe7` |
| `B34` | nasa-25-26-subscale | `single-stage-hpr-dd` | `AeroTech HP-I500T` (`sole-motor-in-ork`) | gate0-gps-pilot, gate1-recovery-dd, gate3-blind-apogee | Open-Meteo `2025-11-23 18Z` (324 m) | `a8de9825932e` |
| `B35a` | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` (`sole-motor-in-ork`) | gate2-drag-calib, gate3-blind-apogee-acs | Notre Dame Test Site (2025-04-12) (230 m) | `0b45faecb982` |
| `B35b` | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` (`sole-motor-in-ork`) | gate2-drag-calib, gate3-blind-apogee-acs | Notre Dame Test Site (2025-04-12) (230 m) | `16e792b012ec` |
| `B36` | masa-arc-26-27-v1 | `lpr-mpr-f-class` | `AeroTech F44W` (`sole-motor-in-ork`) | gate1-recovery-single, gate3-blind-apogee-lpr | ARC Practice Site (standard day) (100 m) | `979b92e98b84` |
| `B37` | osu-bsli-irec-2026 | `single-stage-hpr-dd-high-mach` | `JP O3267` (`sole-motor-in-ork-and-bundled-eng`) | gate0-gps-pilot, gate1-recovery-dd, gate3-blind-apogee-high-mach | Open-Meteo `2026-04-11 18Z` (329 m) | `6fe0e3d3339d` |
| `B38` | lem-iv | `single-stage-hpr-dd` | `AeroTech M1500G` (`sole-motor-in-ork`) | gate1-recovery-dd, gate3-blind-apogee | Undocumented (2025-07-12, standard day) (300 m) | `851bbe0e27be` |

## 3. Explicit Pre-Registration Exclusions & Deferrals

| Group | Reason |
| --- | --- |
| `EX-B9-Reserve-FullScale` (`saividyud-nasa-25-26-simulations`) | NASA 25-26 Full-Scale (FS1/FS2/FS3 on L1940X) was already audited as B9-Reserve in B1–B30 (and FS3 in Wave 2 dev GPS). Excluded from fresh blind B32–B38; only the previously unaudited Subscale (B34, HP-I500T) is retained as fresh blind. |
| `EX-Valetudo-Keron` (`gh-rocketpy-team-rocketpaper`) | 04_keron.eng starts with non-zero thrust at t=0 (3.80 N) and zero casing mass (1.41/1.41 kg); refused fail-closed by production parseRaspEng rather than editing the motor curve. |
| `EX-F1-29mm` (`ds-forum-thread-29mm-min-dia-carbon-mach-buster`) | OpenRocket design files list 9–17 candidate 29mm motors without unambiguous per-flight motor labels in filenames; deferred pending external forum-post motor confirmation before unsealing. |
| `EX-Loki-3stage` (`ds-forum-thread-j-record-attempt-using-loki-j1026`) | 3-stage vehicle configuration (01_38mm_3-stage_for_Balls2024_final.ork); Astraea v2.2 staged solver supports 2 stages only. |
| `EX-EPFL-Matterhorn2` (`gh-epflrocketteam-ert-simulator-r2026a`) | 01_2018_SE_SIM_Competition_OR.ork contains two candidate motors (AeroTech M1850W / M685W-PS) with no default motor configuration marked. |
| `EX-Overlap-B1-B30` (`dofpro-harvey-mudd-flight-archive, gh-lmx154-utrgv-lonestar-2026-itzamna, gh-stanford-ssi-rockets-irec, epflrocketteam-c-av-sil, avionics-boulaetans-numericalrocketry`) | Previously used in B1–B30, dofpro-mirror calibration, or Wave 2 dev GPS audit; excluded to preserve strict blind novelty. |

## 4. Next Step (Frozen Prediction Pass)

1. Execute `scripts/blind-cohort/predict-b32-b38.mjs` on pinned WASM `a7f44c6e3120…` reading ONLY `inputs` + cached `weather-prereg` JSONs (zero reads of `telemetry-sealed/`).
2. Commit `docs/internal/2.2-validation/B32-B38-PREDICTIONS.json` with SHA-256 digest.
3. Only AFTER predictions are committed and hashed, execute the read-only scorer against the sealed telemetry files to evaluate Gates 0–3 honestly.
