# Astraea 2.2 Wave 1 — Recovery Physics, Booster/Rail Dynamics, DEM Touchdown & 6-DOF Roll Torque

**WASM Binary SHA-256:** `0e0472f131722c07b26eea57faeb467281e622afc801a1b5516bfe9a20aa35c3`  
**Branch:** `t3/2.2-wave1-recovery-booster-rail-roll`  
**Evidence artifact:** [`wave1-recovery-audit.json`](./wave1-recovery-audit.json)  
**Provenance status:** `Recovery` and `Monte Carlo` remain `Engineering model` (no tier upgrade; zero silent `.ork` `Cd` rescaling; mandatory BP/SRAD warnings preserved verbatim).

---

## 1. Physics & Engine Changes Implemented

1. **Separated-Airframe 3D Tumbling Crossflow Drag Under Dual-Deploy Drogues (`crates/astraea-core/src/six_dof.rs`):**
   - Added `DROGUE_BODY_TUMBLE_CD = 0.45`, derived from open-literature finite-cylinder subcritical crossflow (`Cd_c ≈ 0.77` including nose taper for `L/D ~ 10–20`, Hoerner *Fluid-Dynamic Drag* Ch. 3) times the 3D sphere-averaged crossflow projection `<sin³ θ> = 3π/16 ≈ 0.589`.
   - Activated **only** when descending under a distinct dual-deploy drogue (`!live.main && vehicle.has_distinct_drogue()`, opt-out via `enableDrogueTumbleDrag: false`). Single-deploy rockets (`drogue == main_chute`) remain **bit-for-bit identical** to `2.1`.
   - Applied the same broadside tumbling drag area (`0.45 · D · L`) to jettisoned boosters in `propagate_booster_trajectory`, replacing the previous `1.1 · A_ref` frontal-area approximation, and added independent booster `mainDeployAltitudeAGL` and `lengthOverride`.
2. **Canopy Diameter-Basis Transparency, Inflation Ramp, Opening Shock & Competition Safety (`src/recovery/canopyPresets.ts`, `six_dof.rs`):**
   - Added explicit `nominal-flat` vs. `projected-inflated` diameter basis helpers and five Knacke Table 5-2 canopy presets (`flat-circular`, `elliptical`, `toroidal-iris`, `cruciform`, `streamer`) without silently rescaling raw `.ork` parachute entries (preserving `AUDIT-B1-descent-rate.md` parity).
   - Added opt-in smooth cubic canopy opening inflation ramp (`enableCanopyInflation` / `mainInflationTimeS`, Knacke `t_f = clamp(4 · D / V, 0.4, 3.5) s`) and screening Knacke opening-shock estimates (`drogueOpeningShockN`, `mainOpeningShockN`, `Cx = 1.2`, labeled `Engineering model`).
   - Added per-section landing kinetic energy & competition envelope checks (`evaluateSectionLandingSafety`) covering 2027 NASA USLI (`≤ 75 ft·lbf` = `101.686 J` per independently tethered section, `≥ 52 ft/s` effective rail exit) and 2027 IREC DTEG REV P1 (`20–40 m/s` drogue, `≤ 457 m AGL` main deploy, `< 11 m/s` landing, `≥ 25 m/s` rail exit).
3. **3D DEM Terrain Touchdown (`TerrainGrid`):**
   - Added validated bilinear `TerrainGrid` (`elevation_at(x, y)`, exact bilinear surface gradient `slope_deg_at(x, y)`) wired into single-stage touchdown event detection/refinement (`landingElevationRelM`, `landingTerrainSlopeDeg`) and `propagate_booster_trajectory`.
4. **Effective Rail Departure Length (`upperRailButtonOffsetM`):**
   - Computes effective rail guidance travel `L_eff = rail_length - upper_rail_button_offset_m` (fail-closed outside `[0, rail_length)`), emitting `effectiveRailLengthM` and evaluating `railExitVelocity` at first rotational freedom.
5. **Physical Fin-Strip Canted-Fin Roll Torque (`six_dof.rs`):**
   - Replaced the `2.1` placeholder body-radius driving torque (`q·S·r_body·sin(δ)·4`, which gave `~2.07 rad/s` on Estes Alpha at `1.5°` cant) with strip-integrated fin-lift roll forcing `q · sin(δ) · ∑(2 · cna_i · r_i)` paired consistently with fin-strip roll damping `C_l_p = ∑(2 · cna_i · r_i²)`, reproducing physical fin-helix equilibrium `p_eq = V · sin(δ) / r_eff` (`~66.8 rad/s` peak on Estes Alpha at `1.5°` cant).
6. **Per-Stage Nozzle Back-Pressure & Optional High-Altitude Geodetic Terms (`six_dof.rs`, `commands.rs`):**
   - Extended existing `ThrustPressureTerm` to optional per-stage `nozzleExitDiameter` + static-test reference pressure `thrustReferencePressurePa` (default `101325 Pa`, disabled when absent).
   - Added opt-in `enableGeodeticHighAlt` (inverse-square gravity `g(h)`) and `launchLatitudeDeg` (ENU Coriolis `-2(Ω × v)`), preserving default low-altitude runs bit-for-bit.

---

## 2. 56-Row Phase-Specific Recovery Audit (`2.1` → `2.2` Wave 1)

Executed `node scripts/run-recovery-audit.mjs --out docs/internal/2.2-validation/wave1-recovery-audit.json` on the exact pinned 56-row manifest (`wave2-recovery-audit.json` exclusions preserved verbatim).

| Stratum | `n` (airframes) | `2.1` Bias (`6471daa4`) | `2.2` Wave 1 Bias (`0e0472f1`) | `2.1` MAE | `2.2` Wave 1 MAE | Target / Status |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| **Dual-deploy clean drogue** | 17 (10) | `+6.08 m/s` (`+35.4%`) | **`−0.35 m/s`** (`+5.0%`) | `8.00 m/s` (`40.9%`) | **`4.79 m/s`** (`21.0%`) | Bias **PASS** (`±1.5 m/s`); MAE reduced **−40%** (residual scatter documented below) |
| **Small single-deploy clean main** | 25 (4) | `+0.65 m/s` | **`+0.65 m/s`** | `0.70 m/s` | **`0.70 m/s`** | **PASS** (`≤ 0.80 m/s`, bit-identical) |
| **All clean touchdowns** | 42 (13) | `+0.11 m/s` | **`+0.11 m/s`** | `1.05 m/s` | **`1.05 m/s`** | **PASS** (`≤ 1.15 m/s`, bit-identical) |
| **Collegiate dual-deploy main (raw `.ork`)** | 12 (8) | `−1.51 m/s` | **`−1.51 m/s`** | `2.49 m/s` | **`2.49 m/s`** | **Unchanged by design** (no silent `.ork` `Cd` rescaling; explicit basis UI/presets provided) |

### Airframe-Grouped Drogue Split (Equal Airframe Weight)

| Airframe Group | Airframes (Flights) | Mean Airframe Bias | Mean Airframe MAE |
| --- | --- | ---: | ---: |
| **DOFPro small-drogue reference** (`adventurer`, `ddvulcanite`) | 2 (6) | `+4.19 m/s` (was `+12.95 m/s`) | `4.19 m/s` (was `12.95 m/s`) |
| **Held-out collegiate HPR** (`B1`, `B3`, `B8`, `B9`, `B10`, `B23`, `B24`, `B27`) | 8 (11) | `−4.29 m/s` (was `+1.34 m/s`) | **`5.34 m/s`** (was `5.42 m/s`) |
| **All clean dual-deploy airframes** | 10 (17) | `−2.59 m/s` | `5.11 m/s` |

### Honest Assessment of Residual Gaps
- **Why drogue MAE is `4.79 m/s` (vs. `2.5 m/s` aspirational target) and collegiate raw-`.ork` main stays `−1.51 m/s`:**
  1. Several collegiate `.ork` files (`B27-BYU-FAR`, `B24-UTRGV-Itzamina`, `B9-Reserve`, `B10-NUSTARS`) pair laid-flat canopy diameters with vendor projected drag coefficients (`Cd = 2.2–2.59`), which already produced `−11.83 m/s` drogue error on `B27-BYU-FAR` even in `2.1` before adding airframe drag.
  2. Real flight-to-flight scatter on identical airframes is substantial (e.g., `B3-UND-SLI-2024` measured `30.34 m/s` on FS1 vs. `23.31 m/s` at Huntsville on the same `.ork` = `7.0 m/s` spread).
  3. Per `AUDIT-B1-descent-rate.md` and strict scientific honesty, Astraea **refuses** to silently alter raw `.ork` parachute entries to chase benchmark numbers. Users enter explicit `nominal-flat` vs. `projected-inflated` canopy conventions via `canopyPresets.ts`, and `Recovery` remains `Engineering model`.
  4. Enabling Knacke inflation (`--inflation`) leaves steady-state descent windows virtually unchanged (`< 0.01 m/s`) while physically smoothing the opening deceleration transient and estimating peak opening loads.

---

## 3. Zero-Regression Verification Summary

- `CARGO_BUILD_JOBS=2 cargo test --manifest-path crates/astraea-core/Cargo.toml`: **352 passed, 0 failed**
- `CARGO_BUILD_JOBS=2 cargo test --manifest-path crates/astraea-engine/Cargo.toml`: **183 passed, 0 failed** (including new `wave1_dto_wire_terrain_rail_button_geodetic_shock_and_booster_main_deploy`)
- `npx tsc --noEmit`: **Passed**
- `npx vitest run`: **278 files / 2,991 tests passed** (including `canopyPresets.test.ts`, tightened `sixDofDampingCrossCheck.test.ts`, and `provenanceAudit.test.ts`)
- `corepack pnpm validate:mini-dx3` & `corepack pnpm validate:round2`: **Passed**
- `corepack pnpm benchmark:arcas`: **Passed** (exact `11.505339%` CA MAE, `3.614862 pp` CP MAE)
- `node scripts/run-development-benchmark.mjs --data-root /home/ak/rocketry-data/bench-root` & `run-programme-benchmark.mjs`: **0.0 m apogee drift** on single-deploy and ascent baselines
- `node scripts/browser-smoke.mjs` & `node scripts/evidence-sync.mjs`: **Passed**
