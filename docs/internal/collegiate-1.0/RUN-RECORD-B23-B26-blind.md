# Run record B23–B26: strictly pre-registered blind addendum cohort on published v0.16.1 WASM (frozen 2026-12-11)

**Status: frozen BEFORE unsealing any outcome file.** All 6 raw flight telemetry CSVs in `/tmp/astraea-b23-b26-sealed/` were harvested directly with [harvest-b23-b26.mjs](../../../scripts/blind-cohort/harvest-b23-b26.mjs), set to mode `0400`, and hashed in [B23-B26-SEALED-MANIFEST.json](B23-B26-SEALED-MANIFEST.json). **Zero outcome files have been opened or read.**

All predictions were generated directly against the **exact published `v0.16.1` WebAssembly binary** downloaded from `https://astraea-5e2.pages.dev/assets/astraea_engine-P2IuejSI.wasm` (SHA-256 `9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8`, byte-identical to the WASM embedded in GitHub Release `v0.16.1` `Astraea.Workstation_0.16.1_amd64.deb`) — **zero physics, drag, model, or engine edits**.

## Purpose & Pre-Registered Rules (Closing Every Dual-Model Audit Gap from `B15–B22`)

This addendum addresses every P0/P1 methodological finding raised by independent audits of `B15–B22` ([RESULTS-B15-B22-blind.md](RESULTS-B15-B22-blind.md)):

1. **Strict pre-seal motor-to-flight proof (zero `.ork`-default guessing):** Every single vehicle admitted here has **EXACTLY ONE motor configuration** in its `.ork` design file AND explicit repo/folder/script pairing linking that single-motor design directly to the sealed telemetry log.
2. **Zero `.ork` motor-case double-counting & zero airbrakes:** Every `.ork` was verified pre-seal to contain no separate weighed motor-case `innertube` duplicating COTS motor hardware mass, and no active airbrakes.
3. **100 % disjoint from dev corpus and `B1–B22`:** All 4 vehicles come from 4 completely new GitHub owners (`vnemegabriel`, `Lmx154`, `PSP-High-Altitude`, `boulaetans`).
4. **Exact published `v0.16.1` binary:** Verified by SHA-256 assertion (`9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8`) inside [predict-b23-b26.ts](../../../scripts/blind-cohort/predict-b23-b26.ts).
5. **Pre-registered automated telemetry extraction & early-deployment anomaly rule ([score-b23-b26.mjs](../../../scripts/blind-cohort/score-b23-b26.mjs)):**
   - Every sealed file in `B23-B26-SEALED-MANIFEST.json` is SHA-256 verified before any parsing.
   - All 5 sealed flight logs are standard commercial CSVs (Altus Metrum TeleMega / TeleMetrum / EasyMini 2 and Featherweight BlueRaven).
   - **Natural pre-deployment apogee:** On Altus Metrum logs with `state`/`state_name`, apogee is taken over `pad..coast` up to the first `drogue` transition (excluding post-drogue pressure spikes). On all logs, any single-sample barometric blast jump `|dz| > 100 m` within `≤ 0.25 s` after `t0 + 1 s` bounds the natural coast search.
   - **Early-deployment anomaly rule:** If a `drogue` transition or `|dz| > 100 m` blast discontinuity occurs while the preceding `0.5 s` mean vertical climb velocity exceeds `25 m/s`, the scorer automatically flags `earlyDeploymentAnomaly: true` and reports BOTH all-flights and normal-flights-only rollups.
   - **Atmosphere & wind policy:** Standard ISA atmosphere and `3 m/s` surface wind (with `0 m/s` and `6 m/s` sensitivities), matching `B1–B22`.

## Cohort Breadth & Admitted Flights (`4 vehicles`, `4 new sources`, `5 flights`, `Mach 0.14 – 1.79`)

| ID | Vehicle | Source repository | Pinned commit | Design `.ork` | Sole Flown Motor & Proof | Dry / Pad / Burnout (kg) | Site (m) | Rail (m / deg) | Pred. Apogee (m) | 90 % Interval (m) | Pred. Mach | Sealed telemetry CSV |
|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| `B23-ITBA-Aconcagua` | ITBA Rocketry 207 Aconcagua (IREC 2025, boattail) | `vnemegabriel/CFD-ITBA-ROCKETRY` | `e49dbd73f6` | `Aconcagua.ork` (19 weighed overrides) | `AeroTech O5500X-PS` (official `cert` RASP `.eng` `21,384 N·s / 16.783 kg`; sole motor in `.ork`, paired in `cdFlight.py`) | 17.51 / 34.29 / 24.52 | 890.0 | 5.20 / 88° | 8,095.7 | 7,037–9,225 | **1.79** | `AconcaguaIREC_TeleMega.csv` (Altus TeleMega) |
| `B24-UTRGV-Itzamina` | UTRGV Lonestar 2026 Itzamina (boattail, 4-pt freeform fins) | `Lmx154/RL-RocketPy-Notebook` | `80c9cd6a9c` | `Lonestar_2026_Itzamina.ork` (26 weighed overrides) | `AeroTech M2500T` (repo `.eng`; sole motor in `.ork`, same folder + `telemetry_alignment_notes.md`) | 17.30 / 25.37 / 20.66 | 392.9 | 6.10 / 84° | 3,196.0 | 2,778–3,642 | **0.93** | `BlRv_SN2487 LR_03-29-2026_08_47_13.csv` + `UTRGV GPS...csv` |
| `B25-PSP-DarkMatter2` | Purdue Space Program DarkMatter (Flight 1 — DM2) | `PSP-High-Altitude/OpenRocket-Files` + `PSP-HA-Flight-Analysis` | `3deb9c3adf` / `d78e8e5414` | `DarkMatter2.ork` (`14.515 kg` stage override, CG `1.4605 m`) | `AeroTech M1340W` (official `cert` RASP `.eng`; sole motor in `.ork`, paired with `DM2-2023-04-15` log) | 14.52 / 21.51 / 17.48 | 216.1 | 2.44 / 85° | 3,502.7 | 3,045–3,991 | **0.87** | `DM2-2023-04-15-serial-8183-flight-0001-via-5324.csv` |
| `B25-PSP-DarkMatter3` | Purdue Space Program DarkMatter (Flight 2 — DM3) | `PSP-High-Altitude/OpenRocket-Files` + `PSP-HA-Flight-Analysis` | `3deb9c3adf` / `d78e8e5414` | `DarkMatter3.ork` (`14.515 kg` stage override) | `AeroTech M1340W` (official `cert` RASP `.eng`; sole motor in `.ork`, paired with `DM3-2023-11-12` log) | 14.52 / 21.51 / 17.48 | 216.1 | 2.44 / 85° | 3,532.7 | 3,071–4,025 | **0.87** | `DM3-2023-11-12-serial-8183-flight-0002.csv` |
| `B26-GreenEggs` | Estes Green Eggs (5-pt freeform fins) | `boulaetans/numericalrocketry` | `136ab67cdc` | `green_eggs_openrocket_design.ork` (6 weighed overrides + EasyMini 2) | `Estes C11-5` (repo `.eng`; sole motor in `.ork`, paired in `derive_real_flight_csv.py`) | 0.131 / 0.166 / 0.154 | 512.0 | 0.91 / 85° | 94.7 | 82.3–107.9 | **0.14** | `green_eggs_real_flight_raw.csv` (Altus EasyMini 2) |

**Every single flight (5 / 5) ran on Astraea's calibrated built-up axial drag model with zero skipped parts and zero legacy fallbacks.**

## Pre-Seal Syntactic Input Notes (Zero Mass, CG, or External Geometry Changes)

1. **`B23-ITBA-Aconcagua`:** Zero-mass `Drogue Parachute` and `Main Parachute` (weighed inside `Recovery Gear + Parachutes 2.60 kg`) raised from `0` → `1e-6 kg` (`< 0.00001 %` mass impact). Pre-seal inspection also verified ThrustCurve's official `cert` `O5500X` RASP `.eng` (`16.783 kg`, `21,384 N·s`) rather than the mislabeled user-submitted `O5280X` `.rse`.
2. **`B24-UTRGV-Itzamina`:** `Lonestar_2026_Itzamina.ork` is saved as plain uncompressed XML and wrapped in an in-memory ZIP container (`rocket.ork`, XML byte-identical).
3. **`B25-PSP-DarkMatter2` / `DM3`:** Both `.ork` files specify `<thickness>0.0</thickness>` on a `<bodytube>` inside a stage with `overridesubcomponentsmass=true` (`14.5150 kg`, CG `1.4605 m`). Setting body-tube internal wall thickness to `0.002 m` preserves exact outer diameter (`142.9004 mm`), exact stage mass, exact CG, and exact external drag geometry.
4. **`B26-GreenEggs`:** Ran 100 % verbatim with zero pre-seal adjustments.
