# Astraea 2.2 Wave 1 — Recovery Physics, Booster/Rail Dynamics, DEM Touchdown & 6-DOF Roll Torque

**WASM Binary SHA-256:** `c3520fdd1bf9c04bb0272a01c58a5b5281d876f15236f03d64d557ffe21cbee6`  
**Branch:** `t3/2.2-wave1-recovery-booster-rail-roll`  
**Evidence artifacts:** [`wave1-recovery-audit.json`](./wave1-recovery-audit.json) (default `enableDrogueTumbleDrag: true`) and [`wave1-recovery-audit-baseline.json`](./wave1-recovery-audit-baseline.json) (no-tumble `2.1`-equivalent baseline `--no-drogue-tumble`)  
**Wave 1 Recovery Exit Gate Verdict:** **PARTIAL PASS — 2 of 4 strata pass; 2 of 4 strata and the airframe-grouped collegiate drogue check FAIL the `2.2-frontier-plan.md` targets as written.**  
**Provenance status:** `Recovery` and `Monte Carlo` remain **`Engineering model`** (zero tier promotions; zero silent `.ork` `Cd` rescaling; mandatory BP/SRAD warnings preserved verbatim).

---

## 1. Physics & Engine Changes Implemented

1. **Separated-Airframe 3D Tumbling Crossflow Drag Under Dual-Deploy Drogues (`crates/astraea-core/src/six_dof.rs`):**
   - Added `DROGUE_BODY_TUMBLE_CD = 0.45`, derived from Hoerner finite-cylinder subcritical crossflow (`Cd_c ≈ 0.77` for `L/D ~ 10–20` including nose taper) times the 3D sphere-averaged crossflow projection `<sin³ θ> = 3π/16 ≈ 0.589` (body cylinder only; fin planform drag under tumble is not yet included).
   - Activated **only** when descending under a distinct dual-deploy drogue (`!live.main && vehicle.has_distinct_drogue()`, opt-out via `enableDrogueTumbleDrag: false`). Single-deploy rockets (`drogue == main_chute`) remain **bit-for-bit identical** to `2.1`.
   - Applied the same broadside tumbling drag area (`0.45 · D · L`) to jettisoned boosters in `propagate_booster_trajectory`, replacing the previous `1.1 · A_ref` frontal-area approximation, and added independent booster `mainDeployAltitudeAGL` and `lengthOverride`.
   - Recorded `recoveryTumbleDrag` explicitly in `run_manifest` so every `2.2` flight records whether tumble drag was active.
2. **Canopy Diameter-Basis Transparency, Inflation Ramp, Opening Shock & Competition Safety (`src/recovery/canopyPresets.ts`, `six_dof.rs`):**
   - Added explicit `nominal-flat` vs. `projected-inflated` diameter-basis conversion helpers and five Knacke Table 5-2 canopy presets (`flat-circular`, `elliptical`, `toroidal-iris`, `cruciform`, `streamer`) as a standalone module (`canopyPresets.ts`; not yet wired into a production UI control — raw `.ork` parachute entries are never silently rescaled in the solver).
   - Added opt-in smooth cubic canopy opening inflation ramp (`enableCanopyInflation` / `mainInflationTimeS`, unified Knacke `knacke_filling_time_s(D, V_rel) = clamp(4 · D / max(|V_rel|, 5), 0.4, 3.5) s`) and screening Knacke opening-shock estimates (`drogueOpeningShockN`, `mainOpeningShockN`, using wind-relative dynamic pressure `q_inf` from the flight's selected atmosphere and finite-mass screening factor `Cx = 1.2`; Knacke infinite-mass flat circular `Cx` reaches `~1.7`, so never use for structural qualification).
   - Added fail-closed per-section landing kinetic energy & competition envelope checks (`evaluateSectionLandingSafety`) covering 2027 NASA USLI (`≤ 75 ft·lbf` = `101.686 J` per independently tethered section, `≥ 52 ft/s` effective rail exit) and 2027 IREC DTEG REV P1 (`20–40 m/s` drogue, `≤ 457 m AGL` main deploy, `< 11 m/s` landing, `≥ 25 m/s` rail exit; verify current competition revision before flight).
3. **3D DEM Terrain Touchdown (`TerrainGrid`):**
   - Added validated bilinear `TerrainGrid` (`elevation_at(x, y)`, exact bilinear surface gradient `slope_deg_at(x, y)` returning `0.0` outside the edge-clamped grid extent) wired into single-stage touchdown event detection/refinement, final telemetry point, `"Ground Touchdown"` event altitude, `landingElevationRelM`/`landingTerrainSlopeDeg`, and `propagate_booster_trajectory` (note: `mainDeployAltitudeAGL` remains pad-relative barometric AGL, matching real barometric altimeters; over uphill terrain main opens closer to local ground).
4. **Effective Rail Departure Length (`upperRailButtonOffsetM`):**
   - Computes effective rail guidance travel `L_eff = rail_length - upper_rail_button_offset_m` (fail-closed outside `[0, rail_length)`), emitting `effectiveRailLengthM` and evaluating `railExitVelocity` at first rotational freedom.
5. **Physical Fin-Strip Canted-Fin Roll Torque (`six_dof.rs`):**
   - Replaced the `2.1` placeholder body-radius driving torque (`q·S·r_body·sin(δ)·4`, `~2.07 rad/s` on Estes Alpha at `1.5°` cant) with fin-strip lift-slope roll forcing `q · sin(δ) · ∑(2 · cna_i · r_i)` paired consistently with fin-strip roll damping `C_l_p = ∑(2 · cna_i · r_i²)` (using strip RMS radius `sqrt(r²)`, yielding `~66.8 rad/s` peak on Estes Alpha at `1.5°` cant).
6. **Per-Stage Nozzle Back-Pressure & Optional High-Altitude Geodetic Terms (`six_dof.rs`, `commands.rs`, `models.rs`):**
   - Extended existing `ThrustPressureTerm` to optional per-stage `nozzleExitDiameter` + static-test reference pressure `thrustReferencePressurePa` (default `101325 Pa`), validated per stage against each stage's aft-body diameter and recorded verbatim in `run_manifest["thrustPressure"]`.
   - Added opt-in `enableGeodeticHighAlt` (inverse-square gravity `g(h)`) and `launchLatitudeDeg` (ENU Coriolis `-2(Ω × v)`), honoring explicit `enableGeodeticHighAlt: false` independently of `launchLatitudeDeg` (booster trajectory currently omits geodetic terms; single-stage default runs stay bit-identical).

---

## 2. 56-Row Phase-Specific Recovery Audit (`--no-drogue-tumble` Baseline → Wave 1)

Both datasets were generated on the single Wave 1 WASM binary (`c3520fdd1bf9…`) on the exact pinned 56-row manifest (`wave2-recovery-audit.json` exclusions preserved verbatim):

| Stratum | `n` (airframes) | Baseline Bias (`--no-drogue-tumble`) | Wave 1 Bias | Baseline MAE | Wave 1 MAE | Plan Gate Verdict (`2.2-frontier-plan.md:71`) |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| **Dual-deploy clean drogue** | 17 (10) | `+6.08 m/s` (`+35.4%`) | **`−0.35 m/s`** (`+5.0%` rel) | `8.00 m/s` | **`4.79 m/s`** | **FAIL** — MAE `4.79 > 2.5 m/s`; pooled `−0.35 m/s` bias masks opposite errors across DOFPro vs. collegiate airframes (equal-weight airframe bias `−2.59 m/s`) |
| **Collegiate dual-deploy main (raw `.ork`)** | 12 (8) | `−1.51 m/s` | **`−1.51 m/s`** | `2.49 m/s` | **`2.49 m/s`** | **FAIL** — outside `±1.0 m/s` bias / `≤ 1.5 m/s` MAE; left unchanged because silent `.ork` `Cd` rescaling is forbidden |
| **Small single-deploy clean main** | 25 (4) | `+0.65 m/s` | **`+0.65 m/s`** | `0.70 m/s` | **`0.70 m/s`** | **PASS** (`≤ 0.80 m/s`; bit-identical to `2.1`) |
| **All clean touchdowns** | 42 (13) | `+0.11 m/s` | **`+0.11 m/s`** | `1.04979 m/s` | **`1.04980 m/s`** | **PASS** (`≤ 1.15 m/s`; unchanged within `0.0001 m/s`, with `~1e-3 m/s` shifts on dual-deploy rows) |

### Retrospective Airframe-Grouped Drogue Split (Equal Airframe Weight)

Reproducible directly from `airframeGroupedSummary` in [`wave1-recovery-audit-baseline.json`](./wave1-recovery-audit-baseline.json) and [`wave1-recovery-audit.json`](./wave1-recovery-audit.json):

| Airframe Group | Airframes (Flights) | Baseline Airframe Bias / MAE | Wave 1 Airframe Bias / MAE | Result |
| --- | --- | ---: | ---: | --- |
| **DOFPro small-drogue reference** (`adventurer`, `ddvulcanite`) | 2 (6) | `+12.95 / 12.95 m/s` | **`+4.19 / 4.19 m/s`** | Large improvement (`−68%` MAE) |
| **Collegiate HPR** (`B1`, `B3`, `B8`, `B9`, `B10`, `B23`, `B24`, `B27`) | 8 (11) | `+1.34 / 5.42 m/s` | **`−4.29 / 5.34 m/s`** | **FAIL** — bias shifted from `+1.34` to `−4.29 m/s`; MAE edged down `5.42 → 5.34 m/s` |
| **All clean dual-deploy airframes** | 10 (17) | `+3.66 / 6.92 m/s` | **`−2.59 / 5.11 m/s`** | **FAIL** — outside `±1.5 m/s` airframe bias and `2.5 m/s` MAE |

### Honest Analysis of Failed Strata & Decision to Proceed Without Overfitting
1. **Why pooled drogue bias (`−0.35 m/s`) and relative bias (`+5.0%`) have opposite signs:** The two DOFPro airframes (`16–18.5 m/s` measured) have `+4.19 m/s` (`+24%`) positive residuals, while heavy collegiate rockets (`29–38 m/s` measured, e.g., `B27-BYU-FAR` at `37.89 m/s`, `B23-ITBA` at `37.67 m/s`) have negative residuals (`−5` to `−14 m/s`) that are smaller as percentages than in `m/s`. Averaged by flight in `m/s`, the two opposite signs nearly cancel to `−0.35 m/s`; averaged equally by airframe, they yield `−2.59 m/s`.
2. **Why collegiate drogue & main strata fail on raw `.ork` inputs:**
   - Adding a uniform `0.45 · D · L` tumble term improves small-drogue airframes (`adventurer` `+13 → +5.2 m/s`, `DDVulcanite` `+12.9 → +3.1 m/s`) and `B1`/`B8`/`B10`, but over-brakes tall collegiate airframes with larger drogues (e.g., `B27-BYU-FAR`, whose `.ork` specifies a `D = 1.27 m, Cd = 0.8` drogue and already predicted `−11.83 m/s` slow in `2.1` before adding tumble drag, now `−14.17 m/s`; `B3-UND-SLI-2024` measured `30.34 m/s` on FS1 vs. `23.31 m/s` at Huntsville on the same `.ork` = `7.0 m/s` flight-to-flight variance).
   - Collegiate main descent (`−1.51 m/s`, `2.49 m/s` MAE) reflects mixed nominal vs. projected diameter/Cd entries in raw `.ork` files (e.g. `Cd = 2.2` main canopies entered on flat diameters). Per `AUDIT-B1-descent-rate.md`, Astraea refuses to silently alter raw `.ork` parachute parameters to chase benchmark numbers.
3. **Disposition:** Rather than curve-fitting a vehicle-size fudge factor to 10 development airframes or breaking OpenRocket raw-input parity, we merge Wave 1's verified physics improvements with **`Recovery` remaining `Engineering model`**, record this partial gate failure transparently, and evaluate prospective GPS drift on unseen tracks in **Wave 2 (Gate 0)**.

---

## 3. Verification Summary (Commit Verified on `c3520fdd1bf9…`)

- `CARGO_BUILD_JOBS=2 cargo test --manifest-path crates/astraea-core/Cargo.toml`: **352 passed, 0 failed**
- `CARGO_BUILD_JOBS=2 cargo test --manifest-path crates/astraea-engine/Cargo.toml`: **183 passed, 0 failed**
- `npx tsc --noEmit`: **Passed**
- `npx vitest run`: **278 files / 2,991 tests passed** (including fail-closed `canopyPresets.test.ts`, tightened `sixDofDampingCrossCheck.test.ts`, and `provenanceAudit.test.ts`)
- `npx vite build && node scripts/browser-smoke.mjs`: **Passed** (with `dist/` embedding `c3520fdd1bf9…`)
- `node scripts/evidence-sync.mjs`: **Passed** (11/11 published claim checks)
- `corepack pnpm validate:mini-dx3`, `corepack pnpm validate:round2`, `corepack pnpm benchmark:arcas`, `node scripts/run-development-benchmark.mjs --data-root /home/ak/rocketry-data/bench-root`: **Passed** (zero apogee regression)
