# Astraea 2.2 Wave 4 — Built-Up 1-Flight Drag Calibration, Per-Regime Intervals & Decision-Margin Sensitivity

**Branch:** `t3/2.2-wave4-builtup-calibration-sensitivity`  
**WASM SHA-256:** `eaf20ff92247e3a6bda8e38bea9952259e0d59de9fe02c790e7cdea37c147c93`  
**Evidence artifact:** [`wave4-builtup-calibration.json`](./wave4-builtup-calibration.json)  
**Pre-Registered Exit Gate Verdict:** **FAIL (`CalibrationCard` remains strictly labeled `Engineering model`, NOT promoted to `Benchmarked`).**

---

## 1. Capabilities Implemented

1. **Transonic & Barometric-Lag Abstention Screening (`src/evidence/dragFit.ts`, `src/console/evidence/CalibrationCard.tsx`):**
   - Added `screenCalibrationAbstention` gating 1-flight coast drag fits on:
     - Peak coast Mach `>= 0.80` (`transonic-regime`: nonlinear transonic wave drag cannot be captured by a single scalar multiplier).
     - Barometric spikes `> 15 m` residual or `> 600 m/s` jump on `> 8%` of coast samples (`baro-spike`).
     - Non-positive coast drag deceleration fraction `> 40%` (`baro-lag-or-powered`).
     - Minimum retained coast points `< MIN_COAST_POINTS`.
   - Every refused/abstained flight is recorded transparently with its structured abstention code.
2. **Per-Regime Apogee Prediction Intervals (`src/evidence/regimeIntervals.ts`):**
   - Splits audited flight errors by Mach regime (`subsonic` `M < 0.80`, `transonic` `0.80 <= M < 1.20`, `supersonic` `M >= 1.20`) and enforces exact finite-sample split-conformal order statistics (`ceil((n+1)*(1-alpha)) <= n`), returning `null` (`insufficient-sample`) whenever `n < 9` for 90% or `n < 4` for 80% so sparse regimes never fabricate tight intervals.
3. **Decision-Margin Sensitivity Tornado (`src/sim/marginSensitivity.ts`, wired into `src/console/stages/Verify.tsx`):**
   - One-at-a-time central-difference tornado ranking for **Apogee**, **Rail-Exit Speed**, **Liftoff Static Margin**, **Sampled Max-Q**, **Largest Section Landing KE**, and **Landing Drift** across dry mass (`±5%`), motor impulse (`±5%`), drag Cd (`±10%`), surface wind (`±2 m/s`), parachute Cd (`±10%`), and rail length (`±20%`), flagging threshold crossings and explicitly labeled `Engineering model`.

---

## 2. Out-of-Sample 1-Flight Built-Up Transfer Benchmark (`dofpro-mirror`, 6 Airframes)

Executed `node scripts/run-calibration-benchmark.mjs /home/ak/rocketry-data/dofpro-mirror /home/ak/rocketry-data/bench-root --out docs/internal/2.2-validation/wave4-builtup-calibration.json` on the live `eaf20ff9…` WASM binary.

| Airframe | Fit Flight | Peak Coast Mach | Built-Up Scale | Abstention / Refusal Status | Unseen `n` | Raw Built-Up MAE | Calibrated Built-Up MAE | Delta (pp) |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| `minidx3-mod` | `g69n-30JUN2017-1` | `0.59` | `1.332` | **Eligible** | `10` | `35.12%` | `16.25%` | `-18.87 pp` |
| `top-shot` | `topshot-e12-1` | `0.22` | `0.826` | **Eligible** | `5` | `6.47%` | `3.71%` | `-2.76 pp` |
| `adventurer` | `adventurer-j510w` | `1.03` | `3.132` | **Abstained (`transonic-regime`)** | `4` | `12.41%` | `40.46%` | `+28.05 pp` (prevented!) |
| `minidx3-std` | `dx3std-g77r` | — | `7.04` | **Refused (`scale > 4.0`)** | — | — | — | — |
| `emerald-streak` | `emerald-C6-5-1` | — | `-0.12` | **Refused (`scale < 0.25`)** | — | — | — | — |
| `vulcanite-std` | `u-vulcanite-g78g` | — | `0.01` | **Refused (`scale < 0.25`)** | — | — | — | — |

### Pre-Registered Binary Exit Gate Assessment (`docs/internal/2.2-frontier-plan.md:142`)

| Criterion | Required | Measured (Built-Up) | Verdict |
| --- | --- | ---: | --- |
| Eligible evaluated airframes | `>= 6` | `2` (`4/6` refused/abstained) | **FAIL** |
| Airframe-weighted out-of-sample MAE improvement | `>= 2.0 pp` | **`+10.81 pp`** (`20.80% → 9.98%` on eligible) | PASS |
| Total abstention / refusal rate (all attempted airframes) | `<= 25%` | **`66.7%`** (`4 / 6`) | **FAIL** |
| Worst individual eligible airframe regression | `<= 2.0 pp` | **`-2.76 pp`** (zero regression) | PASS |
| **Overall Upgrade Gate (`CalibrationCard` → `Benchmarked`)** | **All 4 pass** | **2/4 pass** | **FAIL — stays `Engineering model`** |

### Key Scientific Takeaway
- The Wave 4 transonic abstention screen (`M >= 0.80`) **successfully intercepted the single catastrophic regression** (`adventurer-j510w`, `M = 1.03`), where applying a transonic coast multiplier would have degraded unseen MAE from `12.41%` to `40.46%`.
- On the two subsonic airframes that passed both `[0.25, 4.0]` scale bounds and `M < 0.80`, built-up 1-flight calibration improved out-of-sample MAE by **`10.81 pp`** with zero individual regression.
- However, because 3 of 6 barometric flight logs still fail the raw `[0.25, 4.0]` acceleration-differentiation scale bounds (`minidx3-std`, `emerald-streak`, `vulcanite-std`), total abstention is `66.7% > 25%` and `CalibrationCard` remains honestly labeled **`Engineering model`**.
