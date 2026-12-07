# Results B2–B6: quarantined public collegiate blind cohort (scored 2026-12-06)

Run record: [RUN-RECORD-B2-B6-blind.md](RUN-RECORD-B2-B6-blind.md) (frozen and committed in `d7a2618` before any sealed outcome file was opened).
Predictions: [B2-B6-PREDICTIONS.json](B2-B6-PREDICTIONS.json) (engine WASM SHA-256 `c315f3cf…`, committed in `d7a2618`).
Scoring script: [score-b2-b6.mjs](../../../scripts/blind-cohort/score-b2-b6.mjs) (committed in `d7a2618` before unsealing).
Raw scores: [B2-B6-SCORES.json](B2-B6-SCORES.json). Every sealed file's SHA-256 matched [B2-B6-SEALED-MANIFEST.json](B2-B6-SEALED-MANIFEST.json) at scoring. No model parameter or prediction was altered after unsealing.

## Verdict against 1.0 blind gates (`docs/road-to-1.0.md`)

| Gate | Target | Combined B1–B6 result | Status |
|---|---|---|---|
| **Breadth** | ≥ 6 distinct vehicles, ≥ 2 sources | **6 vehicles across 3 independent sources** (`UND-ARC`, `burnoutlabs`, `osu-bsli`) | **PASS** |
| **Per-vehicle median** | Within ±10 % | **1 of 6 vehicles** (`B1` +4.1 %; `B2` +26.0 %; `B3` +39.3 %; `B4` +99.9 %; `B5` +754.9 %; `B6` +104.3 %) | **FAIL** |
| **Overall bias (vehicle-weighted)** | Within ±5 % | **+171.4 %** across all 6 vehicles (+23.1 % across `B1–B3` only) | **FAIL** |
| **90 % calibrated interval coverage** | ≥ 80 % of individual flights | **2 of 9 scored flights (22.2 %)** — `B1-FRR`, `B1-FS2` only; **0 of 6** in `B2–B6` | **FAIL** |

## Per-flight apogee, time-to-apogee, descent rate, and drift

| Flight | Vehicle | Predicted apogee (90 % int.) | Measured apogee (Primary) | Apogee error | In 90 % int. | `Δt_ap` (pred − meas) | Main descent (pred / meas) | Drift (pred / meas) | Notes |
|---|---|---:|---:|---:|---|---:|---|---|---|
| `B2-Hyperion-II` | Hyperion II (`M=0.94`) | 3,592 m (3,122–4,093) | 2,852 m (Blue Raven; TeleMega 2,854 m, 0.09 % diff) | **+26.0 %** | **no** | +2.30 s | 5.48 / — m/s (TeleMega 1.19 m/s) | 994 / 1,592 m | Clean nominal transonic flight; sensitivity `v2` +27.5 %, 6 m/s wind +24.3 % |
| `B3-UND-SLI-2024-FS1` | UND SLI 2024 Full (`M=0.64`) | 1,792 m (1,558–2,042) | 1,338 m (Primary; Secondary 1,342 m, 0.27 % diff) | **+33.9 %** | **no** | +1.10 s | 5.70 / 8.39 m/s (`−2.69`) | — | Clean nominal flight; sensitivity `Emergency.ork` +10.9 % |
| `B3-UND-SLI-2024-NSL` | UND SLI 2024 Full (`M=0.64`) | 1,788 m (1,554–2,037) | 1,235 m (Huntsville raw) | **+44.7 %** | **no** | +1.32 s | 5.68 / 8.60 m/s (`−2.92`) | — | Clean nominal flight; sensitivity `Emergency.ork` +20.0 % |
| `B4-UND-SLI-2024-Scale` | UND SLI 2024 Scale (`M=0.29`) | 456 m (396–519) | 228 m (Stratologger) | **+99.9 %** | **no** | +2.98 s | 5.05 / 8.89 m/s (`−3.84`) | — | Predicted ~2× measured; likely as-flown motor or subscale mass mismatch vs `.ork` default `H268R` |
| `B5-UND-IREC-2024` | UND IREC 2024 30k (`M=1.88`) | 10,513 m (9,139–11,979) | 1,230 m (Primary, 264 samples, `t=1.67 s`); Secondary 3,582 m (`t=26.6 s`) | **+754.9 %** | **no** | +41.96 s | 8.84 / — m/s (Sec 9.90 m/s) | 1,922 / 22 m | Off-nominal flight / primary-secondary 191 % disagreement (secondary 3.58 km vs 10.5 km 30k prediction) |
| `B6-OSU-Nomad-Test` | OSU BSLI Nomad (`M=1.88`, legacy drag) | 11,980 m (10,414–13,651) | **unscorable** (`< 5` numeric `gps_alt` rows in raw telemetry CSV) | — | — | — | — | 1,216 / 263 m (TeleGPS) | Excluded from apogee score under frozen rule (no barometric altitude column; sparse GPS altitude) |
| `B6-OSU-Nomad-IREC` | OSU BSLI Nomad (`M=1.88`, legacy drag) | 11,980 m (10,414–13,651) | 5,863 m (EasyMini) | **+104.3 %** | **no** | +28.04 s | 7.00 / 5.25 m/s (`+1.75`) | — | Out-of-scope `freeformfinset` (legacy drag) + custom OpenMotor `O3267`; measured coast 21.3 s vs 49.4 s predicted |

## Key empirical findings

1. **Every scored `B2–B6` flight ran high — including clean nominal flights.** Even setting aside the off-nominal or out-of-scope flights (`B4`, `B5`, `B6`), the two cleanest nominal dual-altimeter vehicles (`B2-Hyperion-II` at `+26.0 %` and `B3-UND-SLI-2024-Full` at `+33.9 %` / `+44.7 %`) both exceeded the `±10 %` vehicle bar and fell outside the 90 % calibrated interval.
2. **Archived `.ork` files without measured as-flown pad weight, motor lot, airbrakes/finish, and site weather carry large unmodeled input discrepancies.** Notice `B3`'s `Emergency.ork` sensitivity cut the error from `+33.9 % / +44.7 %` to `+10.9 % / +20.0 %`, and `B4`/`B5`/`B6` showed 2×–8× discrepancies consistent with motor/configuration changes or off-nominal flights not recorded in the `.ork` filename. This underscores why **as-flown measured mass/CG overrides** and **documented pre-flight metadata** (not scraped `.ork` archives alone) are required for collegiate flight validation.
3. **Slow main-descent bias corroborated.** On all three clean NASA-SLI / Stratologger flights (`B3-FS1`, `B3-NSL`, `B4-Scale`), Astraea under-predicted main descent rate by **2.69–3.84 m/s** (`5.05–5.70 m/s` predicted vs `8.39–8.89 m/s` measured), directly confirming [AUDIT-B1-descent-rate.md](AUDIT-B1-descent-rate.md).
4. **Pre-unseal product value.** Running `B2–B6` before unsealing caught and fixed three real-world collegiate import bugs: ThrustCurve duplicate burnout timestamps (`engParser.ts`), OpenMotor `0 0.01` ignition floors (`engParser.ts`), and `0.0` component mass overrides (`astraea-core`, `astraea-engine`, `src/core/mass.ts`).

## Status

After scoring, `B2–B6` are development data. No model change was made in response. Custody was automated self-custody ("retrospectively blinded, self-custodied"). The 1.0 blind accuracy gate remains **FAIL / OPEN** — Astraea should **not** claim 1.0 blind accuracy closure until predictions on well-documented, measured-mass collegiate flights meet the ±10 % / ±5 % / ≥ 80 % bars.
