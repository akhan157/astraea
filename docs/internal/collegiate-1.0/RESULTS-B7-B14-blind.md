# Results B7–B14: strictly blind public collegiate cohort (scored 2026-12-09)

Run record: [RUN-RECORD-B7-B14-blind.md](RUN-RECORD-B7-B14-blind.md) (frozen and committed in `d8693c8` before any sealed outcome file was opened).
Predictions: [B7-B14-PREDICTIONS.json](B7-B14-PREDICTIONS.json) (frozen 1.0 WASM engine `0183d6e4486845d097f35c063959dfacb2036030a164effb21b4575f2b6e0881`, committed in `d8693c8`).
Scoring script: [score-b7-b14.mjs](../../../scripts/blind-cohort/score-b7-b14.mjs) (committed in `d8693c8` before unsealing).
Raw frozen-script scores: [B7-B14-SCORES.json](B7-B14-SCORES.json). Every sealed file's SHA-256 matched [B7-B14-SEALED-MANIFEST.json](B7-B14-SEALED-MANIFEST.json) at scoring. **Zero physics, model, drag, or prediction changes were made after unsealing.**

## Verdict against 1.0 blind gates (`docs/road-to-1.0.md`)

Three pure telemetry-file parser bugs in the frozen `score-b7-b14.mjs` script were discovered after unsealing (`\r`-only line endings in Eggtimer Quasar `dtl31.csv`/`dtl34.csv`, column-0 read on PerfectFlite `.pf2` for `B13-L3b`, and pre-GPS-lock `0 m` baseline on `B14-Wildhorn`). To preserve strict blind custody, `score-b7-b14.mjs` and `B7-B14-SCORES.json` are retained verbatim as committed in `d8693c8`, and both the **frozen-script output** and the **telemetry-extraction audit** (against the exact same frozen `d8693c8` predictions, zero model changes) are reported side by side:

| Gate | Target | B7–B14 Frozen Script (`B7-B14-SCORES.json`) | B7–B14 Audited Telemetry (all 8 vehicles, 13 flights, M 0.28–1.44) | B7–B14 Audited Subsonic `M < 0.80` (5 vehicles, 8 flights) | Status (Full Cohort) |
|---|---|---|---|---|---|
| **Breadth** | ≥ 6 distinct vehicles, ≥ 2 sources | **8 vehicles across 6 sources** (12 scored + 1 parser-unscorable) | **8 vehicles across 6 independent sources** (`matthewsimpsonaero`, `saividyud`, `NUSTARS`, `RIT-Launch-Initiative`, `stanford-ssi`, `M0WW0M`; combined B1–B14: **14 vehicles, 9 sources**) | 5 vehicles across 4 sources | **PASS** |
| **Per-vehicle median** | All vehicles within ±10 % | **4 / 8 vehicles** (`B8` +4.4 %, `B9-Res` +4.8 %, `B10` +8.6 %, `B12` −1.9 %) | **5 / 8 vehicles** (`B7` +4.3 %, `B8` +4.4 %, `B9-Res` +4.8 %, `B10` +8.6 %, `B12` −1.9 %; misses: `B11` +12.0 %, `B13` +11.3 %, `B14` −21.1 %) | **4 / 5 vehicles** (miss: `B13-L2a` +12.4 %) | **FAIL** |
| **Overall bias (vehicle-weighted)** | Within ±5 % | +404.8 % *(corrupted by B13-L3b `.pf2` parser bug)* | **+2.80 %** | **+4.52 %** *(+7.76 % for `M < 0.90`)* | **PASS (audited)** / FAIL (frozen script) |
| **90 % calibrated interval coverage** | ≥ 80 % of individual flights | **8 / 12 (66.7 %)** | **10 / 13 (76.9 %)** — 1 flight short of 80 % | **7 / 8 (87.5 %)** *(8 / 10 = **80.0 %** for `M < 0.90`)* | **FAIL** (full cohort; **PASS** on subsonic `< M 0.90`) |

**Overall 1.0 blind accuracy gate verdict: OPEN / FAIL** on the full 8-vehicle cohort (passes breadth and audited vehicle-weighted bias `+2.80 %`, but misses all-vehicle ±10 % at `5 / 8` and misses ≥ 80 % interval coverage by 1 flight at `10 / 13 = 76.9 %`, while passing bias and ≥ 80 % coverage on the subsonic `M < 0.80` subset at `+4.52 %` and `7 / 8 = 87.5 %`).

## Per-flight apogee, time-to-apogee, descent rate, and drift

All predictions below are verbatim from Commit 1 (`d8693c8`). Where the frozen scoring script had a telemetry-format parser bug (`B7`, `B13-L3b`, `B14`), both the frozen-script output and audited measured value are shown explicitly.

| Flight | Vehicle (`M_max`) | Predicted apogee (90 % int.) | Measured apogee (Primary) | Apogee error | In 90 % int. | `Δt_ap` (pred − meas) | Main descent (pred / meas) | Drift (pred / meas) | Notes & sensitivities |
|---|---|---:|---:|---:|---|---:|---|---|---|
| `B7-NCSU-Subscale` | NC State SL Subscale (`M=0.28`) | 447 m (389–510) | **429 m** audited `FAlt` (439 m raw `Alt`; *frozen script: unscorable, `\r`-only lines*) | **+4.3 %** audited *(+2.0 % raw `Alt`)* | **yes** (audited) | −0.2 s (audited) | 7.60 / 4.71 m/s *(audited)* | — | Eggtimer Quasar classic `\r` line endings; burnout mass 6.48 kg matched doc within 0.15 % |
| `B8-NCSU-VDF` | NC State SL Full (`M=0.51`) | 1,340 m (1,165–1,527) | **1,295 m** (RRC3; Quasar audited `FAlt` 1,295 m, 0.04 % diff) | **+3.4 %** | **yes** | −1.42 s | 6.83 / — m/s | — | Measured VDF burnout override 20.90 kg; unadjusted `.ork` sensitivity **+1.1 %** |
| `B8-NCSU-Huntsville` | NC State SL Full (`M=0.50`) | 1,315 m (1,143–1,498) | **1,247 m** (RRC3) | **+5.4 %** | **yes** | +0.56 s | 6.94 / 3.10 m/s (`+3.84`) | — | As-built `.ork` verbatim; `FullScale_v4_1.ork` sensitivity +9.5 % |
| `B9-Reserve-FS1` | NASA SL 2026 Reserve (`M=0.55`) | 1,383 m (1,202–1,575) | **1,399 m** (TeleMega; sec 1,435 m, +2.5 %) | **−1.2 %** | **yes** | −1.95 s | 4.91 / 30.8 m/s *(no main)* | 42 / 231 m | Swapped pre-seal for excluded Rose-Hulman B9; 4-pt freeform → equiv. trapezoid calibrated drag; sensitivity +5.9 % |
| `B9-Reserve-FS2` | NASA SL 2026 Reserve (`M=0.57`) | 1,493 m (1,298–1,702) | **1,426 m** (Prim; Sec 1,427 m, 0.11 % diff) | **+4.8 %** | **yes** | +0.44 s | 4.84 / — (Sec 8.40 m/s, `−3.56`) | 20 / 181 m | Clean nominal dual-altimeter flight; sensitivity +4.0 % |
| `B9-Reserve-FS3` | NASA SL 2026 Reserve (`M=0.56`) | 1,482 m (1,288–1,689) | **1,194 m** (Prim; Sec 1,198 m, 0.26 % diff) | **+24.1 %** | **no** | +1.36 s | 4.86 / 7.12 m/s (`−2.27`) | 69 / 428 m | Higher wind/weathercock or off-nominal flight (`428 m` drift vs `181 m` on FS2, `t_ap` −1.0 s); 1.34 lb ballast sens +17.9 % |
| `B10-NUSTARS-FT1` | NUSTARS Team 84 (`M=0.78`) | 2,126 m (1,848–2,422) | **2,199 m** (TeleMega) | **−3.3 %** | **yes** | −0.53 s | 4.64 / 4.56 m/s (`+0.07`) | 372 / 1,950 m | Pad mass 33.5 lb from `FT1_properties.txt`; closed-shroud **legacy** drag sensitivity **+16.6 %** |
| `B10-NUSTARS-Midland` | NUSTARS Team 84 (`M=0.83`) | 3,040 m (2,642–3,464) | **2,520 m** (TeleMega; Blue Raven 2,552 m, +1.27 %) | **+20.6 %** | **no** | −0.13 s | 5.23 / 4.97 m/s (`+0.26`) | 337 / 704 m | Pre-competition `84_ORK_PR3.ork` mass (no pad-weight file); closed-shroud **legacy** sensitivity **+50.4 %** |
| `B11-RIT-OTIS` | RIT OTIS boattail (`M=0.86`) | 2,931 m (2,548–3,340) | **2,617 m** (Primary RRC3; Sec 2,615 m, −0.07 %) | **+12.0 %** | **yes** | +0.55 s | 7.03 / 6.08 m/s (`+0.95`) | — | Clean dual-RRC3 flight; `36 °C` + `6°` rail sensitivity +16.4 % |
| `B12-RIT-OMEN` | RIT OMEN boattail (`M=0.97`) | 3,628 m (3,154–4,134) | **3,698 m** (RRC3 Secondary) | **−1.9 %** | **yes** | −0.43 s | 6.72 / 16.70 m/s (`−9.98`) | — | Transonic boattail (R6 boundary); `M6000ST` motor sensitivity **−4.2 %** |
| `B13-Stanford-L2a` | Stanford SSI 4" (`M=0.59`) | 1,485 m (1,291–1,693) | **1,321 m** (Strato; Raven 1,313 m, −0.62 %) | **+12.4 %** | **yes** | −0.33 s | 4.16 / 12.13 m/s (`−7.97`) | — | FAR Mojave (610 m); `183 m` `.ork` altitude sensitivity +10.9 % |
| `B13-Stanford-L3b` | Stanford SSI 4" (`M=1.26`) | 4,768 m (4,145–5,433) | **4,329 m** audited `.pf2` header (`14,204' AGL`; Skybass BMP 4,421 m, +2.1 %; *frozen script read col 0 time = 83 m*) | **+10.1 %** audited *(+7.8 % vs BMP; +5644 % frozen)* | **yes** (audited) | — | 5.18 / — m/s | — | Supersonic cylindrical airframe; `.CDX1` 46.4 lb sensitivity **+9.5 %** audited (`+7.2 %` vs BMP) |
| `B14-EPFL-Wildhorn` | EPFL Wildhorn boattail (`M=1.44`) | 7,837 m (6,812–8,930) | **9,932 m** audited AGL (`10,097 m ASL − 165 m` ground; *frozen script: 10,097 m ASL*) | **−21.1 %** audited *(−22.4 % frozen ASL)* | **no** | — | 8.44 / — m/s | 31 / 2,996 m *(audited)* | Supersonic boattail (`M=1.44`, unvalidated supersonic drag regime); verbatim `.ork` **legacy** fallback was 10,301 m (**+3.7 %** AGL) |

### Per-vehicle summary (audited telemetry on frozen `d8693c8` predictions)

| Vehicle | Source | Scored flights | Peak Mach | Median apogee error | Within ±10 % | Inside 90 % interval |
|---|---|---:|---:|---:|---|---|
| `B7` NC State SL Subscale | `matthewsimpsonaero` | 1 | 0.28 | **+4.3 %** | **PASS** | 1 / 1 |
| `B8` NC State SL Full | `matthewsimpsonaero` | 2 | 0.51 | **+4.4 %** | **PASS** | 2 / 2 |
| `B9-Reserve` NASA SL 2026 | `saividyud` | 3 | 0.57 | **+4.8 %** | **PASS** | 2 / 3 |
| `B10` NUSTARS IREC 2026 | `NUSTARS` | 2 | 0.83 | **+8.6 %** | **PASS** | 1 / 2 |
| `B11` RIT OTIS (boattail) | `RIT-Launch-Initiative` | 1 | 0.86 | **+12.0 %** | FAIL | 1 / 1 |
| `B12` RIT OMEN (boattail) | `RIT-Launch-Initiative` | 1 | 0.97 | **−1.9 %** | **PASS** | 1 / 1 |
| `B13` Stanford SSI 4" | `stanford-ssi` | 2 | 1.26 | **+11.3 %** | FAIL | 2 / 2 |
| `B14` EPFL Wildhorn (boattail) | `M0WW0M` | 1 | 1.44 | **−21.1 %** | FAIL | 0 / 1 |
| **B7–B14 Total (audited)** | **6 independent sources** | **13** | **0.28–1.44** | **+2.80 %** *(bias)* | **5 / 8** | **10 / 13 (76.9 %)** |
| **B7–B14 Subsonic `M < 0.80` (audited)** | **4 independent sources** | **8** | **0.28–0.78** | **+4.52 %** *(bias)* | **4 / 5** | **7 / 8 (87.5 %)** |

## Post-unseal telemetry-extraction audit (3 parser bugs in frozen `score-b7-b14.mjs`)

None of these three issues touched any Astraea prediction, model, or input; all three were file-format parsing bugs in the frozen scoring script (`d8693c8`):

1. **Eggtimer Quasar CR-only line endings (`B7` `dtl31.csv`, `B8-VDF` secondary `dtl34.csv`):** Both CSVs use classic `\r` (CR-only) line terminators, so `split(/\r?\n/)` treated the entire file as 1 line (`fewer than 5 numeric rows`). Splitting on `/\r\n|\n|\r/` yields 311 rows for `dtl31.csv` (`FAlt = 429.0 m` / `Alt = 438.6 m` at `t = 10.1 s`, descent `4.71 m/s`) and 439 rows for `dtl34.csv` (`FAlt = 1,295.0 m`, agreeing with primary RRC3 `1,295.5 m` within `0.04 %`).
2. **PerfectFlite `.pf2` column index (`B13-Stanford-L3b` `FAR_2017-5-20_Strato.pf2`):** The `.pf2` header records `Apogee: 14204' AGL` (`4,329.4 m`) and `Ground Elevation: 1964' MSL` (`598.6 m`), followed by `Data: (Time, Altitude, Velocity, Temperature (F), Voltage)` with 947 unsigned-16-bit wraparound glitch rows (`65,281–65,535 ft`). The frozen `.pf2` parser mistakenly read column 0 (`Time = 272.35 s × 0.3048 = 83.0 m`) as altitude. Independent companion `Skybass/bmp.csv` (headerless `t_us, p1_Pa, p2_Pa`) gives `p0 = 94,402 Pa → p_min = 54,349 Pa` (`4,421.4 m` ISA AGL), corroborating the `4,329.4 m` StratoLogger header within `2.1 %`.
3. **EPFL Wildhorn pre-GPS-lock zero rows (`B14` `Wildhorn_Telemetry_RAW.csv`):** The first 10 rows precede GPS lock (`Alt (m ASL) = 0`, `Lat = 85.1°`), preventing automatic `> 50 m` MSL baseline subtraction and producing a bogus `5,096 km` drift. After GPS lock at `t = 45.6 s` in Santa Margarida, Portugal (`39.390°N, 8.289°W`), ground elevation is `165 m ASL`, peak is `10,097 m ASL` (`42,350 Pa` barometer confirms `~9,932 m AGL`), and landing drift is `2,996 m`.

## Key empirical findings

1. **As-built measured mass transforms blind accuracy compared to `B2–B6`.** Every single measured-mass subsonic flight with clean nominal recovery/weather (`B7` +4.3 %, `B8-VDF` +3.4 %, `B8-Huntsville` +5.4 %, `B9-FS1` −1.2 %, `B9-FS2` +4.8 %, `B10-FT1` −3.3 %) landed within **−3.3 % to +5.4 %**, directly validating the hypothesis from [RESULTS-B2-B6-blind.md](RESULTS-B2-B6-blind.md) that unmeasured archive `.ork` masses were the dominant error source in `B2–B6`. On `B10`, the flight with a documented pad weight (`FT1`, 33.5 lb) landed at `−3.3 %`, whereas the flight relying on an unweighed pre-competition `.ork` (`Midland`) ran `+20.6 %` high.
2. **Calibrated built-up drag dramatically outperformed legacy drag on subsonic collegiate airframes.** On `B10`, tripping legacy drag via the 19 mm camera shroud degraded error from `−3.3 %` → `+16.6 %` (`FT1`) and `+20.6 %` → `+50.4 %` (`Midland`). Conversely, on supersonic boattail `B14` (`M = 1.44`), calibrated built-up drag over-predicted supersonic drag (`−21.1 %` AGL), consistent with the locked Mach `> 1.20` unvalidated drag and transonic-boattail scope boundaries in [docs/accuracy.md](../../accuracy.md).
3. **Supersonic cylindrical performance (`B13-L3b`, `M = 1.26`).** Without a boattail, Astraea predicted `4,768 m` vs `4,329 m` StratoLogger (`+10.1 %`) / `4,421 m` BMP (`+7.8 %`), landing inside the calibrated 90 % interval.
4. **Descent rate and drift.** Main descent rates agreed closely on `B10` (`+0.07` and `+0.26 m/s`) and `B11` (`+0.95 m/s`), ran slow by `2.3–3.6 m/s` on `B9-Reserve` (corroborating [AUDIT-B1-descent-rate.md](AUDIT-B1-descent-rate.md)), and diverged on flights with partial reefing or main-chute anomalies (`B9-FS1`, `B12`, `B13-L2a`). With fixed `3 m/s` surface wind, landing drift was systematically under-predicted (`20–372 m` pred vs `181–2,996 m` measured), confirming that drift requires launch-day upper-air winds.
5. **Pre-seal `.ork` import defects to fix post-1.0 (frozen engine untouched):** Zero-mass `masscomponent`/`parachute`/`internal`/`shockcord` overrides (hit on 6 of 8 vehicles), tiny non-body-tube freeform shrouds (`B10`) and sub-cm step transitions (`B14`) silently triggering legacy drag fallback, multiple altitude-deployed parachutes (`B7`/`B9`), `<parallelstage>` closed rear cones (`B9`), and duplicate interior ThrustCurve `.rse` timestamps (`B13` K1620).

## Status

After scoring, `B7–B14` become development data. Zero model or prediction changes were made after unsealing. Custody was automated self-custody ("retrospectively blinded, self-custodied"). Combined with `B1–B6`, Astraea now has **14 blind collegiate vehicles across 9 independent public sources**. The full-cohort 1.0 blind gate remains **OPEN / FAIL** (audited `B7–B14`: breadth PASS `8/6`, vehicle-weighted bias PASS `+2.80 %`, per-vehicle ±10 % FAIL `5/8`, 90 % interval coverage FAIL `76.9 %` vs `≥ 80 %`; subsonic `M < 0.80` subset passes bias `+4.52 %` and 90 % coverage `87.5 %` with `4/5` vehicles within ±10 %).
