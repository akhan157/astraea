# Astraea 2.2 Phase 2 — Pre-Registered Blind Validation Cohort (`B32–B39`)

- **Pre-Registered At (UTC):** `2026-12-18T18:48:18.257Z`
- **Manifest SHA-256 Digest:** `9fefe5928c65d5d310501b965e8c4b563d2fb517226ce6aa19b40ea2aef133a4`
- **Pinned WASM Binary (`src/engine/astraea_engine.wasm`):** `a7f44c6e31204980c00f292afdf06e874cf5052cd7c9c62ae2b38753e3902390`
- **Custody Status:** **SEALED / ZERO-PEEK** — all design `.ork`, motor `.eng`/`.rse`, archived Open-Meteo operational forecast wind profiles, and sealed hardware telemetry SHA-256 digests are locked *before* any prediction run or outcome unsealing.
- **Zero Overlap:** Strictly excludes all `B1–B30` vehicles, `dofpro-mirror` (6 development/calibration airframes), and all 8 Wave 2 development GPS tracks.

## 1. Cohort Summary by Scientific Gate

| Gate | Primary Eligible Count | Independent Airframes | Notes |
| --- | ---: | ---: | --- |
| **Gate 0 — GPS Landing Dispersion (Forecast Winds)** | 6 | 4 | Archived Open-Meteo operational forecast profiles cached & hashed; full `n=10` pilot awaits 4 motor-confirmed `EX-F1-29mm` tracks (`Benchmarked` requires `n >= 20`) |
| **Gate 1 — Recovery Descent (Dual-Deploy + Single)** | 9 DD + 1 Single | 7 | Independent out-of-sample check of drogue MAE and collegiate main bias |
| **Gate 2 — 1-Flight Drag Calibration (`cal-e1`)** | 8 flights | 3 fresh (+6 dofpro = 9 total) | `T'Pring's P'Toy` (3), `NASA 25-26 Full-Scale` (3), `Notre Dame Subscale` (2, ACS flagged) |
| **Gate 3 — Expanded Blind Apogee & Multi-Class** | 13 | 8 | Spans Subsonic, Transonic, High-Mach O-class (`B38`), LPR F-class (`B37`), and Two-Stage (`B39`) |

## 2. Pre-Registered Primary Blind Flights (`B32–B39`)

| ID | Airframe | Class | Motor (Provenance) | Gates | Weather Input | Sealed Log SHA-256 (12) |
| --- | --- | --- | --- | --- | --- | --- |
| `B32a` | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech I211W` (`explicit-in-log-filename`) | gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Undocumented (standard day) (150 m) | `97f90de1c411` |
| `B32b` | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech I284W` (`explicit-in-log-filename`) | gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Hutto, TX (200 m) | `26fc49076db5` |
| `B32c` | tpring-ptoy | `single-stage-hpr-dd` | `AeroTech H250G` (`explicit-in-log-filename`) | gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Apache Pass, TX (140 m) | `7a84b4f52f2b` |
| `B33` | loc-weasel-e178 | `single-stage-mpr` | `AeroTech G80T` (`explicit-in-log-filename`) | gate0-gps-pilot, gate3-blind-apogee | Open-Meteo `2023-02-11 17Z` (868 m) | `b348b373dbe7` |
| `B34` | nasa-25-26-subscale | `single-stage-hpr-dd` | `AeroTech HP-I500T` (`sole-motor-in-ork`) | gate0-gps-pilot, gate1-recovery-dd, gate3-blind-apogee | Open-Meteo `2025-11-23 18Z` (324 m) | `a8de9825932e` |
| `B35a` | nasa-25-26-fullscale | `single-stage-hpr-dd` | `AeroTech L1940X` (`ork-default-and-bundled-eng`) | gate0-gps-pilot, gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Open-Meteo `2026-02-28 20Z` (329 m) | `091416562386` |
| `B35b` | nasa-25-26-fullscale | `single-stage-hpr-dd` | `AeroTech L1940X` (`ork-default-and-bundled-eng`) | gate0-gps-pilot, gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Open-Meteo `2026-03-28 20Z` (324 m) | `f931f58145df` |
| `B35c` | nasa-25-26-fullscale | `single-stage-hpr-dd` | `AeroTech L1940X` (`ork-default-and-bundled-eng`) | gate0-gps-pilot, gate1-recovery-dd, gate2-drag-calib, gate3-blind-apogee | Open-Meteo `2026-04-04 19Z` (818 m) | `bcd94259e1ee` |
| `B36a` | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` (`sole-motor-in-ork`) | gate2-drag-calib, gate3-blind-apogee-acs | Notre Dame Test Site (2025-04-12) (230 m) | `0b45faecb982` |
| `B36b` | notre-dame-subscale-acs | `single-stage-hpr-airbrakes-candidate` | `AeroTech I600R` (`sole-motor-in-ork`) | gate2-drag-calib, gate3-blind-apogee-acs | Notre Dame Test Site (2025-04-12) (230 m) | `16e792b012ec` |
| `B37` | masa-arc-26-27-v1 | `lpr-mpr-f-class` | `AeroTech F44W` (`sole-motor-in-ork`) | gate1-recovery-single, gate3-blind-apogee-lpr | ARC Practice Site (standard day) (100 m) | `979b92e98b84` |
| `B38` | osu-bsli-irec-2026 | `single-stage-hpr-dd-high-mach` | `JP O3267` (`sole-motor-in-ork-and-bundled-eng`) | gate0-gps-pilot, gate1-recovery-dd, gate3-blind-apogee-high-mach | Open-Meteo `2026-04-11 18Z` (329 m) | `6fe0e3d3339d` |
| `B39` | lem-iv-two-stage | `two-stage-hpr-dd` | `AeroTech M1500G` (`sole-motor-in-ork`) | gate1-recovery-dd, gate3-blind-apogee-two-stage | Undocumented (2025-07-12, standard day) (300 m) | `851bbe0e27be` |

## 3. Explicit Pre-Registration Exclusions & Deferrals

| Group | Reason |
| --- | --- |
| `EX-Valetudo-Keron` (`gh-rocketpy-team-rocketpaper`) | 04_keron.eng starts with non-zero thrust at t=0 (3.80 N) and zero casing mass (1.41/1.41 kg); refused fail-closed by production parseRaspEng rather than editing the motor curve. |
| `EX-F1-29mm` (`ds-forum-thread-29mm-min-dia-carbon-mach-buster`) | OpenRocket design files list 9–17 candidate 29mm motors without unambiguous per-flight motor labels in filenames; deferred pending external forum-post motor confirmation before unsealing. |
| `EX-Loki-3stage` (`ds-forum-thread-j-record-attempt-using-loki-j1026`) | 3-stage vehicle configuration (01_38mm_3-stage_for_Balls2024_final.ork); Astraea v2.2 staged solver supports 2 stages only. |
| `EX-EPFL-Matterhorn2` (`gh-epflrocketteam-ert-simulator-r2026a`) | 01_2018_SE_SIM_Competition_OR.ork contains two candidate motors (AeroTech M1850W / M685W-PS) with no default motor configuration marked. |
| `EX-Overlap-B1-B30` (`dofpro-harvey-mudd-flight-archive, gh-lmx154-utrgv-lonestar-2026-itzamna, gh-stanford-ssi-rockets-irec, epflrocketteam-c-av-sil, avionics-boulaetans-numericalrocketry`) | Previously used in B1–B30, dofpro-mirror calibration, or Wave 2 dev GPS audit; excluded to preserve strict blind novelty. |

## 4. Next Step (Frozen Prediction Pass)

1. Execute `scripts/blind-cohort/predict-b32-b39.mjs` on pinned WASM `a7f44c6e3120…` reading ONLY `inputs` + cached `weather-prereg` JSONs (zero reads of `telemetry-sealed/`).
2. Commit `docs/internal/2.2-validation/B32-B39-PREDICTIONS.json` with SHA-256 digest.
3. Only AFTER predictions are committed and hashed, execute the read-only scorer against the sealed telemetry files to evaluate Gates 0–3 honestly.
