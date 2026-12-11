# Run record B15–B22: strictly blind public collegiate & HPR cohort on v0.16.1 (frozen 2026-12-11)

**Status: frozen BEFORE unsealing any outcome file.** All 16 raw flight telemetry logs in `/tmp/astraea-b15-b22-sealed/` were harvested directly with [harvest-b15-b22.mjs](../../../scripts/blind-cohort/harvest-b15-b22.mjs), set to mode `0400`, and hashed in [B15-B22-SEALED-MANIFEST.json](B15-B22-SEALED-MANIFEST.json). **Zero outcome files have been opened or read.** All predictions were generated against the **frozen `v0.16.1` Rust/WASM engine verbatim** (`src/engine/astraea_engine.wasm`, commit `0392353`, SHA-256 `cf74b6c365f5e5ad2da6589c03df262a3b21a56dd5f16a4287fd59c01e79f2a2`, zero physics/model/drag edits) using Astraea 1.1's default RANS-calibrated transonic/boattail drag model (`transonicBoattailModel = "calibrated"`).

## Purpose: Unscoped `v1.0.0` blind gate verification

Unlike `B7–B14` (which ran on the pre-1.1 engine where transonic boattail drag and Mach ≥ 0.90 flights were outside scope), `B15–B22` tests Astraea `v0.16.1` across **both subsonic and transonic/supersonic flights (Mach 0.29 to Mach 1.13)** on a completely fresh, disjoint cohort of **8 distinct vehicles across 7 brand-new independent public GitHub sources** (`psas`, `icl-rocketry`, `proj-g`, `spaceconcordia`, `AIAANortheastern`, `rlhatcher`, `prs2026`) — strictly disjoint from both the 20-rocket development corpus (`docs/internal/accuracy-program/sources-and-exposure.json`) and `B1–B14`.

## Cohort breadth & admitted flights

| ID | Vehicle | Source repository | Pinned commit | Primary design | Motor | Dry / Pad / Burnout mass (kg) | Site (m) | Rail (m / deg) | Pred. Apogee (m) | 90% Interval (m) | Pred. Mach | Sealed flight logs |
|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---|
| `B15-PSAS-Launch14` | PSAS Launch 14 (LV3.1) | `psas/Launch-14` | `ab5ed42ef5` | `Launch-14.ork` (25 weighed overrides + ballast/hardware) | `CTI 17907-N2540-GR-P` (ThrustCurve `.rse`) | 24.37 / 40.65 / 29.95 | 1380 | 4.00 / 85° | 4,917 | 4,274–5,602 | 1.13 | `altimeter.pf2` + `2026-05-16-serial-11511-flight-0001-via-7247.telem` |
| `B16-ICL-APEX-I` | Imperial College London APEX I | `icl-rocketry/art-designs` + `art-data` | `c088535286` / `bee1c863eb` | `APEX.ork` (23 weighed overrides; 45-pt freeform fin → equiv. trapezoid) | `CTI I216-CL(I)` (ThrustCurve `.rse`) | 0.93 / 1.53 / 1.22 | 250 | 3.00 / 88° | 3,027 | 2,631–3,449 | 1.07 | `apexI-jul02.pf2` + `APEXI-jul02-custom_parsed.csv` |
| `B17-ProjG-DX3-J415W` | Madcow DX3 2.6" | `proj-g/rocket` | `31c9e6349d` | `dx3.ork` (`1.800 kg` stage override) | `AeroTech J415W` (ThrustCurve `.rse`) | 1.80 / 2.97 / 2.27 | 100 | 2.44 / 85° | 2,695 | 2,342–3,070 | 1.09 | `2020-06-27 J415.txt` |
| `B18-SpaceConcordia-Arcturus` | Space Concordia Arcturus 2.0 (IREC 2015) | `spaceconcordia/rocketry-performance` | `baa7a7fe3c` | `arcturus_2_0.ork` (13 weighed overrides) | `CTI M1590-CL` (repo `.eng`; sens: `M1540-IM`, −10.2 %) | 14.02 / 20.10 / 16.51 | 1310 | 5.49 / 85° | 3,711 | 3,225–4,228 | 0.97 | `RocketFlightCleanedBmp.csv` + `RocketFlightCleaned.csv` |
| `B19-ICL-ASTRA-Mk1` | Imperial College London ASTRA Mk 1 | `icl-rocketry/art-designs` + `art-data` | `e13510359c` / `bee1c863eb` | `ASTRA_11.04.2021.ork` (22 weighed overrides) | `CTI G54-RL` (ThrustCurve `.rse`) | 1.04 / 1.24 / 1.14 | 50 | 2.00 / 85° | 547 | 475–623 | 0.29 | `astra_apr11.pf2` + `pnut_apr11.csv` |
| `B20-Northeastern-PTR` | AIAA Northeastern Parachute Test Rocket V3.6 | `AIAANortheastern/KarmanSims` | `0d4e22e783` | `Parachute Test V3.6.ork` (`4.649 kg` stage override) | `AeroTech I435T` (ThrustCurve `.rse`) | 4.65 / 5.17 / 4.90 | 50 | 3.05 / 85° | 458 | 398–522 | 0.29 | `PTR_telemetry_10-28-17.txt` + `PTR_F03.telem` |
| `B21-Hatcher-Phoenix75` | Phoenix 75 mm HPR | `rlhatcher/rocketry-files` | `2ddcaf8858` | `phoenix-L.ork` (`15.300 kg` stage override; 4-pt freeform fin → equiv. trapezoid) | `AeroTech L1256WS` (ThrustCurve `.rse`) | 15.30 / 19.06 / 17.09 | 100 | 3.00 / 85° | 1,216 | 1,057–1,386 | 0.50 | `20230430-phoenix.pf2` + `20230430-phoenix.csv` |
| `B22-Procyon-Vega` | Procyon Vega | `prs2026/Procyon` | `51e79cce47` | `vega.ork` (8 overrides, `0.959 kg` stage override) | `AeroTech H148R` (ThrustCurve `.rse`) | 0.96 / 1.27 / 1.12 | 610 | 1.83 / 85° | 936 | 814–1,067 | 0.47 | `vegarealflight.pf2` |

**Every single vehicle (8 / 8) and both sensitivity variants ran on Astraea's calibrated built-up axial drag model with zero skipped parts and zero legacy fallbacks.**

## Pre-seal input format adjustments (frozen `v0.16.1` engine untouched)

Zero physics, drag, mass, or aerodynamic parameters were modified. Four purely syntactic `.ork`/`.eng` container quirks uncovered before unsealing were handled transparently in [predict-b15-b22.ts](../../../scripts/blind-cohort/predict-b15-b22.ts):

1. **Uncompressed XML `.ork` (`B16-ICL-APEX-I`):** `APEX.ork` is saved as plain XML (`<?xml version='1.0'...>`) rather than a ZIP-wrapped `rocket.ork`. The harness wraps plain-XML `.ork` files in an in-memory ZIP container before calling `parseOrkFileWithReport`. Both the primary `APEX.ork` (45-point freeform fins) and sensitivity `APEX_29.08.2021.ork` (6-point freeform fins) convert cleanly to equivalent trapezoids and run calibrated built-up drag (`3,027 m` vs `2,985 m`, −1.4 %).
2. **Bare `Time Thrust` line in community RASP `.eng` (`B18-SpaceConcordia-Arcturus`):** Both `Cesaroni_M1590.eng` and `Cesaroni_M1540.eng` begin with an unprefixed `Time Thrust` line immediately before the valid RASP header (`M1590 75 893 P 3.59 6.076 CTI`). The harness prefixes that line with `; ` so `parseRaspEng` parses the standard RASP block verbatim.
3. **Motor mount OD entered as ID (`B19-ICL-ASTRA-Mk1`, `B20-Northeastern-PTR`):** Identical to `B7`, `ASTRA_11.04.2021.ork` has a `26.60 mm` bore for a `29 mm` `G54` motor, and `Parachute_Test_V3.6.ork` has a `36.98 mm` bore for a `38 mm` `I435T` motor. The harness widens only the motor-tube inner bore (`29.1 mm` / `38.1 mm`) while preserving exact mass and CG.
4. **Zero nose-shoulder wall thickness (`B20-Northeastern-PTR`):** `Parachute_Test_V3.6.ork` sets `<aftshoulderthickness>0.0</aftshoulderthickness>`, which makes `innerDiameter === outerDiameter` on the generated shoulder tube. The harness sets `aftshoulderthickness` to `0.002 m` (matching nose wall thickness; zero effect on the stage `4.6493 kg` dry mass override).
5. **Zero-mass non-structural parts (`B16`, `B18`, `B19`, `B20`):** Same as `B7–B14`, `<overridemass>0.0</overridemass>` on non-structural parts is raised to `1e-6 kg` (1 mg, `< 0.0001 %` mass impact).
6. **Atmosphere & wind policy:** All primary runs use standard ISA atmosphere and `3 m/s` surface wind (with `0 m/s` and `6 m/s` sensitivities), matching `B1–B14`.
7. **B17 second sealed log (`2019-06-29_I225.txt` / `2019JUN29_Flight_3.pf2`):** Sealed during harvest for archival completeness, but **not admitted** because `dx3.ork` does not list an `I225` motor configuration (whereas `AeroTech J415W` is explicitly configured in `dx3.ork`).

## Frozen measurement and scoring rules (`scripts/blind-cohort/score-b15-b22.mjs`)

- **SHA-256 custody check:** Every sealed file is verified against [B15-B22-SEALED-MANIFEST.json](B15-B22-SEALED-MANIFEST.json) before parsing.
- **Line endings & delimiters:** Splits on `/\r\n|\n|\r/` (handles CR-only exports) and parses `,`, `;`, `\t`, and whitespace-delimited tables as well as headerless/XML PerfectFlite `.pf2` logs (automatically distinguishing 2-column `(time, altitude)` from `(altitude, temp, volts)` and filtering 16-bit wraparound glitches `≥ 65,000 ft`).
- **Apogee:** Maximum AGL altitude in the primary altimeter log (subtracting initial pre-launch non-zero median if initial altitude `> 50 m` MSL; pressure-to-ISA fallback when only pressure is logged). Falls back to companion secondary altimeter transparently if primary fails extraction.
- **Time to apogee, main descent rate (`120 m → 30 m` AGL), and GPS drift:** Identical definitions to `B7–B14`.
- **Unscoped `v1.0.0` blind gates (`docs/road-to-1.0.md`):**
  1. Breadth: `≥ 6` distinct vehicles, `≥ 2` independent sources (`B15–B22` has 8 vehicles across 7 sources).
  2. Per-vehicle accuracy: every vehicle's median apogee error within `±10 %`.
  3. Overall bias: vehicle-weighted mean of vehicle median errors within `±5 %`.
  4. Interval calibration: `≥ 80 %` of individual blind flights inside Astraea's calibrated 90 % interval (`−12.2 % / +15.0 %` residual band).
  5. Zero model, physics, drag, or prediction changes after unsealing.
