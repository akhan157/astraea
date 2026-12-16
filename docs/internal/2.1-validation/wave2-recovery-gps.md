# Astraea 2.1 — Wave 2 Phase-Specific Recovery Descent & GPS Drift / Monte Carlo Audit

**Date:** 2026-12-16  
**Engine WASM binary:** `src/engine/astraea_engine.wasm`  
**Exact WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`  
**Scripts & committed artifacts:** `scripts/run-recovery-audit.mjs` → `wave2-recovery-audit.json`; `scripts/run-gps-drift-benchmark.mjs` → `wave2-gps-drift-benchmark.json`  
**Automated regression test:** `src/validation/recovery/recovery-benchmark.test.ts`

---

## 1. Executive Summary & Provenance Decisions

| Subsystem | Provenance Tier Before | Provenance Tier After | Decision Basis |
| --- | --- | --- | --- |
| **Recovery descent & touchdown (`Recovery.tsx`)** | `Engineering model` | **`Engineering model`** (unchanged) | Clean single-deploy small canopies are tight (`0.70 m/s` MAE across 25 flights / 4 airframes), but dual-deploy drogues run systematically fast (`+6.08 m/s` bias, `40.9%` MAE across 17 flights / 10 airframes) and large collegiate dual-deploy mains run slow (`−1.51 m/s` bias, `2.49 m/s` MAE across 12 flights / 8 airframes). |
| **Monte Carlo landing dispersion (`Flight.tsx`)** | `Engineering model` | **`Engineering model`** (unchanged) | Paired against 8 complete launch-to-touchdown GPS tracks (6 airframes, 6 US launch sites; 1 airborne-ending track excluded fail-closed) with NOAA/IEM RAOB upper-air soundings (`N = 100` runs/ensemble), default sigmas achieved **0/7 evaluable** (1 withheld) and recommended engineering sigmas achieved **0/8** 90% ring containment (widened synoptic sigmas achieved **1/8** R90, **5/8** R99). |

---

## 2. Production Bug Fixed in Wave 2 (`src/formats/orkParser.ts`)

During the Wave 2 dual-deploy audit, `ClassAdventurer.ork` and `DDVulcanite.ork` revealed a real OpenRocket import bug:

- **Root cause:** In `src/formats/orkParser.ts`, when any component declared `<overridecg>`, post-traversal line 1428 replaced `components[groupStart]` with a shallow copy `{ ...components[groupStart], cgOverride: ownCg }`. Because `parsedChutes` (and deferred `pendingRings` / `convertToMassOnly`) held references to the original component object pushed earlier, post-traversal `deployRole = 'drogue' | 'main'` mutations were applied to a detached copy and silently discarded.
- **Impact:** In `ClassAdventurer.ork` (forward-listed 45-inch altitude-deployed main + aft-listed 12-inch apogee-deployed drogue, both carrying `<overridecg>0.0</overridecg>`), both chutes lost `deployRole`, causing `resolveRecoveryChutes` to fall back to list order and **swap main and drogue** (descending at `8.2 m/s` on the 45-inch main from apogee and `25.8 m/s` on the 12-inch drogue below `200 m`). In `DDVulcanite.ork`, the main chute lost `deployRole`.
- **Fix & scope disclosure:** Mutate `components[groupStart].cgOverride = ownCg` in place so all post-traversal references (`parsedChutes`, `pendingRings`, `convertToMassOnly`) remain attached to the live component object. In-place mutation also preserves deferred bore/mass resolution on centering rings carrying `<overridecg>` and `cgOverride` on extra apogee chutes converted to mass-only. Re-running `scripts/run-programme-benchmark.mjs` across all 33 DOFPro programme rows confirmed an **exact bit-for-bit apogee match** with Wave 1 (`0.0000 m` delta on all rows including `adventurer-j510w` and `adventurer-j530`).
- **Verification:** Added regression unit test in `src/formats/orkParser.test.ts` and end-to-end 6-DOF phase-separation test in `src/validation/recovery/recovery-benchmark.test.ts`. After the fix, `ClassAdventurer` (5 flights) transitions cleanly from drogue to `7.36–7.63 m/s` main descent (measured `4.31–6.42 m/s`, touchdown `7.34–7.60 m/s` vs measured `5.42–7.10 m/s`).

---

## 3. Phase-Specific Recovery Descent Audit (DOFPro + B1–B27)

Reproduced with:
```bash
node scripts/run-recovery-audit.mjs --out docs/internal/2.1-validation/wave2-recovery-audit.json
```

All flights were evaluated on the single shipped 2.1 WASM binary (`6471daa4…`) with vertical OLS descent rate (`-dz/dt`) compared apples-to-apples against vertical telemetry `-dz/dt` separately for **drogue**, **main**, and **touchdown (`5–55 m` AGL)**, using identical single-deploy vs dual-deploy phase windows for simulated and measured traces and matching the vehicle configurations of `scripts/blind-cohort/predict-b7-b14.ts` (`B9-Reserve-FS3` FRR `1.444 lb` ballast `.ork`, `B10-NUSTARS-FT1` `FT1.ork` + `11.3398 kg` weighed dry mass, `B24-UTRGV-Itzamina` `396 m` main deploy). Both `stratifiedSummary` (with the encoded `exclusions` list) and `unfilteredSummary` are emitted directly in `wave2-recovery-audit.json`.

### 3.1 Stratified Summary (`stratifiedSummary` in `wave2-recovery-audit.json`)

| Stratum | Flights | Airframes | Bias (Pred − Meas) | MAE (m/s) | RMSE (m/s) | Rel. Bias | Rel. MAE | Within ±20% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Single-deploy clean (small nylon/plastic, `D=0.30–0.46 m`) — Main** | 25 | 4 | **+0.65 m/s** | **0.70** | 0.79 | +12.1% | **12.7%** | 22 / 25 |
| **Single-deploy clean — Touchdown (`5–55 m`)** | 25 | 4 | **+0.61 m/s** | **0.62** | 0.72 | +11.5% | **11.5%** | 23 / 25 |
| **Dual-deploy clean — Drogue** | 17 | 10 | **+6.08 m/s** | **8.00** | 9.25 | +35.4% | **40.9%** | 5 / 17 |
| **Dual-deploy `Adventurer` (`D=1.14 m`, `Cd=0.75`) — Main** | 5 | 1 | **+1.65 m/s** | **1.65** | 1.84 | +31.3% | **31.3%** | 2 / 5 |
| **Dual-deploy Collegiate (`B1–B27`, `D=1.68–4.57 m`) — Main** | 12 | 8 | **−1.51 m/s** | **2.49** | 2.65 | −13.9% | **37.5%** | 1 / 12 |
| **Dual-deploy Collegiate (`B1–B27`) — Touchdown** | 11 | 7 | **−1.56 m/s** | **2.03** | 2.41 | −17.4% | **28.4%** | 3 / 11 |
| **All nominal flights combined — Touchdown** | 42 | 13 | **+0.11 m/s** | **1.05** | 1.43 | +4.8% | **16.8%** | 30 / 42 |

**Encoded exclusions (`exclusions` in `wave2-recovery-audit.json`, all retained in `rows` and `unfilteredSummary`):**
- `singleDeployTangled` (5 flights): `g69n-30JUN2017-5` (`16.82 m/s`), `topshot-e12-2` (`10.49 m/s`), `emerald-D13-10W-1` (`10.37 m/s`), `emerald-QC6-5-1` (`9.75 m/s`), `emerald-QC6-5-3` (`9.50 m/s`) — ~2× nominal single-deploy descent rate.
- `singleDeployChuteMismatch` (2 flights): `u-vulcanite-j270w`, `u-vulcanite-h128w` — archived `.ork` carries an `18 in` chute (`11.8–12.9 m/s` predicted vs `7.0–7.4 m/s` measured).
- `dualDeployEarlyMainAtApogee` (1 flight): `B1-FS2` descended at `5.1–5.7 m/s` continuously from apogee; excluded from drogue stratum, retained in main/touchdown.
- `dualDeployNoMainInLog` (2 flights): `B2-Hyperion-II` (`35.96 m/s`) and `B23-ITBA-Aconcagua` (`32.10 m/s`) show no main-canopy deceleration in the log; excluded from main stratum (`B23`'s valid drogue phase `39.24 vs 37.67 m/s` is retained in `dualDeployCleanDrogue`; omitting `B23` from drogue as well gives `n = 16`, `9` airframes, `+6.36 m/s` bias).
- `singleDeployOrkDrogueless` (1 flight): `B11-RIT-OTIS` (`otis.ork` declares only the main chute); excluded from `singleDeployCleanMain` and `dualDeployCollegiateTouchdown`, retained in `allCleanTouchdown` (`7.01 vs 6.90 m/s`, `+0.12 m/s`).

### 3.2 Physical Hypotheses for the Observed Biases

1. **Dual-deploy drogue fast bias (`+6.08 m/s`, up to `+14.3 m/s` on small drogues):**
   - In `crates/astraea-core/src/six_dof.rs`, `live_canopy` replaces airframe drag completely with `q_inf * Cd_chute * A_chute`. A plausible physical mechanism is omitted tumbling-airframe crossflow drag (`L · D`), which is comparable to or larger than the drag area of small drogues (`Adventurer` 12" `CdA = 0.055 m²`, `DDVulcanite` 9" `CdA = 0.031 m²`). We retain the pure-canopy `six_dof.rs` contract in Wave 2 pending a dedicated tumbling-body model and validation cohort.
2. **Opposite main-canopy bias between small single-deploy (`+0.65 m/s` fast) and large collegiate dual-deploy (`−1.51 m/s` slow):**
   - Because small flat nylon/plastic chutes (`D = 0.30–1.14 m`) descend slightly *slower* than nominal `Cd = 0.75–0.80` while large collegiate chutes (`B1`, `B3`, `B4`, `B9`, `B24`) descend *faster* than predicted, no single global multiplier reconciles both regimes.
   - Candidate mechanisms for the collegiate slow bias include (a) toroidal/Iris Ultra canopies entered with projected-diameter manufacturer `Cd` (`2.2–2.59`) against nominal flat diameter (`B9-Reserve`, `B24-UTRGV`), whereas diameter-consistent entries match closely (`B10-Midland` touchdown `5.22 vs 5.21 m/s`, `B10-FT1` touchdown `4.63 vs 4.52 m/s`, `B11-OTIS` touchdown `7.01 vs 6.90 m/s`), and (b) canopy porosity, shroud-line angle, and pendulum oscillation on large flat/spilled chutes (`B1`, `B3`, `B4`).

---

## 4. Real GPS Landing Drift & Monte Carlo Containment (`N = 100` runs/ensemble)

Reproduced with:
```bash
node scripts/run-gps-drift-benchmark.mjs --n-runs 100 --out docs/internal/2.1-validation/wave2-gps-drift-benchmark.json
```

Nine candidate GPS tracks were parsed chronologically (sorting by `UNIXTIME`/`time` so out-of-order Featherweight rows cannot corrupt pad selection) and checked fail-closed for touchdown (`reachedGround`). **`DDVulcanite-J270` was excluded fail-closed** because its GPS log ends airborne at `91.7 m` AGL with no recorded touchdown. The remaining **8 complete launch-to-touchdown GPS tracks (6 airframes, 6 US launch sites)** were paired with time-interpolated NOAA/IEM RAOB upper-air radiosonde wind profiles (`windTable`, 12 altitude levels from pad ASL to `14 km` ASL) and evaluated on `6471daa4…` under three seeded (`20260927`, `per-run-v2`) Monte Carlo dispersion profiles:
- **Default UI:** `windAzimuthDegSigma = 10°`, `railAngleDegSigma = 1°`, `impulsePctSigma = 5%`
- **Recommended Engineering (`RECOMMENDED_ENGINEERING_SIGMAS`):** Default + `windSpeedPctSigma = 20%`, `dragPctSigma = 5%`, `dryMassPctSigma = 2%`, `chuteCdPctSigma = 10%`, `mainDeployAltSigmaM = 15 m`, `drogueDelaySigmaS = 1 s`
- **Synoptic-Distance Widened:** Recommended with `windAzimuthDegSigma = 25°`, `windSpeedPctSigma = 30%`, `chuteCdPctSigma = 25%`

| Flight | Site & RAOB Station (Distance) | Meas. Drift | Nom. Pred. | Vector Err | Bearing Err | Default R90 (`ok/N`) | Rec. Eng. R90 (`ok/N`) | Synoptic R90 (`ok/N`) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `Adventurer-J510W` | Lucerne, CA · `KVEF` (185 km) | 146 m | 504 m | 589 m | 119° | 243 m (OUT, 100/100) | 281 m (OUT, 91/100) | 409 m (in 99%, 75/100) |
| `Adventurer-J530` | Lucerne, CA · `KVEF` (185 km) | 1,068 m | 408 m | 1,175 m | 95° | 218 m (OUT, 100/100) | 254 m (OUT, 75/100) | 379 m (OUT, 68/100) |
| `MiniDX3-G77R` | Lucerne, CA · `KVEF` (185 km) | 332 m | 688 m | 1,020 m | 180° | 203 m (OUT, 98/100) | 304 m (OUT, 65/100) | 458 m (OUT, 58/100) |
| `B10-NUSTARS-FT1` | Three Oaks, MI · `KDTX` (260 km) | 1,942 m | 1,256 m | 740 m | **10°** | 461 m (OUT, 100/100) | 631 m (in 99%, 100/100) | **1,150 m (IN 90%, 98/100)** |
| `B10-NUSTARS-Midland` | Midland, TX · `KMAF` (150 km, Δt = 6 min) | 694 m | 336 m | 360 m | **5°** | 246 m (OUT, 34/100) | 290 m (in 99%, 50/100) | 465 m (in 99%, 50/100) |
| `B9-Reserve-FS3` | Monterey, VA · `KRNK` (140 km) | 412 m | 214 m | 475 m | 93° | 177 m (OUT, 100/100) | 280 m (OUT, 97/100) | 426 m (in 99%, 80/100) |
| `B24-UTRGV-Itzamina` | Seymour, TX · `KFWD` (195 km) | 2,652 m | 1,018 m | 2,375 m | 63° | N/A (0/100)* | 269 m (OUT, 10/100)* | 448 m (OUT, 14/100)* |
| `B27-BYU-FAR` | FAR Mojave, CA · `KVEF` (245 km) | 770 m | 2,239 m | 2,757 m | 125° | 942 m (OUT, 100/100) | 1,276 m (OUT, 100/100) | 2,315 m (in 99%, 100/100) |

*\*Strict classified-ledger disclosure:* Containment rings are computed only over `supportedNominalTerminal` runs (runs passing the engine's combined validity, envelope, and nominal-touchdown classification in `monte_carlo.rs`). Under Default sigmas, `B24-UTRGV-Itzamina` classified `0/100` supported (`100/100` `unsupportedNominalTouchdown`), so its footprint was withheld (`N/A`). Under Recommended and Synoptic sigmas, several ensembles (`B24` `10–14/100`, `B10-Midland` `50/100`, `MiniDX3` `58–65/100`, `Adventurer-J530` `68–75/100`) reflect filtered subsets biased toward lower-wind draws and must not be read as unfiltered population probabilities.

### 4.1 Containment Summary & Key Takeaways

- **Nominal drift (8 complete tracks):** median vector error **880 m** (mean **1,186 m**), median bearing error **94°**.
- **Containment across evaluable flights:**
  - **Default UI sigmas:** **0/7 evaluable** in R50/R90/R99 (**1 withheld**), median R90 **243 m**, median distance from mean **753 m**.
  - **Recommended engineering sigmas:** **0/8** in R50, **0/8** in R90, **2/8** in R99, median R90 **286 m**, median distance from mean **871 m**.
  - **Synoptic-distance widened sigmas (`25°` az, `30%` wind speed, `25%` chute Cd):** **0/8** in R50, **1/8 (12.5%)** in R90, **5/8 (62.5%)** in R99, median R90 **453 m**, median distance from mean **876 m**.
- **Key drivers:**
  1. **Synoptic RAOB spatial separation (`140–260 km`):** Local valley/desert boundary-layer flows (Lucerne Dry Lake and FAR Mojave vs Las Vegas `KVEF`, Monterey VA vs `KRNK`) diverge by `63°–180°` from distant radiosonde stations. When synoptic flow is aligned (`B10-NUSTARS-FT1` `10°`, `B10-NUSTARS-Midland` `5°` at Δt = 6 min), bearing accuracy is tight.
  2. **Coupled descent-time and apogee differences:** On the two wind-aligned `B10` flights, Astraea under-predicted drift magnitude (`1,256 vs 1,942 m` on FT1; `336 vs 694 m` on Midland) alongside fast predicted drogue descent rates (`+6.78` and `+5.95 m/s`), compounded by apogee differences (`1,932 vs 2,199 m` on FT1; `3,262 vs 2,520 m` on Midland) and wind-speed differences between the 150–260 km RAOB site and the launch pad.
- **Conclusion:** `Monte Carlo` dispersion remains **`Engineering model`** — it quantifies sensitivity to the declared input sigmas rather than calibrated real-world landing probability without local on-site upper-air wind soundings and validated drogue descent physics.
