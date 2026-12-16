# Wave 3 — Multi-Class Validation Expansion (`B28–B31` Pre-Sealed Blind + Retrospective RocketPy + `B26` LPR Diagnosis)

- **Shipped WASM binary:** `src/engine/astraea_engine.wasm`
- **WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`
- **Date:** 2026-12-16
- **UI Tier / Exclusion Disposition:** **No class exclusions lifted.** None of the six out-of-scope classes reaches the pre-registered `n >= 3` qualifying unseen blind vehicles within `±10 %`. All exclusions in `src/console/data/expectedError.ts` and `src/evidence/validationScope.ts` remain intact.

---

## 1. Pre-Sealed Blind Cohorts `B28–B31` (Unseen Public GitHub Archives)

### Custody & Pre-Unseal Freeze Protocol

Two independent blind cohorts were harvested, sealed (`chmod 0400`) with SHA-256 digests prior to reading any outcome bytes, predicted on the frozen 2.1 WASM binary (`6471daa4…`), and committed to git **before** unsealing:

1. **`B28–B30`** — frozen in commit `809a82d` (`B28-B30-SEALED-MANIFEST.json`, `B28-B30-PREDICTIONS.json`, `scripts/blind-cohort/score-b28-b30.mjs`).
   - *Scorer note:* One mechanical V8 argument-stack fix (`Math.max(...arr)` → `maxOf(arr)` loop) was applied to `score-b28-b30.mjs` after unsealing because `Cernier_RSC_pressure_1.csv` contains 1.19M rows; no extraction logic, thresholds, or predictions were changed.
2. **`B31`** — frozen in commit `e9a8830` (`B31-SEALED-MANIFEST.json`, `B31-PREDICTIONS.json`, `scripts/blind-cohort/score-b31.mjs`).

All SHA-256 digests verified (`custodyVerified: true`) in both verbatim score artifacts (`B28-B30-SCORES.json` and `B31-SCORES.json`).

### Verbatim vs. Audited Blind Outcomes

| Cohort ID | Vehicle / Source | Target Class | Frozen Pred (m) | Pred Mach | Verbatim Scorer Meas (m) | Verbatim Error | Audited Meas (m) & Disposition |
|---|---|---|---:|---:|---:|---:|---|
| **`B28-SpaceTeam-uHoubolt`** | `SpaceTeam/uHoubolt` (EuRoC 2022, `Amalia 8s` Ethanol/N2O + freeform fins + boattail) | Liquid motor + Track 3 freeform fins | **2,165.5** | 0.69 | **2,209.2** (`SRAD_rcu_export.csv`) | **−1.98 % (PASS)** | **QUALIFYING PASS.** Smooth pre-ejection baro plateau at `t = 50.5 s` is **2,173.0 m** (**−0.34 %**); `2,209.2 m` is a 0.3 s drogue-ejection pressure transient at `t = 53.02 s`; lagged GPS peak is `2,252 m` AGL (`−3.84 %`). All three readings pass within ±4 %. |
| `B29-EPFL-Hermes2` | `EPFLRocketTeam/SupersonicTestRocket` (`AeroTech I600R`, Cernier) | Supersonic freeform + boattail | 1,632.3 | 1.34 | UNSCORABLE | — | **EXCLUDED (`no-flight-in-sealed-log`).** `Cernier_RSC_pressure_1.csv` (`pressure (PSI)`) is a 658 s bench/ground trace at `13.593 PSI` (`0.34 m` AGL median over 0.5 s window); `Cernier_out_0.csv` has 1 row. |
| `B30a-UNHSEDS-Aether3` | `Maeswoon/UNHSEDS` (`Cesaroni G125-RL → 1.0 s → G54-RL`) | Two-stage | 1,118.5 | 0.45 | 1,256.3 | −10.97 % | **EXCLUDED (`simulation-export-not-flight-telemetry`).** Unsealed `Aether3opendata.csv` is an OpenRocket simulation export (`dt = 0.01 s`, `alt(0.01) = 4.2691e-4 m`, smooth two-burn curve to `1,256.3 m` at `t = 16.0 s`), not real flight altimeter telemetry. |
| `B30b-UNHSEDS-Aether4` | `Maeswoon/UNHSEDS` (`Cesaroni G125-RL → 1.0 s → G54-RL`) | Two-stage | 1,287.2 | 0.54 | 289.7 | +344.25 % | **EXCLUDED (`single-burn-flight-no-stage2-ignition`).** Real TeleMetrum log shows a single 1.4 s boost to `72.6 m/s` and apogee `290.24 m` at `t = 8.59 s` with zero Stage 2 ignition. |
| `B31-Procyon-Relapse` | `prs2026/Procyon` (`L1553ChBNC → 4.0 s → L1081`, FAR) | Two-stage + high-Mach (`M 3.58`) | 13,686.6 | 3.58 | UNSCORABLE (Blue Raven serial text) | — | **EXCLUDED (`single-burn-flight / motor-config-mismatch`).** Audited Featherweight Blue Raven `LOG_LOW` (`Bo2` in `2 Pa` units + inertial `Px` in ft) records a Nov 2024 single-burn flight (`3.0 s` burn, peak `631 m/s ≈ M 1.88`, `5,870 m` baro / `5,901 m` inertial at `t = 28.2 s`), not the Jan 2026 two-stage `L1553 + L1081` flight. |

**Qualifying blind tally (`B28–B31`):** **1 qualifying unseen flight (`B28-SpaceTeam-uHoubolt`), 1/1 PASS (`−1.98 %` verbatim / `−0.34 %` audited smooth baro)**; 4 exclusions transparently reported with verbatim logs preserved.

### Production Bug Found & Fixed During `B31` Preparation

While building `B31-Procyon-Relapse` (`relapse.ork`), `src/application/staging.ts` (`buildFlightStages` → `tubeOf(k)`) ignored explicit `isMotorMount: true` body tubes and unconditionally bound each stage's motor to its aftmost body tube. On rockets with a short slip-on fin-can sleeve aft of the main carbon motor tube (`0.203 m` fin can aft of a `0.552 m` motor tube), this caused `prepareVehicle` to reject valid multi-stage assemblies for insufficient motor retention overlap (`< 50 %`).

- **Fix:** `tubeOf(k)` in `src/application/staging.ts` now prefers an explicit `isMotorMount: true` body tube within stage `k` before falling back to the aftmost body tube.
- **Regression tests:** `src/application/staging.test.ts` (10/10 passing) and `src/validation/wave3-multiclass.test.ts` (3/3 passing on shipped WASM).

---

## 2. Retrospective Multi-Class Benchmark (Exposed RocketPy Corpus — NOT Blind)

Executed on the same shipped 2.1 WASM binary (`6471daa4…`) via `scripts/run-wave3-rocketpy-retro.mjs` → `docs/internal/2.1-validation/wave3-rocketpy-retro.json`. Because these RocketPy examples are publicly exposed reference notebooks on disk, they are **retrospective benchmarks only** and do not count as unseen blind trials.

| Vehicle (Source) | Class | Mode | Measured Apogee (m) | Predicted Apogee (m) | Error | Peak Mach | Notes |
|---|---|---|---:|---:|---:|---:|---|
| **`Camões`** (IST / EuRoC 2023) | Active airbrakes | Closed baseline | 3,016.0 | 4,083.0 | +35.38 % | 1.00 | Airbrakes locked closed |
| **`Camões`** (IST / EuRoC 2023) | Active airbrakes | **Recorded `actuation.csv` replay** | 3,016.0 | **2,947.2** | **−2.28 %** | 0.96 | `overrideAirframeDrag = true` with team CFD `Cd(level, M)` table |
| **`Camões`** (IST / EuRoC 2023) | Active airbrakes | **Closed-loop `3,000 m` controller** | 3,016.0 | **3,075.3** | **+1.97 %** | 1.00 | Astraea built-in apogee-targeting airbrake controller (`bandM = 150`) |
| **`Hedy`** (EuRoC 2025) | Liquid (Ethanol/LOX) + freeform fins | Built-up + Track 3 freeform | 5,231.5 | **5,516.9** | **+5.45 %** | 1.11 | Transonic liquid flight exercising Track 3 strip-integrated freeform fins |
| **`Halcyon`** (EuRoC 2023) | Hybrid (N2O/Paraffin) | Built-up drag | 3,470.8 | **3,866.1** | **+11.39 %** | 0.85 | Subsonic hybrid; zero-endpoint thrust-curve continuity preserved |
| **`NDRT_2020`** (Notre Dame) | Stepped body (`203 → 155 mm` reducer) | Built-up drag | 1,320.4 | **1,593.6** | **+20.70 %** | 0.54 | Steep subsonic reducer (`L/ΔD = 2.65`); reinforces Wave 4 SU2 steep-boattail separation target |

- **Verified simulation-only RocketPy examples (no real flight altimeter logs on disk):** `Defiance Mk. IV` and `Berkeley` contain simulation-only notebooks with no measured flight telemetry.

---

## 3. Low-Power Black Powder (`B26-GreenEggs`) Root-Cause Diagnosis

`B26-GreenEggs` (Estes C11-3, `45.6 mm` diameter, `M = 0.13`, `114.6 m` audited apogee) scored `−17.3 %` on 0.16.1 and `−17.1 %` (`95.0–98.1 m`) on the unified 2.1 binary (`6471daa4…`). Sensitivity sweeps on `6471daa4…` decomposed the deficit:

1. **RASAero launch-lug drag (`crates/astraea-core/src/calibrated/drag_subsonic.rs:118`):** the `5.75 * solid_area` empirical lug term adds `ΔCd = +0.092` on a `45.6 mm` body tube. Removing the lug raises predicted apogee by **`+4.5 %`** (`98.13 m → 102.59 m`), matching OpenRocket's own simulation (`101.3 m`, `−11.6 %` vs `114.6 m`).
2. **Surface roughness (`60 µm → 0 µm`):** **`0.00 m`** change at `M = 0.13` (smooth-plate / laminar-transition dominated, not roughness-dominated).
3. **Remaining `~11–12 %` shortfall:** shared identically by OpenRocket and consistent with Estes C11 black-powder total-impulse lot scatter and low-Reynolds-number laminar fin boundary layers. Because no clean unseen paired public LPR `.ork` + motor + altimeter flight logs were found on GitHub (public Estes `.ork` files are predominantly OpenRocket example fixtures without flight logs), no drag parameter was tuned to a single flight (`B26`), and LPR black-powder remains out of scope.

---

## 4. Class-by-Class Gap Summary & Gate Decisions

| Wave 3 Class | Qualifying Blind (`B28–B31`) | Retrospective | Public GitHub Search Finding | Exclusion Status |
|---|---|---|---|---|
| **Freeform fins & unusual geometry** | `1/1` PASS (`B28`: `−1.98 %` / `−0.34 %`) | `Hedy` (`+5.45 %`), `NDRT_2020` (`+20.70 %`, steep reducer) | No paired public `.ork` + flight log for canards | **Keep exclusions** (`n = 1` blind; steep reducers tracked in Wave 4) |
| **Low-power black powder (LPR)** | `0` new (`B26` regression `−17.1 %` diagnosed) | — | Public Estes/TARC repos lacked unambiguously paired `.ork` + motor + altimeter logs | **Keep out-of-scope** |
| **Two-stage rockets** | `0` qualifying (`B30a` sim export, `B30b`/`B31` single-burn) | — | Fixed `staging.ts` upstream `isMotorMount` bug; real dual-burn public `.ork` + altimeter pairs remain scarce | **Keep exclusion** |
| **Active airbrakes** | `0` blind | `Camões` (`−2.28 %` replay, `+1.97 %` closed-loop) | `EPFLRocketTeam/BellaLui` lacks paired `.ork` + motor file | **Keep exclusion** |
| **Motor clusters** | `0` blind | — | Zero paired public cluster `.ork` + real flight altimeter logs found on GitHub | **Keep exclusion** |
| **High-Mach (`M 1.8–4.0+`) & Hybrid / Liquid** | `1/1` liquid PASS (`B28`, `M 0.69`); `B29` bench log; `B31` single-burn | `Hedy` liquid (`+5.45 %`, `M 1.11`), `Halcyon` hybrid (`+11.39 %`, `M 0.85`) | `Defiance`/`Berkeley` simulation-only; high-Mach (`M > 2.5`) flight telemetry paired with verified `.ork` + motor curves remains scarce | **Keep exclusions & `M 2.50` ceiling** |
