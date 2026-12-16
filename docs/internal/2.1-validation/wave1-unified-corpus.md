# Wave 1 — Unified 2.1 Binary Corpus, Standard-Day Band & 1-Flight Coast Calibration

- **Date:** 2026-12-16
- **Shipped 2.1 WASM binary (`src/engine/astraea_engine.wasm`):**
  `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`
- **Base commit:** `fb20c20` (`origin/main`)

## 1. Living 61-Flight Development Corpus (Unified 2.1 Binary)

All 61 reproducible measured flights (26 airframes: 23 R40 published flights + 32 DOFPro programme flights + 6 scored untouched DOFPro flights) were re-run on the single shipped 2.1 WASM binary (`6471daa4…`) in two modes:

1. **Documented site temperature** (matching each flight's documented pad temperature when available)
2. **Standard day (blank site temperature)** (ISA temperature at pad elevation — matching Astraea's default user workflow when site temperature is omitted)

### Per-regime apogee MAE (`src/console/data/cohortError.generated.ts`)

| Mode | Subsonic (`M < 0.8`) | Transonic (`0.8 ≤ M < 1.5`) | Supersonic (`M ≥ 1.5`) | Max Mach | Max Apogee |
|---|---:|---:|---:|---:|---:|
| **Site temp set** | **7.8 %** (14 airframes, 40 flt) | **6.8 %** (8 airframes, 14 flt) | **9.9 %** (6 airframes, 7 flt) | 3.39 | 29,519 m |
| **Standard day (blank temp)** | **8.0 %** (13 airframes, 39 flt) | **6.5 %** (9 airframes, 15 flt) | **8.9 %** (6 airframes, 7 flt) | 3.50 | 30,387 m |

### Split-conformal 90 % prediction interval (`src/console/data/predictionInterval.generated.ts`)

| Mode | `q05` | `q50` | `q95` | LOAO airframe-weighted | LOAO individual-flight | Mean LOAO width |
|---|---:|---:|---:|---:|---:|---:|
| **Site temp set** | −15.6 % | +2.0 % | +13.4 % | **85.4 %** | 70.5 % | 28.4 % |
| **Standard day (blank temp)** | −15.0 % | −0.2 % | +14.2 % | **86.2 %** | 72.1 % | 28.4 % |

### Key physics changes observed vs. pre-1.0 development baselines

- **Freeform fins (Track 3 strip-integrated built-up drag):** `Estes Emerald Streak` (10 flights, freeform fins) improved from ~26 % low on legacy drag to **8.8 % MAPE** (7/10 within ±10 %, PASS). `Madcow Adventurer` (freeform fins, `J510W`) is **+0.8 %**.
- **Steep boattails (`IonDrive`, M 0.79):** improved from +6.7 % to **+1.1 %**.
- **High-altitude supersonic (`M > 2.5`, 26–37 km):** `Proteus 6` (−15.6 %, −16.7 % with sounding) and `Qu8k` (−20.3 %, −20.4 % with sounding) run lower than in pre-1.0 isothermal-stratosphere runs (`−12.2 %`) due to US76 stratospheric density and 2.1 aero updates; `DontDebateThis N5800` (17 km, M 3.11) is **+2.0 %** (+0.4 % with measured sounding). `DEV_EMPIRICAL_MACH_MAX = 2.50` remains unchanged.
- **Standard-day UI provenance upgrade:** Because standard-day (blank temperature) runs are now directly measured on all 61 flights with **86.2 %** airframe-weighted LOAO coverage (≥ 80 %), `src/console/data/expectedError.ts` now serves the measured standard-day error band and 90 % prediction interval instead of withholding `"No error band: site temperature not set."`. Normal single-stage flights inside the tested Mach/apogee envelope therefore stay `Benchmarked` when site temperature is left blank. The standard-day band uses ISA temperature at the entered launch-site elevation; teams launching above sea level should still enter launch-site elevation for accurate air density. Non-finite/malformed temperatures (`NaN`, `Infinity`) are explicitly refused (`"No error band: invalid site temperature."`).

### Reproducibility Commands & Input SHA-256 Digests

```bash
# 1. Build unified 2.1 WASM binary (SHA-256: 6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee)
CARGO_BUILD_JOBS=2 corepack pnpm build:engine

# 2. Run documented-temperature and standard-day (blank site temperature) 61-flight corpus
node scripts/run-cohort-benchmark.mjs /home/ak/rocketry-data/r40-rebuild/cohort.json --out r40-results.json
node scripts/run-cohort-benchmark.mjs /home/ak/rocketry-data/r40-rebuild/cohort.json --std-day --out r40-std-day-results.json
node scripts/run-programme-benchmark.mjs /home/ak/rocketry-data/dofpro-mirror /home/ak/rocketry-data/bench-root --out programme-results.json
node scripts/run-programme-benchmark.mjs /home/ak/rocketry-data/dofpro-mirror /home/ak/rocketry-data/bench-root --std-day --out programme-std-day-results.json
node scripts/freeze-programme-predictions.mjs /home/ak/rocketry-data/dofpro-mirror /home/ak/rocketry-data/bench-root untouched-2.1-predictions.json

# 3. Regenerate pinned error bands and split-conformal intervals (enforces identical engineSha256 & flight IDs across all 6 inputs)
node scripts/generate-error-band.mjs r40-results.json programme-results.json untouched-2.1-scored.json untouched-2.1-predictions.json \
  --std-day r40-std-day-results.json programme-std-day-results.json untouched-std-day-scored.json
node scripts/generate-prediction-interval.mjs r40-results.json programme-results.json untouched-2.1-scored.json untouched-2.1-predictions.json \
  --std-day r40-std-day-results.json programme-std-day-results.json untouched-std-day-scored.json
```

| Input artifact | SHA-256 |
|---|---|
| `r40-results.json` (documented temp) | `aac2c6b905825a4306d41ef3257da9b05d70bdd0571606ceda9009645a544aee` |
| `programme-results.json` (documented temp) | `cb1ec1447338b2645b35256cc514a1e7a12b1306fab19e3fdb78aca5f7f4f3aa` |
| `untouched-2.1-scored.json` (documented temp) | `027fdb5228f6dd7f0b747e5f8d116cae541f50f235eb763106bce4d34d664355` |
| `r40-std-day-results.json` (standard day) | `0fde4788ee8e3f375c5a51bc307e9a1276f5c308d075c998de3141b007072e03` |
| `programme-std-day-results.json` (standard day) | `09455590524737881f67c57da8d609630924e5fe36d7329f69304f77e855670b` |
| `untouched-std-day-scored.json` (standard day) | `5cae05215923dd61b06cbb68e85740bc0324247e1099615b8937844124a4143f` |

### Bugs found and fixed during Wave 1 re-scoring

1. **`src/formats/orkParser.ts`:** `fast-xml-parser` parsed numeric `<name>` tags (such as `<name>2</name>` on a tube coupler in `Estes_Emerald_Streak.ork`) as JS numbers instead of strings, causing Rust Serde deserialization failure (`invalid type: integer 2, expected a string`). Fixed via `asText(...)` string coercion for rocket and component names with regression test in `src/formats/orkParser.test.ts`.
2. **`src/validation/programme/programme.ts`:** `buildVehicle()` filtered legacy synthetic `"mass/CG override"` point masses but still forwarded `vehicle.measuredMass` (introduced in commit `9a12446`) into `reconcileStageAggregate()`, causing `minidx3-std`, `top-shot`, and `emerald-streak` to fail closed after `9a12446` (pre-`9a12446` historical programme runs were unaffected). Fixed by stripping `measuredMass` before `reconcileStageAggregate()`, with unit regression test in `src/validation/programme/programme.test.ts`.

## 2. Unified 2.1 Binary Replay of `B1–B27` (Non-Blind)

Original frozen records in `docs/internal/collegiate-1.0/` remain untouched and verified by `node scripts/flight-inventory.mjs`. Full per-flight replay outputs are recorded in [`wave1-b1-b27-replay.json`](wave1-b1-b27-replay.json).

- **Replayed:** 34 of 37 flights across `B1–B27` on `6471daa4…` (`B5` and `B6` failed strict motor-mount bore tolerance by 0.4 mm / 0.0003 mm — preserved unmodified rather than patching frozen inputs).
- **`B15–B27` selected 9 vehicles on 2.1 binary:** **9/9 within ±10 %**, mean signed error **+1.95 % to +2.06 %** (improved from +2.41 % to +2.51 % on mixed v0.16.1/7e2bc1a builds), max |error| **9.38 %** (down from 9.42 %).
  - `Mach ≥ 0.9` subset (`B15, B16, B18, B23, B24, B27`): **6/6 within ±7.42 %**, mean error **+1.19 %**.
  - Retained miss `B25-PSP-DarkMatter3` (27.5° steep boattail): **+19.35 %** (down from +27.7 % on v0.16.1).
  - Out-of-scope LPR `B26-GreenEggs` (Estes C11-5): **−17.06 %** (unchanged; targeted in Wave 3).
- **`B7–B14` highlights on 2.1 binary:**
  - `B14-EPFL-Wildhorn` (supersonic boattail, M 1.54): prediction moved from 7,837 m to **9,055 m** (+15.5 %), cutting audited AGL error from −21.1 % to **−8.8 %** (now within ±10 %).
  - `B13-Stanford-L3b` (M 1.25): moved −2.95 % from 4,768 m to **4,628 m** (audited error reduced from +10.1 % to **+6.9 %**).
  - `B2-Hyperion-II` (M 0.93): moved −6.43 % from 3,592 m to **3,361 m**.

## 3. Experimental Out-of-Sample 1-Flight Coast Drag Calibration Transfer Benchmark

Tested across all 6 multi-flight DOFPro airframes (`scripts/run-calibration-benchmark.mjs`: fit Flight 1 → transfer the fitted drag scale to unseen Flights 2..N on `6471daa4…`). Note that the shipped `CalibrationCard` UI fits **legacy drag only** and invalidates stored calibrations when motor or site inputs change; this benchmark tests both the shipped legacy drag path and experimental transfer onto calibrated built-up drag across repeat flights (including motor changes on `adventurer`, `minidx3-std`, `emerald-streak`, and `vulcanite-std`):

### Shipped legacy drag path (matches `CalibrationCard` drag source)

| Airframe | Fit flight | Unseen n | Fitted scale | Raw MAE → Cal MAE | Raw RMSE → Cal RMSE | Diagnostic |
|---|---|---:|---:|---:|---:|---|
| `minidx3-mod` | `g69n-30JUN2017-1` | 10 | `1.359` | **39.16 % → 18.21 %** | **45.21 % → 26.21 %** | Strong reduction on high-bias airframe |
| `top-shot` | `topshot-e12-1` | 5 | `0.927` | **3.88 % → 3.43 %** | **3.97 % → 4.57 %** | Clean subsonic Raven log |
| `adventurer` | `adventurer-j510w` | 4 | `2.600` (`>1.4` warn) | **2.34 % → 39.77 %** | **2.81 % → 39.79 %** | Transonic Mach 1.06 baro shock spike inflates `v⁴`-weighted OLS (clean post-shock trim gives `scale = 0.956`, 4.59 % MAE) |
| `minidx3-std` | `dx3std-g77r` | 2 | Refused (`7.17`) | — | — | Post-burnout MS5 baro vent-port pressure recovery produces negative apparent drag |
| `emerald-streak` | `emerald-C6-5-1` | 9 | Refused (`−0.12`) | — | — | Low-speed (~30 m/s) baro quantization + pre-apogee ejection pressure spike |
| `vulcanite-std` | `u-vulcanite-g78g` | 2 | Refused (`0.01`) | — | — | Single-sample 24.7 km MS5 baro glitch during descent corrupts peak finder |

- **Legacy drag aggregate (3 accepted airframes, 19 unseen flights):** flight-weighted raw MAE **22.12 % → 18.86 %** (RMSE 32.89 % → 26.47 %); airframe-weighted raw MAE **15.13 % → 20.47 %** (RMSE 17.33 % → 23.52 %).

### Experimental built-up drag transfer path

| Airframe | Fit flight | Unseen n | Fitted scale | Raw MAE → Cal MAE | Raw RMSE → Cal RMSE | Diagnostic |
|---|---|---:|---:|---:|---:|---|
| `minidx3-mod` | `g69n-30JUN2017-1` | 10 | `1.332` | **35.12 % → 16.25 %** | **41.42 % → 24.39 %** | Strong reduction (reviewed accel-vel: **11.47 %**) |
| `top-shot` | `topshot-e12-1` | 5 | `0.826` | **6.47 % → 3.71 %** | **7.44 % → 3.99 %** | Clean subsonic Raven log; error nearly halved |
| `adventurer` | `adventurer-j510w` | 4 | `3.308` (`>1.4` warn) | **12.41 % → 42.40 %** | **12.50 % → 42.41 %** | Transonic Mach 1.06 baro shock spike inflates `v⁴`-weighted OLS (`> 1.4` warning fired) |
| `minidx3-std` / `emerald-streak` / `vulcanite-std` | same 3 | 13 | Refused (`7.04` / `−0.12` / `0.01`) | — | — | Same baro pressure-recovery, quantization, and glitch failure modes |

- **Built-up drag aggregate (3 accepted airframes, 19 unseen flights):** flight-weighted raw MAE **22.80 % → 18.46 %** (RMSE 30.83 % → 26.38 %); airframe-weighted raw MAE **18.00 % → 20.79 %** (RMSE 20.45 % → 23.59 %).
- **Provenance decision:** **`CalibrationCard` remains `Engineering model`** (not upgraded to `Benchmarked`). While 1-flight calibration cuts error sharply on clean subsonic logs with systematic drag bias (`minidx3-mod`, `top-shot`), transonic barometric shock waves, MS5 glitches, and low-speed quantization degrade or refuse fits on 4 of 6 airframes unless carefully excluded. `CalibrationCard.tsx` now explicitly discloses this out-of-sample finding.

## 4. Additional Wave 1 Verification Suites

- `corepack pnpm validate:mini-dx3`: **PASS**
- `corepack pnpm validate:round2`: **PASS** (10 pre-registered RocketPy vehicles)
- `corepack pnpm benchmark:flight -- --data-root /home/ak/rocketry-data/bench-root`: **PASS** (4/4 development trajectory benchmarks)
