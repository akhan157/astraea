# Astraea Finalized Validation & Provenance Closeout (Unified WASM `df9e9dce…`)

- **Date:** 2026-12-23
- **Branch:** `t3/finalize-validation-accuracy`
- **Pinned Unified WASM Binary (`src/engine/astraea_engine.wasm`):**
  `df9e9dceb517ad1ac9b1a8e565a763251af0e42b79f6d643ba23e52fb6e53d17`
- **Prior Baseline:** `v2.2.0` / `v2.3.0` (`a7f44c6e31204980c00f292afdf06e874cf5052cd7c9c62ae2b38753e3902390`), followed by PR `#132` (Gate 0/1/2 validation plumbing, SRAD 6-DOF bridge, OS signing CI, team pilot kit) and PR `#135` (`.ork` file-density mass preservation and descent-rate landing verdict).

---

## 1. Objective & Bugs Fixed During Finalization

This closeout brings every validation artifact, generated calibration table, in-app evidence/provenance surface, export report, documentation file, and landing-page claim onto the **single current HEAD WASM binary (`df9e9dce…`)**, while preserving all historical frozen blind custody files (`B1–B38`) byte-for-byte untouched and keeping all unbenchmarked gates honestly at `Engineering model` or `Labs`.

### Defects Found and Fixed

1. **`src/validation/development/dofproVehicles.ts` (`reconcileStageAggregate`):**
   PR `#135` added `massOverrideSource: 'file-density'` on `.ork` components whose masses came from custom OpenRocket material densities rather than user weighings. `reconcileStageAggregate` previously treated every `massOverride !== undefined` as a fixed weighed mass, breaking DOFPro `.ork` programme benchmarks (`minidx3-mod`, `minidx3-std`) and `benchmark-coast-estimators.mjs`. Fixed to treat `massOverride !== undefined && massOverrideSource === undefined` as fixed weighed mass (matching `adapter.ts:264` and `liftoffStability.ts:92`), with a regression test in `src/validation/development/dofproVehicles.test.ts`.
2. **`scripts/benchmark-coast-estimators.mjs`:**
   Passed `{ samples: p.log1.samples, ... }` instead of `{ log: p.log1.samples, ... }` to `dragFit.fitDragScale()`, causing the `altitude-derivative` baseline row to fail with `samples is not iterable`. Fixed so all 3 coast estimators execute cleanly side by side.
3. **Drifted public and in-app validation claims:**
   - Wired `src/evidence/blindRecord.ts` directly to `predictionInterval.generated.ts` so `ModelStatusPanel`, `README.md`, `index.html`, and `docs/accuracy.md` never drift back to 1.0's retired `−12.2 % / +15.0 %` interval or `about 12 % low` above Mach 2.5.
   - Updated `ACCURACY_CLAIM` and published evidence blocks to report the current unified binary (`df9e9dce…`), live 61-flight intervals, `B15–B27`, `B28`, and `B32–B38` together.
   - Updated `src/console/data/evidenceLine.ts` (replacing stale pre-2.1 `"Transonic: fin drag peak near Mach 1 missing; axial force 22–32 % below the ARCAS tunnel data"` and `"about 12 % low"` copy with the current ARCAS Track 4 CA/CP status and `M > 2.5` bounds).
   - Unified stale `US76 atmosphere (0–86 km)` labels in `ModelStatusPanel.tsx`, `AeroSweepCharts.tsx`, `RulesetPanel.tsx`, and `verificationReport.ts` to `US76 atmosphere (0–1000 km; >100 km rarefied)` matching `Verify.tsx` and `crates/astraea-core/src/calibrated/atmosphere.rs`.

---

## 2. Live 61-Flight Corpus Re-Score on HEAD WASM (`df9e9dce…`)

Regenerated into [`src/console/data/cohortError.generated.ts`](../../../src/console/data/cohortError.generated.ts) and [`src/console/data/predictionInterval.generated.ts`](../../../src/console/data/predictionInterval.generated.ts) directly against the local external flight corpus (`<data-root>`):

| Mode | Subsonic (`M < 0.8`) | Transonic (`0.8 ≤ M < 1.5`) | Supersonic (`M ≥ 1.5`) | `q05` / `q50` / `q95` | LOAO Airframe-Weighted | LOAO Flight | Mean Width | Drift vs. `a7f44c6e…` |
| --- | ---: | ---: | ---: | :---: | ---: | ---: | ---: | --- |
| **Documented site temp** | **7.79 %** (14 af, 40 flt) | **6.84 %** (8 af, 14 flt) | **9.93 %** (6 af, 7 flt) | −15.62 % / +2.03 % / +13.37 % | **85.4 %** | 70.5 % | 28.35 % | `≤ 0.016 pp` |
| **Standard day (blank temp)** | **8.03 %** (13 af, 39 flt) | **6.49 %** (9 af, 15 flt) | **8.89 %** (6 af, 7 flt) | −15.04 % / −0.21 % / +14.20 % | **86.2 %** | 72.1 % | 28.38 % | `≤ 0.014 pp` |

- **R40 published flights (`23/23`):** `19/23` within `±10 %`, mean `|error|` **6.8 %** (documented site temp); `18/23` within `±10 %`, mean `|error|` **6.2 %** (standard day); RASAero II on the same 23 flights: `5.4 %`.
- **High-Mach (`M > 2.5`):** `DontDebateThis N5800` (M 3.11) `+2.0 %`, `Proteus 6` (M 2.77) `−15.6 %`, `Qu8k` (M 3.39) `−20.3 %` (outside `DEV_EMPIRICAL_MACH_MAX = 2.50`).

### Intermediate Input JSON SHA-256 Digests (Generated on `df9e9dce…`)

| Intermediate Input | SHA-256 |
| --- | --- |
| `r40-results.json` (documented temp) | `d6386209768aad2091ff2bd84051718d41c34f9749f0c5c9a48cfb03081345c8` |
| `programme-results.json` (documented temp) | `44e75e77a15a739cab382b3789ca2d62a6d7fca98ac370fd08e1420911e2e03c` |
| `untouched-head-predictions.json` (documented temp) | `0f978d2dd793e4d10ab6199c9c76deac10eb5060bb08e16b82957eba8a21496b` |
| `untouched-head-scored.json` (documented temp) | `2169f19ad1210f9d7191472fd16b801b4f957cc91d51ffef0fd7ddcb02bfb157` |
| `r40-std-day-results.json` (standard day) | `87c7377e671bf3b40fb56c940c57fe36e2db9377d64a612f852031e2e435c3a9` |
| `programme-std-day-results.json` (standard day) | `c6db84d912cfa390917c439c297f3db4eb0544fd88a87c7d5b426ae6392d4a70` |
| `untouched-head-std-day-predictions.json` (standard day) | `da4a179861ca27798853c05a7836113d2c0e8ef208276c8af4ef7ddfb9ebffea` |
| `untouched-head-std-day-scored.json` (standard day) | `dfc5b04fbb6ecef937162272a9ee3f43f090746d1f1af7a59be5657f6b736ae3` |

---

## 3. Gate 1 & Gate 2 Live Benchmark Results on `df9e9dce…`

### Gate 1 — Airframe-Grouped Recovery Split (`node scripts/eval-recovery-split.mjs`)

Source manifest: `docs/internal/2.2-validation/wave1-recovery-audit.json` (SHA-256 `f795e135678611f2a161b7a2cb41416494b64c5fba0e3311e1ffbb7dbb9a836c`) split by `recovery-airframe-split.v1.json`:

| Partition (Airframes / Rows) | DD Drogue (Bias / MAE, m/s) | Collegiate Main (Bias / MAE, m/s) | Single-Deploy Main (Bias / MAE, m/s) | Clean Touchdown (Bias / MAE, m/s) |
| --- | ---: | ---: | ---: | ---: |
| **Tuning** (10 af / 33 rows) | `+1.64` / `4.46` (`n = 9`) | `−2.82` / `2.82` (`n = 4`) | `+0.56` / `0.64` (`n = 15`) | `+0.24` / `1.01` (`n = 24`) |
| **Held-Out** (10 af / 23 rows) | `−2.59` / `5.17` (`n = 8`) | `−0.84` / `2.51` (`n = 7`) | `+0.78` / `0.78` (`n = 10`) | `−0.03` / `1.17` (`n = 16`) |

**Disposition:** **HOLD** (`Engineering model`). Dual-deploy drogue MAE (`5.17 m/s > 2.5 m/s`) and collegiate main MAE (`2.51 m/s > 1.5 m/s`) on held-out airframes remain above promotion targets.

### Gate 2 — 3-Estimator Coast Drag Calibration Benchmark (`scripts/benchmark-coast-estimators.mjs`, WASM `df9e9dce…`)

Executed across all 6 multi-flight DOFPro airframes (`minidx3-mod`, `minidx3-std`, `top-shot`, `adventurer`, `emerald-streak`, `vulcanite-std`):

| Estimator | Eligible | Abstention | Eligible Raw MAE | Calibrated MAE | Improvement | Worst Airframe Δ | Gate 2 Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `altitude-derivative` | `2/6` | `66.7 %` | `20.80 %` | `9.98 %` | `+10.82 pp` | `−2.77 pp` | **HOLD** (`eligible < 6`, `abstention > 25 %`) |
| `energy-integral` | `3/6` | `50.0 %` | `15.68 %` | `10.04 %` | `+5.65 pp` | `+8.60 pp` | **HOLD** (`eligible < 6`, `abstention > 25 %`, `vulcanite-std` regression `> 2.0 pp`) |
| `velocity-integral` | `3/6` | `50.0 %` | `15.68 %` | `10.47 %` | `+5.21 pp` | `+9.61 pp` | **HOLD** (`eligible < 6`, `abstention > 25 %`, `vulcanite-std` regression `> 2.0 pp`) |

**Disposition:** **HOLD** (`Engineering model`). Cumulative integral estimators increase eligibility from `2/6` to `3/6` (`minidx3-mod` `35.12 → 11.75 %`, `top-shot` `6.48 → 4.31 %`), but still abstain on `50 %` and regress `vulcanite-std` (`5.45 → 14.05 %` / `15.06 %`). `CalibrationCard` stays cleanly on `Engineering model`.

---

## 4. Finalized 14-Pill UI Provenance Inventory (`provenanceAudit.test.ts`)

| Tier | Audited Surfaces (14 total `<ProvenancePill />` sites) |
| --- | --- |
| **Dynamic (`Benchmarked` in scope, else `Engineering model`)** | `Flight.tsx` (ascent apogee & regime band), `Aero.tsx` (built-up drag sweep inside `M ≤ 2.50`) |
| **`Engineering model`** | `Aero.tsx` (Stability, Fin Flutter), `Flight.tsx` (Monte Carlo), `Recovery.tsx`, `RecoveryMapPanel.tsx` (nominal & off-nominal envelopes), `ThermalPanel.tsx` (`M 0–6`), `StructuralPanel.tsx` (Max-Q SP-8007), `Verify.tsx`, `CalibrationCard.tsx`, `RecoveryCard.tsx` (4F BP with mandatory ground-test warning) |
| **`Labs`** | `BatesPanel.tsx` (3D/mixed grains, `.ric`, CEA2, SRAD 6-DOF bridge with mandatory static-test warning) |

---

## 5. Remaining External Field-Data Gates (Post-Finalization Research Track)

1. **Gate 0 (GPS & KDE landing zones):** Prospective `T − 3 h` forecast-led launches (`n ≥ 10` pilot → `n ≥ 20` confirmation, one-sided 80 % Clopper–Pearson LCB `≥ 75 % / 80 %`, matched sharpness `≤ 0.50×`).
2. **Gate 1 (Recovery descent rates):** Pass all strata simultaneously on held-out airframes + fresh blind hardware-event-aligned dual-deploy flights.
3. **Gate 2 (1-flight drag calibration):** `≥ 6` multi-flight subsonic airframes passing `≤ 25 %` abstention, `≥ 2.0 pp` MAE improvement, and `≤ 2.0 pp` worst-case regression.
4. **Gate 3 (Multi-class & high-Mach apogee):** Accumulate `≥ 3` fresh outcome-blind qualifying vehicles per class (freeform `1/3`, two-stage, airbrakes, steep boattail, LPR, `M > 2.5`) screened via `scripts/blind-cohort/validate-prereg-intake.mjs` before widening `src/evidence/validationScope.ts`.
