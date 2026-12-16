# Astraea 2.1 — Wave 2 Phase-Specific Recovery Descent & GPS Drift / Monte Carlo Audit

**Date:** 2026-12-16  
**Engine WASM binary:** `src/engine/astraea_engine.wasm`  
**Exact WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`  
**Scripts:** `scripts/run-recovery-audit.mjs`, `scripts/run-gps-drift-benchmark.mjs`  
**Automated regression test:** `src/validation/recovery/recovery-benchmark.test.ts`

---

## 1. Executive Summary & Provenance Decisions

| Subsystem | Provenance Tier Before | Provenance Tier After | Decision Basis |
| --- | --- | --- | --- |
| **Recovery descent & touchdown (`Recovery.tsx`)** | `Engineering model` | **`Engineering model`** (unchanged) | Clean single-deploy small canopies are tight (`0.65 m/s` MAE across 25 flights / 4 airframes), but dual-deploy drogues run systematically fast (`+5.89 m/s` bias, `39.9%` MAE across 17 flights / 10 airframes due to omitted tumbling airframe crossflow drag) and large collegiate dual-deploy mains run slow (`−1.48 m/s` bias, `2.45 m/s` MAE across 12 flights / 8 airframes due to canopy `Cd` convention / oscillation). |
| **Monte Carlo landing dispersion (`Flight.tsx`)** | `Engineering model` | **`Engineering model`** (unchanged) | Paired against 9 real GPS landing tracks (7 airframes, 6 US launch sites) with NOAA/IEM RAOB upper-air soundings (`N = 100` runs/ensemble), default and recommended engineering sigmas achieved **0/9** 90% ring containment (widened synoptic sigmas achieved **3/9** R90, **5/9** R99). Both 140–260 km synoptic sounding separation and drogue fast-descent bias drive landing error. |

---

## 2. Production Bug Fixed in Wave 2 (`src/formats/orkParser.ts`)

During the Wave 2 dual-deploy audit, `ClassAdventurer.ork` and `DDVulcanite.ork` revealed a real OpenRocket import bug:

- **Root cause:** In `src/formats/orkParser.ts`, when any component declared `<overridecg>`, post-traversal line 1428 replaced `components[groupStart]` with a shallow copy `{ ...components[groupStart], cgOverride: ownCg }`. The `parsedChutes` array held references to the original `ParachuteComponent` object pushed earlier, so post-traversal `deployRole = 'drogue' | 'main'` mutations were applied to a detached object and silently discarded.
- **Impact:** In `ClassAdventurer.ork` (forward-listed 45-inch altitude-deployed main + aft-listed 12-inch apogee-deployed drogue, both carrying `<overridecg>0.0</overridecg>`), both chutes lost `deployRole`, causing `resolveRecoveryChutes` to fall back to list order and **swap main and drogue** (descending at `8.2 m/s` on the 45-inch main from apogee and `25.8 m/s` on the 12-inch drogue below `200 m`). In `DDVulcanite.ork`, the main chute lost `deployRole`.
- **Fix:** Mutate `components[groupStart].cgOverride = ownCg` in place so `parsedChutes` (and all post-traversal references) remain attached to the live component object.
- **Verification:** Added regression unit test in `src/formats/orkParser.test.ts` and end-to-end 6-DOF phase-separation test in `src/validation/recovery/recovery-benchmark.test.ts`. After the fix, `ClassAdventurer` (5 flights) transitions cleanly from drogue to `7.36–7.63 m/s` main descent (measured `4.31–6.42 m/s`, touchdown `7.34–7.60 m/s` vs measured `5.42–7.10 m/s`).

---

## 3. Phase-Specific Recovery Descent Audit (DOFPro + B1–B27)

Reproduced with:
```bash
node scripts/run-recovery-audit.mjs --out /tmp/recovery-audit-final.json
```

All flights were evaluated on the single shipped 2.1 WASM binary (`6471daa4…`) with vertical OLS descent rate (`-dz/dt`) compared apples-to-apples against vertical telemetry `-dz/dt` separately for **drogue**, **main**, and **touchdown (`5–55 m` AGL)**.

### 3.1 Stratified Summary

| Stratum | Flights | Airframes | Bias (Pred − Meas) | MAE (m/s) | RMSE (m/s) | Rel. Bias | Rel. MAE | Within ±20% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Single-deploy clean (small nylon/plastic, `D=0.30–0.46 m`) — Main** | 25 | 4 | **+0.56 m/s** | **0.65** | 0.73 | +10.9% | **12.0%** | 22 / 25 |
| **Single-deploy clean — Touchdown (`5–55 m`)** | 25 | 4 | **+0.61 m/s** | **0.62** | 0.72 | +11.5% | **11.5%** | 23 / 25 |
| **Dual-deploy clean — Drogue** | 17 | 10 | **+5.89 m/s** | **7.81** | 9.17 | +34.5% | **39.9%** | 5 / 17 |
| **Dual-deploy `Adventurer` (`D=1.14 m`, `Cd=0.75`) — Main** | 5 | 1 | **+1.65 m/s** | **1.65** | 1.84 | +31.3% | **31.3%** | 2 / 5 |
| **Dual-deploy Collegiate (`B1–B27`, `D=1.68–4.57 m`) — Main** | 12 | 8 | **−1.48 m/s** | **2.45** | 2.65 | −13.3% | **36.8%** | 2 / 12 |
| **Dual-deploy Collegiate (`B1–B27`) — Touchdown** | 12 | 8 | **−1.39 m/s** | **1.91** | 2.32 | −15.1% | **26.9%** | 4 / 12 |
| **All nominal flights combined — Touchdown** | 42 | 13 | **+0.11 m/s** | **1.06** | 1.44 | +5.0% | **17.1%** | 30 / 42 |

**Disclosed off-nominal / excluded flights (not averaged into clean strata):**
- **5 tangled/partially inflated single-deploy DOFPro flights** (`g69n-30JUN2017-5` at `16.82 m/s`, `topshot-e12-2` at `10.49 m/s`, `emerald-D13-10W-1` at `10.37 m/s`, `emerald-QC6-5-1` at `9.75 m/s`, `emerald-QC6-5-3` at `9.50 m/s` — all ~2× nominal single-deploy descent rate).
- **2 `vulcanite-std` flights** (`u-vulcanite-j270w`, `u-vulcanite-h128w`) where the archived `.ork` carries an `18 in` chute (`11.6–12.5 m/s` predicted vs `7.0–7.4 m/s` measured).
- **1 early-main-at-apogee flight** (`B1-FS2`, descended at `5.1–5.7 m/s` continuously from apogee; excluded from drogue stratum, retained in main).
- **2 no-main / ballistic logs** (`B2-Hyperion-II` at `35.96 m/s`, `B23-ITBA-Aconcagua` at `32.10 m/s` in the main window) and **1 drogueless `.ork` mid-flight** (`B11-RIT-OTIS` at `31.69 m/s` before main deploy, `7.00 vs 6.90 m/s` at touchdown).

### 3.2 Physical Diagnosis of Both Systematic Biases

1. **Why dual-deploy drogues run systematically fast (`+5.89 m/s` bias, up to `+14.3 m/s` on small drogues):**
   - In `crates/astraea-core/src/six_dof.rs`, `live_canopy` replaces airframe drag completely with `q_inf * Cd_chute * A_chute`. For small drogues (`Adventurer` 12" `CdA = 0.055 m²`, `DDVulcanite` 9" `CdA = 0.031 m²`, `B1`/`B3` 28" `CdA = 0.318 m²`), the separated tumbling body tubes and fins add substantial crossflow drag (`L · D ≈ 0.06–0.55 m²`).
   - Adding a first-principles tumbling-airframe crossflow drag estimate (`Cd_tumble ≈ 0.30–0.50 × L · D`) in offline analysis cuts drogue relative MAE across 13 representative airframes from `29.0% → 18.0%` and raises ±20% agreement from `5/13 → 8/13`. Because modifying `six_dof.rs` canopy drag alters the shipped WASM binary and existing analytical terminal-velocity parity contracts, we keep the pure-canopy `six_dof.rs` contract intact in Wave 2 and disclose the drogue airframe-drag omission explicitly.
2. **Why large collegiate dual-deploy mains (`B1`, `B3`, `B4`, `B9`, `B24`) run slow (`−1.48 m/s` bias) while small single-deploy chutes run slightly fast (`+0.56 m/s`):**
   - **Opposite signs prove no single global multiplier fixes recovery:** Small flat nylon/plastic canopies (`D = 0.30–1.14 m`, `Cd = 0.75–0.80`) achieve effective `Cd_eff / Cd_ork ≈ 1.1–1.5` (slightly slower than predicted → Astraea is conservative on touchdown speed).
   - Large collegiate canopies exhibit **two input-convention / canopy-physics gaps**:
     - **Toroidal / Iris Ultra convention mismatch (`B9-Reserve` `Cd = 2.59`, `B24-UTRGV` `Cd = 2.20`):** Entering projected-diameter manufacturer `Cd` against nominal flat diameter overstates `Cd · A` by `~2×` (`Cd_eff / Cd_ork = 0.36–0.47`), producing `−2.2 to −3.5 m/s` slow bias. When the diameter matches the manufacturer's rating convention (`B10-Midland` `5.20 vs 5.21 m/s`, `B11-OTIS` touchdown `7.00 vs 6.90 m/s`), agreement is within `0.1 m/s`.
     - **Large flat/spilled NASA SLI canopies (`B1`, `B3`, `B4`):** Canopy porosity, shroud-line angle, and pendulum swing reduce effective `Cd` to `~0.45–0.65×` nominal (`−1.0 to −4.1 m/s` slow bias).

---

## 4. Real GPS Landing Drift & Monte Carlo Containment (`N = 100` runs/ensemble)

Reproduced with:
```bash
node scripts/run-gps-drift-benchmark.mjs --n-runs 100 --out /tmp/gps-drift-benchmark.json
```

Nine complete launch-to-touchdown GPS tracks (7 airframes, 6 US launch sites) were paired with time-interpolated NOAA/IEM RAOB upper-air radiosonde wind profiles (`windTable`, 12 altitude levels from pad ASL to `14 km` ASL) and evaluated on `6471daa4…` under three seeded (`20260927`, `per-run-v2`) Monte Carlo dispersion profiles:
- **Default UI:** `windAzimuthDegSigma = 10°`, `railAngleDegSigma = 1°`, `impulsePctSigma = 5%`
- **Recommended Engineering (`RECOMMENDED_ENGINEERING_SIGMAS`):** Default + `windSpeedPctSigma = 20%`, `dragPctSigma = 5%`, `dryMassPctSigma = 2%`, `chuteCdPctSigma = 10%`, `mainDeployAltSigmaM = 15 m`, `drogueDelaySigmaS = 1 s`
- **Synoptic-Distance Widened:** Recommended with `windAzimuthDegSigma = 25°`, `windSpeedPctSigma = 30%`, `chuteCdPctSigma = 25%`

| Flight | Site & RAOB Station (Distance) | Meas. Drift | Nom. Pred. | Vector Err | Bearing Err | Default R90 | Rec. Eng. R90 | Synoptic R90 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `Adventurer-J510W` | Lucerne, CA · `KVEF` (185 km) | 146 m | 504 m | 589 m | 119° | 243 m (OUT) | 281 m (OUT) | 409 m (in 99%) |
| `Adventurer-J530` | Lucerne, CA · `KVEF` (185 km) | 20 m | 420 m | 401 m | 20° | 220 m (OUT) | 273 m (OUT) | **375 m (IN 90%)** |
| `DDVulcanite-J270` | Lucerne, CA · `KVEF` (185 km) | 515 m | 50 m | 475 m | 33° | 102 m (OUT) | 124 m (OUT) | 189 m (OUT) |
| `MiniDX3-G77R` | Lucerne, CA · `KVEF` (185 km) | 332 m | 688 m | 1,020 m | 180° | 203 m (OUT) | 304 m (OUT) | 458 m (OUT) |
| `B10-NUSTARS-FT1` | Three Oaks, MI · `KDTX` (260 km) | 1,942 m | 1,106 m | 856 m | **7°** | 392 m (OUT) | 547 m (OUT) | **1,000 m (IN 90%)** |
| `B10-NUSTARS-Midland` | Midland, TX · `KMAF` (150 km, Δt = 6 min) | 694 m | 313 m | 381 m | **2°** | N/A* | 270 m (OUT) | 355 m (OUT) |
| `B9-Reserve-FS3` | Monterey, VA · `KRNK` (140 km) | 412 m | 396 m | 454 m | 68° | 182 m (OUT) | 273 m (OUT) | **430 m (IN 90%)** |
| `B24-UTRGV-Itzamina` | Seymour, TX · `KFWD` (195 km) | 2,652 m | 1,018 m | 2,375 m | 63° | N/A* | 269 m (OUT) | 448 m (OUT) |
| `B27-BYU-FAR` | FAR Mojave, CA · `KVEF` (245 km) | 770 m | 2,239 m | 2,757 m | 125° | 942 m (OUT) | 1,276 m (OUT) | 2,315 m (in 99%) |

*\*Strict classified-ledger disclosure:* Under Default sigmas, `B10-NUSTARS-Midland` and `B24-UTRGV-Itzamina` classified `100/100` runs as `unsupportedNominalTouchdown` (exceeding the 15° AoA envelope at rail exit under strong surface winds), so Astraea's fail-closed dispersion statistics withheld the footprint (`0` supported runs). Under Recommended sigmas (`±20%` wind speed), `17/100` (`B10-Midland`) and `10/100` (`B24-UTRGV`) stayed within the AoA envelope.

### 4.1 Containment Summary & Key Takeaways

- **Nominal drift:** median vector error **589 m** (mean **1,034 m**), median bearing error **63°**.
- **Containment across 9 GPS flights:**
  - Default UI sigmas: **0/9** in R50, **0/9** in R90, **0/9** in R99 (median R90 `243 m`).
  - Recommended engineering sigmas: **0/9** in R50, **0/9** in R90, **0/9** in R99 (median R90 `273 m` vs median distance from mean `574 m`).
  - Synoptic-distance widened sigmas (`25°` az, `30%` wind speed, `25%` chute Cd): **0/9** in R50, **3/9 (33%)** in R90, **5/9 (56%)** in R99 (median R90 `430 m`).
- **Two clear drivers:**
  1. **Synoptic RAOB spatial separation (`140–260 km`):** Local valley/desert boundary-layer flows (Lucerne Dry Lake vs Las Vegas `KVEF`, FAR Mojave vs `KVEF`) diverge by `60°–180°` from distant radiosonde stations. When synoptic flow is uniform (`B10-NUSTARS-FT1` `7°`, `B10-NUSTARS-Midland` `2°` at Δt = 6 min), bearing accuracy is excellent.
  2. **Drogue descent-rate fast bias:** On the two wind-aligned flights (`B10-FT1` and `B10-Midland`), Astraea predicted the right direction (`7°` and `2°`) but under-predicted drift distance by `43–55%` (`1,106 vs 1,942 m` and `313 vs 694 m`) directly in line with its `+30–35%` fast drogue descent rate compressing time aloft under drogue.
- **Conclusion:** `Monte Carlo` dispersion remains **`Engineering model`** — it faithfully quantifies sensitivity to the declared input sigmas, not calibrated real-world landing probability without local on-site wind soundings and validated drogue/airframe drag.
