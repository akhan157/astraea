# Wave 3 — Multi-Class Validation Expansion (`B28–B31` Pre-Sealed Blind + Retrospective RocketPy + `B26` LPR Diagnosis)

- **Shipped WASM binary:** `src/engine/astraea_engine.wasm`
- **WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`
- **Date:** 2026-12-16
- **UI Tier / Exclusion Disposition:** **No class exclusions lifted.** None of the six out-of-scope classes reaches the pre-registered `n >= 3` qualifying unseen blind vehicles within `±10 %`. All exclusions in `src/console/data/expectedError.ts` and `src/evidence/validationScope.ts` remain intact.

---

## 1. Pre-Sealed Blind Cohorts `B28–B31` (Unseen Public GitHub Archives)

### Custody & Pre-Unseal Freeze Protocol

Two independent blind cohorts were harvested, sealed (`chmod 0400`) with SHA-256 digests prior to reading any outcome bytes, predicted on the frozen 2.1 WASM binary (`6471daa4…`), and committed to git **before** unsealing (automated local self-custody):

1. **`B28–B30`** — frozen in commit `809a82d` (`B28-B30-SEALED-MANIFEST.json`, `B28-B30-PREDICTIONS.json`, `scripts/blind-cohort/score-b28-b30.mjs`).
   - *Scorer note:* One mechanical V8 argument-stack fix (`Math.max(...arr)` → `maxOf(arr)` loop) was applied to `score-b28-b30.mjs` after unsealing because `Cernier_RSC_pressure_1.csv` contains 1.19M rows; no extraction logic, thresholds, or predictions were changed.
2. **`B31`** — frozen in commit `e9a8830` (`B31-SEALED-MANIFEST.json`, `B31-PREDICTIONS.json`, `scripts/blind-cohort/score-b31.mjs`).
   - *Provenance supplement:* The two SRAD motor files consumed by `predict-b31.mjs` (`rocketpy/simulations/L1081SomeKindaPropellent.eng` and `rocketpy/simulations/L1553chasebismuth.eng` from pinned commit `ce3d9233a44a`) were omitted from the original `B31-SEALED-MANIFEST.json`; the frozen manifest is preserved untouched and their exact commit paths, byte lengths, and SHA-256 hashes are recorded in [`B31-PROVENANCE-SUPPLEMENT.json`](B31-PROVENANCE-SUPPLEMENT.json).

All SHA-256 digests verified (`custodyVerified: true`) in both verbatim score artifacts (`B28-B30-SCORES.json` and `B31-SCORES.json`).

### Verbatim vs. Audited Blind Outcomes

| Cohort ID | Vehicle / Source | Target Class | Frozen Pred (m) | Pred Mach | Verbatim Scorer Meas (m) | Verbatim Error | Audited Meas (m) & Disposition |
|---|---|---|---:|---:|---:|---:|---|
| **`B28-SpaceTeam-uHoubolt`** | `SpaceTeam/uHoubolt` (EuRoC 2022, `Amalia 8s` Ethanol/N2O + freeform fins + boattail) | Liquid motor + Track 3 freeform fins | **2,165.5** | 0.69 | **2,209.2** (`SRAD_rcu_export.csv`) | **−1.98 % (PASS)** | **QUALIFYING PASS.** Smooth pre-ejection baro plateau at `t = 50.34 s` is **2,173.4 m** (**−0.36 %**); `2,209.2 m` at `t = 53.02 s` is a 0.3 s drogue-ejection pressure transient; raw peak `gps_altitude` at `t = 58.0 s` is `2,248.0 m` (`−3.67 %`, pre-launch ground reading is `-1` no-fix). The `.ork` `<freeformfinset>` is a genuine boattail-mounted fin polygon (`span = 0.192 m`, tip chord `0.080 m` from `x = -0.140` to `-0.060 m`, width `0.20 m` at `y = 0.004–0.030 m`) whose narrow `y = 0` attachment tab (`0.00026 m`) produces the `root 0.0003 m` summary line while Track 3 strip integration captures the full `0.192 m`-span planform. |
| `B29-EPFL-Hermes2` | `EPFLRocketTeam/SupersonicTestRocket` (`AeroTech I600R`, Cernier) | Supersonic freeform + boattail | 1,632.3 | 1.34 | UNSCORABLE | — | **EXCLUDED (`no-flight-in-sealed-log`).** `Cernier_RSC_pressure_1.csv` (`pressure (PSI)`) contains no plausible ascent: using the median of the first 50 valid samples (`13.5931 PSI`, `ISA = 653.1 m`) as baseline, the 0.5 s median around the minimum valid pressure (`t = 554.24 s`, 9 samples) is `13.5926 PSI` (`0.34 m` AGL), with a transient pressure rise only in the final second; `Cernier_out_0.csv` has 1 row. |
| `B30a-UNHSEDS-Aether3` | `Maeswoon/UNHSEDS` (`Cesaroni G125-RL → 1.0 s → G54-RL`) | Two-stage | 1,118.5 | 0.45 | 1,256.3 | −10.97 % | **EXCLUDED (`simulation-export-not-flight-telemetry`).** Unsealed `Aether3opendata.csv` is an OpenRocket simulation export (`dt = 0.01 s`, `alt(0.01) = 4.2691e-4 m`, smooth two-burn curve to `1,256.3 m` at `t = 16.0 s`), not real flight altimeter telemetry. |
| `B30b-UNHSEDS-Aether4` | `Maeswoon/UNHSEDS` (`Cesaroni G125-RL → 1.0 s → G54-RL`) | Two-stage | 1,287.2 | 0.54 | 289.7 | +344.25 % | **EXCLUDED (`single-burn-flight-no-stage2-ignition`).** Real TeleMetrum log shows a single 1.4 s boost peaking at `76.28 m/s` (`accel_speed` / `baro_speed`) and apogee `290.24 m` at `t = 8.59 s` with zero Stage 2 ignition. |
| `B31-Procyon-Relapse` | `prs2026/Procyon` (`L1553ChBNC → 4.0 s → L1081`, FAR) | Two-stage + high-Mach (`M 3.58`) | 13,686.6 | 3.58 | UNSCORABLE (Blue Raven serial text) | — | **EXCLUDED (`single-burn-flight / motor-config-mismatch`).** Audited Featherweight Blue Raven `LOG_LOW` (`Bo2` in `2 Pa` units + inertial `Px` in ft) records a Nov 2024 single-burn flight (`3.0 s` burn, peak axial velocity `2,164 ft/s` ≈ `659.6 m/s`, `5,870 m` baro / `5,901 m` inertial at `t = 28.2 s`), not the Jan 2026 two-stage `L1553 + L1081` flight. |

**Qualifying blind tally (`B28–B31`):** **1 qualifying unseen flight (`B28-SpaceTeam-uHoubolt`), 1/1 PASS (`−1.98 %` verbatim / `−0.36 %` audited smooth baro)**; 4 exclusions transparently reported with verbatim logs preserved.

### Staging Motor-Mount Fix Triggered During `B31` Preparation

In the quarantined `relapse.ork` XML, both `<motormount>` tags were authored on the short aft fin-can sleeves (`0.203 m` and `0.127 m`). When `predict-b31.mjs` explicitly reassigned `isMotorMount: true` to the upstream carbon motor-case tubes (`0.552 m` and `0.737 m`), `src/application/staging.ts` (`buildFlightStages` → `tubeOf(k)`) previously ignored explicit `isMotorMount` flags and unconditionally forced each stage's motor onto its aftmost body tube.

- **Fix:** `tubeOf(k)` in `src/application/staging.ts` now prefers an explicit `isMotorMount: true` body tube within stage `k` (choosing the aftmost flagged tube if multiple are flagged) before falling back to the stage's aftmost body tube. Note that this honors already-designated body-tube mounts (`relapse.ork` itself still requires manual mount reassignment because its XML tags the short aft tubes, and `internal` innertube mounts remain outside `tubeOf`).
- **Regression tests:** `src/application/staging.test.ts` (10/10 passing, verifying upstream mount retention, exact unburned upper-stage motor dead-mass axial placement on the combined stack, and deterministic duplicate-mount resolution) and `src/validation/wave3-multiclass.test.ts` (3/3 passing on shipped WASM).

---

## 2. Retrospective Multi-Class Benchmark (Exposed RocketPy Corpus — NOT Blind)

Executed on the shipped 2.1 WASM binary (`6471daa4…`) via `scripts/run-wave3-rocketpy-retro.mjs` → `docs/internal/2.1-validation/wave3-rocketpy-retro.json`. All four vehicles come from publicly exposed RocketPy reference notebooks/tests already on disk (**retrospective only, NOT blind**), and all four runs use **constant surface-wind approximations** (`1.0–3.5 m/s`) rather than the notebooks' ERA5/reanalysis upper-air profiles.

| Vehicle (Source) | Class / Role | Mode | Measured Apogee (m) | Predicted Apogee (m) | Error | Peak Mach | Interpretation & Caveats |
|---|---|---|---:|---:|---:|---:|---|
| **`Halcyon`** (ASTG / EuRoC 2023) | Hybrid (N2O/Paraffin) | Built-up drag (`burn_time = 5.0 s`, rail `85°/90°`) | 3,470.8 | **3,575.1** | **+3.00 %** | 0.84 | Faithful notebook burn time (`5.0 s` cropped hotfire), fin station (`0.263 m` from tail), and `85°/90°` rail; lumped propellant mass omits oxidizer CG shift; constant `3.5 m/s` wind. |
| **`Hedy`** (TUST / EuRoC 2025) | Liquid (Ethanol/LOX) + Track 3 freeform fins | Built-up + freeform (`burn_time = 7.825 s`, `8.14 kg` prop) | 5,231.5 | **5,168.2** | **−1.21 %** | 1.13 | Faithful notebook `7.825 s` burn (after `1.4 s` holddown deduction), `0.561 m` LV-Haack nose, CG `1.894 m` from nose, 4× Track 3 strip-integrated freeform fins; constant `3.0 m/s` wind. |
| **`NDRT_2020`** (Notre Dame acceptance test) | Aft-boattail HPR (`203 mm` body + `203 → 155 mm` `0.127 m` aft boattail, `L/ΔD = 2.65`) | Built-up drag | 1,320.4 | **1,634.9** | **+23.83 %** | 0.54 | Faithful RocketPy acceptance geometry (`203 mm` uniform body, 3 fins ahead of aft boattail, `23.321 kg` liftoff, `L1395-P`); constant `1.0 m/s` wind vs ERA5 reanalysis (retrospective miss; wind and modeling differences prevent attributing the entire gap solely to boattail separation). Not a mid-body stepped rocket. |
| `Camões` (IST / EuRoC 2023) | **Active airbrakes integration check** | Closed baseline (Astraea built-up drag) | 3,016.0 | 4,081.3 | +35.32 % | 1.00 | Airbrakes locked closed; CG `1.1884 m` from nose. |
| `Camões` (IST / EuRoC 2023) | **Active airbrakes integration check** | Recorded `actuation.csv` replay (`0` for `t < 3.8 s`) | 3,016.0 | 3,080.5 | +2.14 % | 1.00 | **Integration/replay check only (not independent drag prediction):** `overrideAirframeDrag = true` uses the team's full-vehicle `drag_airbrakes.csv` (`Cd(0, 0.1) = 0.7692`), exercising mass, thrust, and schedule integration rather than Astraea's airframe drag. |
| `Camões` (IST / EuRoC 2023) | **Active airbrakes integration check** | Closed-loop `3,000 m` target controller | 3,016.0 | 3,074.5 | +1.94 % | 1.00 | **Controller integration check only (not predictive drag validation):** targeting `3,000 m` against a `3,016 m` flight with the team's drag table verifies closed-loop controller convergence, not predictive apogee accuracy. |

- **Verified simulation-only RocketPy examples (no real flight altimeter logs on disk):** `Defiance Mk. IV` and `Berkeley` contain simulation-only notebooks with no measured flight telemetry.

---

## 3. Low-Power Black Powder (`B26-GreenEggs`) Root-Cause Diagnosis

`B26-GreenEggs` (**Estes C11-5** per `docs/internal/collegiate-1.0/B23-B26-PREDICTIONS.json:242`, `45.6 mm` diameter, `M = 0.13`, `114.55 m` audited apogee) scored `−17.31 %` on 0.16.1 and **`−17.06 %`** (`95.01 m`) in the Wave 1 unified 2.1 replay (`docs/internal/2.1-validation/wave1-b1-b27-replay.json:725-741`). An exploratory sensitivity sweep on `6471daa4…` (at standard-atmosphere sea-level settings where the baseline prediction is `98.13 m`, `−14.34 %` vs `114.55 m`) decomposed the drag terms:

1. **RASAero launch-lug drag (`crates/astraea-core/src/calibrated/drag_subsonic.rs:118`):** the `5.75 * solid_area` empirical lug term adds `ΔCd = +0.092` on a `45.6 mm` body tube. Removing the lug raises the sensitivity prediction by **`+4.5 %`** (`98.13 m → 102.59 m`, `−14.34 % → −10.44 %`), close to OpenRocket's own simulation (`101.3 m`, `−11.6 %` vs `114.55 m`).
2. **Surface roughness (`60 µm → 0 µm`):** **`0.00 m`** change at `M = 0.13` (smooth-plate / laminar-transition dominated, not roughness-dominated).
3. **Remaining `~10–12 %` shortfall:** shared with OpenRocket and consistent with Estes C11 black-powder total-impulse lot scatter and low-Reynolds-number laminar fin boundary layers. Because no clean unseen paired public LPR `.ork` + motor + altimeter flight logs were found on GitHub (public Estes `.ork` files are predominantly OpenRocket example fixtures without flight logs), no drag parameter was tuned to a single flight (`B26`), and LPR black-powder remains out of scope.

---

## 4. Class-by-Class Gap Summary & Gate Decisions

| Wave 3 Class | Qualifying Blind (`B28–B31`) | Retrospective | Public GitHub Search Finding | Exclusion Status |
|---|---|---|---|---|
| **Freeform fins & unusual geometry** | `1/1` PASS (`B28`: `−1.98 %` / `−0.36 %`, boattail-mounted freeform polygon) | `Hedy` (`−1.21 %`, `M 1.13`); `NDRT_2020` (`+23.83 %`, aft boattail — not mid-body stepped) | No paired public `.ork` + flight log for canards or true mid-body stepped bodies | **Keep exclusions** (`n = 1` blind freeform; stepped bodies & canards remain `n = 0`) |
| **Low-power black powder (LPR)** | `0` new (`B26` `C11-5` regression `−17.06 %` diagnosed) | — | Public Estes/TARC repos lacked unambiguously paired `.ork` + motor + altimeter logs | **Keep out-of-scope** |
| **Two-stage rockets** | `0` qualifying (`B30a` sim export, `B30b`/`B31` single-burn) | — | Fixed `staging.ts` upstream `isMotorMount` binding; real dual-burn public `.ork` + altimeter pairs remain scarce | **Keep exclusion** |
| **Active airbrakes** | `0` blind | `Camões` integration/replay checks (`+2.14 %` replay, `+1.94 %` closed-loop on team drag table) | `EPFLRocketTeam/BellaLui` lacks paired `.ork` + motor file | **Keep exclusion** (requires blind flights with synchronized deployment & Astraea drag) |
| **Motor clusters** | `0` blind | — | Zero paired public cluster `.ork` + real flight altimeter logs found on GitHub | **Keep exclusion** |
| **High-Mach (`M 1.8–4.0+`) & Hybrid / Liquid** | `1/1` liquid PASS (`B28`, `M 0.69`); `B29` bench log; `B31` single-burn | `Hedy` liquid (`−1.21 %`, `M 1.13`), `Halcyon` hybrid (`+3.00 %`, `M 0.84`) | `Defiance`/`Berkeley` simulation-only; high-Mach (`M > 2.5`) flight telemetry paired with verified `.ork` + motor curves remains scarce | **Keep exclusions & `M 2.50` ceiling** |
