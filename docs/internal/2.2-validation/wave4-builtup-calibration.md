# Astraea 2.2 Wave 4 — Built-Up 1-Flight Calibration Audit, Per-Regime Interval Library & Generic Margin Sensitivity

**Branch:** `t3/2.2-wave4-builtup-calibration-sensitivity`  
**WASM SHA-256:** `eaf20ff92247e3a6bda8e38bea9952259e0d59de9fe02c790e7cdea37c147c93`  
**Evidence artifact:** [`wave4-builtup-calibration.json`](./wave4-builtup-calibration.json)  
**Pre-Registered Exit Gate Verdict:** **FAIL (`CalibrationCard` remains strictly labeled `Engineering model`, NOT promoted to `Benchmarked`).**

---

## 1. Capabilities Implemented & Scope Disclosure

1. **Blocking Regime & Barometric-Lag Abstention Gate (`src/evidence/dragFit.ts`, `src/console/evidence/CalibrationCard.tsx`):**
   - Added `screenCalibrationAbstention` gating 1-flight coast drag fits on operational screening thresholds:
     - Peak coast Mach `>= 0.80` (`transonic-regime`: nonlinear transonic wave drag cannot be captured by a single scalar multiplier).
     - Barometric spikes `> 15 m` residual or `> 600 m/s` jump on `> 8%` of coast samples (`baro-spike`).
     - Non-positive coast drag deceleration fraction `> 40%` (`baro-lag-or-powered`).
     - Minimum retained coast points `< MIN_COAST_POINTS`.
   - Enforced as a **blocking gate** in `CalibrationCard` (`Apply to this project` disabled and `handleApply` returns early when `!shown.abstention.eligible`), recomputed automatically inside `handleRefit`.
   - **UI scope note:** Because the experimental offline built-up transfer benchmark below failed the pre-registered Wave 4 exit gate (`4/6` airframes refused/abstained), `CalibrationCard` UI intentionally **remains legacy-drag gated** (`Switch to legacy drag for fitting`) pending future barometric-differentiation & built-up calibration work, rather than unlocking unvalidated built-up scaling in production projects.
2. **Per-Regime & Per-Flight-Class Interval Library (`src/evidence/regimeIntervals.ts`):**
   - Library functions (`fitPerRegimeIntervals`, `fitPerFlightClassIntervals`, `evaluateHeldOutIntervalCoverage`) enforce exact finite-sample split-conformal order statistics (`ceil((n+1)*(1-alpha)) <= n`), returning `null` for `n < 9` (90%) or `n < 4` (80%) and `null` stats on empty buckets.
   - **Scope note:** Library-only in Wave 4; production `expectedError.ts` intervals are NOT modified until the v2.2.0 final-binary corpus re-score.
3. **Generic Margin Elasticity Screen (`src/sim/marginSensitivity.ts`, wired into `src/console/stages/Verify.tsx`):**
   - Collapsible `Generic margin elasticity screen (Engineering model)` inside Verify ranking **Apogee**, **Rail-Exit Speed**, **Sampled Max-Q**, **Largest Section Landing KE**, and **Modeled Drift** using active ruleset thresholds (`apogeeMinM`/`apogeeMaxM`, `railExitMinMps`, `sectionEnergyMaxJ`, `driftMaxM`), omitting any unavailable (`null`) metric rather than inventing placeholder baselines, displaying signed endpoint deltas, and distinguishing `compliant`, `crosses-limit`, and `already-violates`.
   - **Scope note:** Uses first-order generic scaling elasticities (`evaluationKind: 'generic-elasticity-screen'`) rather than live 6-DOF perturbed runs; opening-shock sensitivity is not included in this screen.

---

## 2. Experimental Out-of-Sample 1-Flight Built-Up Transfer Benchmark (`dofpro-mirror`, 6 Multi-Flight Airframes)

Executed `node scripts/run-calibration-benchmark.mjs /home/ak/rocketry-data/dofpro-mirror /home/ak/rocketry-data/bench-root --out docs/internal/2.2-validation/wave4-builtup-calibration.json` on the live `eaf20ff9…` WASM binary.

- **Upstream manifest exclusions (inherited from `manifest.ts`):** `topshot-e9-7` (documented CATO anomaly) and `u-dx3std-g138t` (missing descent telemetry) are excluded before airframe grouping; single-flight airframes with `< 2` flights cannot participate in a 1-flight out-of-sample transfer split.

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
| Airframe-weighted out-of-sample MAE improvement | `>= 2.0 pp` | **`+10.81 pp`** (`20.79% → 9.98%` on eligible) | PASS |
| Total abstention / refusal rate (all attempted airframes) | `<= 25%` | **`66.7%`** (`4 / 6`) | **FAIL** |
| Worst individual eligible airframe regression | `<= 2.0 pp` | **`-2.76 pp`** (zero regression) | PASS |
| **Overall Upgrade Gate (`CalibrationCard` → `Benchmarked`)** | **All 4 pass** | **2/4 pass** | **FAIL — stays `Engineering model`** |

### Key Scientific Takeaway
- The Wave 4 transonic abstention screen (`M >= 0.80`) **intercepted the single catastrophic regression** (`adventurer-j510w`, `M = 1.03`), where applying a transonic coast multiplier would have degraded unseen MAE from `12.41%` to `40.46%`.
- On the two subsonic airframes that passed both `[0.25, 4.0]` scale bounds and `M < 0.80`, built-up 1-flight calibration improved out-of-sample MAE by **`10.81 pp`** (`20.79% → 9.98%`) with zero individual regression.
- Because 3 of 6 barometric logs still fail `[0.25, 4.0]` coast-differentiation scale bounds (`minidx3-std`, `emerald-streak`, `vulcanite-std`), total abstention is `66.7% > 25%`, so `CalibrationCard` remains honestly labeled **`Engineering model`**.
