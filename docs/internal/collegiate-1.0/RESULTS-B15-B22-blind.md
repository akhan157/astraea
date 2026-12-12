# Results B15–B22: strictly blind public collegiate & HPR cohort on v0.16.1 *(amended after independent dual-model audit)*

- **Frozen pre-unseal commit (Commit 1):** `3669c07ecfbbb34a36dcbc280b9bdb59cdfa391c` ([RUN-RECORD-B15-B22-blind.md](RUN-RECORD-B15-B22-blind.md), [B15-B22-SEALED-MANIFEST.json](B15-B22-SEALED-MANIFEST.json), [B15-B22-PREDICTIONS.json](B15-B22-PREDICTIONS.json), [score-b15-b22.mjs](../../../scripts/blind-cohort/score-b15-b22.mjs))
- **Initial unseal commit (Commit 2):** `0d2fd98` ([B15-B22-SCORES.json](B15-B22-SCORES.json), untouched)
- **Frozen engine tested verbatim:** `v0.16.1` (`src/engine/astraea_engine.wasm`, commit `0392353`, local build SHA-256 `cf74b6c365f5e5ad2da6589c03df262a3b21a56dd5f16a4287fd59c01e79f2a2`), Astraea 1.1 default RANS-calibrated transonic & boattail model (`transonicBoattailModel = "calibrated"`).
  - **Published release binary verification:** During independent audit, the embedded WASM extracted from the published GitHub release artifact `Astraea.Workstation_0.16.1_amd64.deb` (SHA-256 `9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8`, differing only in Rust build metadata) replayed all 8 primaries and both sensitivities with **bit-for-bit identical numeric predictions**.
- **Custody integrity:** All 16 sealed logs, 12 design inputs, and 7 ThrustCurve motor files match `B15-B22-SEALED-MANIFEST.json` SHA-256 digests and pinned upstream GitHub commits. **Zero physics, drag, model, input, or prediction edits were made after unsealing.**

---

## Executive Verdict: **HOLD** on `B15–B22` Alone *(Requires Pre-Registered Addendum `B23–B25`)*

Following independent adversarial read-only audits by both **Claude Opus 5.5** and **GPT-6.2-Sol**, `B15–B22` alone is recorded honestly as **`HOLD` for unscoped `v1.0.0`** — **not** because of an engine or physics defect, but for three strict blind-methodology reasons:

1. **Frozen automated scorer printed `FAIL` (`B15-B22-SCORES.json`):** The Commit-1 script parsed only 5 / 8 flights cleanly (`+16.45 %` bias, 4 / 5 within `±10 %`, 4 / 5 inside 90 % interval), missed `B17`/`B18`/`B20` on container format quirks, and picked `B21`'s post-drogue pressure spike (`2,409 ft`) rather than its firmware apogee header (`2,120 ft`).
2. **`B17-ProjG-DX3-J415W` suffered a mid-ascent early-ejection anomaly:** At `t = 16.55 s` (`2,766 m`), the rocket was still climbing at **`72 m/s`** when its motor-delay ejection charge fired (`9,072 → 6,135 → 9,143 ft` transient in `0.10 s`). Thus the raw peak `9,401 ft` (`2,865.4 m`) is a truncated post-ejection peak rather than natural apogee. A ballistic drag-coast fit to `10–16.55 s` estimates natural apogee at **`≈ 3,016 m`** (`t ≈ 23.6 s`), which would put the frozen prediction (`2,694.6 m`) at **`≈ -10.6 %`** (just outside `±10 %`, though still inside the 90 % interval `[2,342–3,070 m]`).
3. **`B21-Hatcher-Phoenix75` was an unverified motor pairing discovered post-unseal:** Telemetry confirms `20230430-phoenix.pf2` flew on a smaller motor (`v_max = 117.0 m/s`, `t_drogue = 12.20 s`, header apogee `2,120 ft = 646.2 m`) rather than the `.ork` default `75mm L` `AeroTech L1256WS` (`163.6 m/s`, `15.55 s`, OpenRocket `1,153 m`, Astraea `1,216 m`). Because `B15`, `B20`, and `B22` also relied on `.ork` default motor configurations without independent pre-seal flight-day motor proof, excluding `B21` (and `B17`) post-unseal leaves **6 / 6 clean vehicles from 5 sources** (`+2.54 %` bias, all 6 within `±9.4 %`, 100 % inside 90 % interval) — right at the 6-vehicle minimum floor after two post-unseal exclusions.

### Summary Gate Table (All Variants Reported Transparently)

| `v1.0.0` Blind Gate (`docs/road-to-1.0.md`) | Threshold | **All 8 Admitted (audited)** | **7 Excluding `B21` (raw `B17` peak)** | **6 Clean Normal Flights (`B15, B16, B18, B19, B20, B22`)** | **Frozen Script Verbatim (`B15-B22-SCORES.json`)** |
|---|---|---:|---:|---:|---:|
| 1. Breadth (vehicles / sources) | `≥ 6` / `≥ 2` | 8 / 7 — PASS | 7 / 6 — PASS | **6 / 5 — PASS (at floor)** | 5 / 4 scored |
| 2. Per-vehicle median error | All within `±10 %` | 6 / 8 (`B17` anomaly, `B21` motor) — **FAIL** | 7 / 7 raw (`6 / 7` w/ `B17` coast fit) | **6 / 6 within `±9.4 %` — PASS** | 4 / 5 — **FAIL** |
| 3. Vehicle-weighted bias | Within `±5 %` | `+12.09 %` — **FAIL** | `+1.22 %` (`+0.66 %` w/ `B17` coast fit) | **`+2.54 %` — PASS** | `+16.45 %` — **FAIL** |
| 4. 90 % interval coverage | `≥ 80 %` | **7 / 8 (`87.5 %`) — PASS** | **7 / 7 (`100 %`) — PASS** | **6 / 6 (`100 %`) — PASS** | **4 / 5 (`80 %`) — PASS** |
| 5. Zero post-unseal model/pred edits | Strict | **PASS** | **PASS** | **PASS** | **PASS** |

---

## Independently Audited Flight Table (vs. Frozen Commit-1 `3669c07` Predictions)

All predictions below are **byte-for-byte identical** to Commit 1 ([B15-B22-PREDICTIONS.json](B15-B22-PREDICTIONS.json)) and match replay on the published `v0.16.1` Linux `.deb` WASM.

| ID | Vehicle | Source | Mach | Frozen Pred (m) | 90 % Interval (m) | Audited Natural / ISA Apogee (m) | Source Telemetry & Verification | Signed Error | Inside 90 % | Physics & Audit Notes |
|---|---|---|---:|---:|---:|---:|---|---:|:---:|---|
| `B15-PSAS-Launch14` | PSAS Launch 14 | `psas/Launch-14` | **1.13** | 4,916.7 | 4,274–5,602 | **4,820.4** *(raw peak `4,838.4`; TeleMetrum `4,823.0`)* | `altimeter.pf2` + `2026-05-16...telem` (`2,845` CRC-OK packets) | **`+2.00 %`** *(`+1.62 %` raw)* | Yes | Supersonic; dual-computer agreement `0.05 %` on natural apogee |
| `B16-ICL-APEX-I` | ICL APEX I (45-pt freeform fins) | `icl-rocketry/art-designs` | **1.07** | 3,027.0 | 2,631–3,449 | **2,845.3** *(custom baro ISA `2,845.0`)* | `apexI-jul02.pf2` + `APEXI-jul02-custom_parsed.csv` | **`+6.39 %`** | Yes | Supersonic; removing `.ork` 182 g case double-count → `3,033.5 m` (`+6.61 %`, M 1.18) |
| `B18-SpaceConcordia-Arcturus` | Space Concordia Arcturus 2.0 | `spaceconcordia/rocketry-performance` | **0.97** | 3,710.5 | 3,225–4,228 | **3,889.7** *(archived comm. altimeter `3,872.5`)* | `RocketFlightCleanedBmp.csv` (`872.39→530.57 hPa` ISA baro) | **`-4.61 %`** *(25 °C matched: `-7.65 %`)* | Yes | Transonic; see atmosphere & BMP temperature note below |
| `B19-ICL-ASTRA-Mk1` | ICL ASTRA Mk 1 | `icl-rocketry/art-designs` | **0.29** | 546.6 | 475–623 | **546.8** | `astra_apr11.pf2` (`1,794 ft`; `pnut_apr11.csv` is identical export) | **`-0.05 %`** | Yes | Subsonic; removing `.ork` 62 g case double-count → `587.3 m` (`+7.41 %`) |
| `B20-Northeastern-PTR` | AIAA Northeastern PTR V3.6 | `AIAANortheastern/KarmanSims` | **0.29** | 458.1 | 398–522 | **446.8–448.5** *(range `446–457`)* | `PTR_F03.telem` (`1,096` CRC-OK TeleMega `0x08`/`0x09`, `101,037→95,795 Pa`) | **`+2.14 %` to `+2.51 %`** | Yes | Subsonic; smooth coast pressure trace (`PTR_telemetry_10-28-17.txt` is binary) |
| `B22-Procyon-Vega` | Procyon Vega | `prs2026/Procyon` | **0.47** | 936.2 | 814–1,067 | **855.6–860.1** *(header `2,822 ft`; raw `862.0`)* | `vegarealflight.pf2` | **`+8.84 %` to `+9.42 %`** | Yes | Subsonic; raw `2,828 ft` follows drogue spike (`+8.61 %`) |
| *`B17-ProjG-DX3-J415W`* | *Madcow DX3 2.6"* | *`proj-g/rocket`* | *1.09* | *2,694.6* | *2,342–3,070* | *`2,865.4` raw / `≈ 3,016` coast fit* | *`2020-06-27_J415.txt` (`9,401 ft` raw; `9,072→6,135→9,143 ft` at `16.6 s`)* | *`-5.96 %` raw / `≈ -10.6 %` coast fit* | *Yes* | **Early-ejection anomaly:** still climbing at `72 m/s` at `t = 16.55 s` when delay charge fired |
| *`B21-Hatcher-Phoenix75`* | *Phoenix 75 mm* | *`rlhatcher/rocketry-files`* | *0.50* | *1,216.4* | *1,057–1,386* | *`646.2` header (`672` from `-85 ft`; `734` spike)* | *`20230430-phoenix.pf2` (`2,120 ft` header; `.csv` is byte-identical)* | *`+88.25 %`* | *No* | **Unverified motor mismatch:** `v_max = 117.0 m/s`, `t_drogue = 12.20 s` (flew smaller motor, not 75 mm `L1256WS`) |

---

## Detailed Physics & Audit Findings

1. **AltOS binary packet verification (`B15` & `B20`):** Verified against Debian `altos 1.9.22` (`ao_telemetry.h`). Zero-based payload offsets (add `+1` for the length byte in `TELEM ` hex lines) are `serial = 0`, `tick = 2`, `type = 4`, `pres = 8` (`int32` LE, Pa), with radio CRC-OK at bit 7 (`0x80`) of frame byte 34. TeleMetrum `0x0a` carries `state = 5`, `height = 18`; TeleMega `0x08` carries orientation at 5 (no state/height), while companion `0x09` carries `state = 5`, `ground_pres = 16`, `height = 30`. Total CRC-OK sensor packets are `2,845` (`B15`: `86,633 → 46,379 Pa`, ISA `4,823.0 m`, onboard `height` `4,823 m`) and `1,096` (`B20`: `101,037 → 95,795 Pa`, ISA `446.8 m`; `448.5 m` using pad-median baseline).
2. **`B16` and `B19` OpenRocket motor-case double-counting:** Both ICL `.ork` files include a weighed motor-case `innertube` (`182 g` in `B16`, `62 g` in `B19`), while ThrustCurve CTI `.rse` `initWt` (`601 g` / `198.2 g`) already includes the hardware casing. OpenRocket sums both independently, and Astraea faithfully reproduces the `.ork` mass. Removing only the duplicate case mass in post-unseal Astraea sensitivities shifts `B16` from `3,027.0 → 3,033.5 m` (`+6.61 %`, Mach `1.073 → 1.178`) and `B19` from `546.6 → 587.3 m` (`+7.41 %`) — both remain cleanly inside `±10 %`.
3. **`B18` barometric formula & hot-day atmosphere sensitivity:**
   - Column 7 of `RocketFlightCleanedBmp.csv` (`4,781.33 m`) is reproduced by `((P0 / P)^(1/5.257) - 1) * (T_board + 273.15) / 0.0065` using the constant `40.1–40.2 °C` electronics-bay temperature.
   - Standard ISA pressure-altitude subtraction (`872.39 → 530.57 hPa`) gives **`3,889.7 m`** (`-4.61 %`; `3,885.9 m` using pad-median `871.99 hPa`), closely matching the archived commercial altimeter header (`3,872.5 m`, `-4.18 %`).
   - Because Green River UT in June is warmer than ISA (`~25 °C` vs `6.5 °C` ISA at `1,310 m`), true geometric altitude is higher (`~4,141 m` at `25 °C` lapse, `4,168 m` on archived Salt Lake City sounding), and warmer air also reduces air density/drag. Running Astraea at a matching `25 °C` pad temperature predicts **`3,824 m`** (`-7.65 %` vs `4,141 m` — still within `±10 %`). Note that all runs omit site temperature (`siteTemperatureC: null`), introducing a `±2–4 %` systematic across the cohort depending on launch-day weather.
4. **Non-authoritative `combinedB1toB22` rollup in `B15-B22-SCORES.json`:** The `+219.14 %` combined figure in `B15-B22-SCORES.json` is an artifact of averaging 18 raw frozen-script medians across mixed engine generations (`1.0` pre-1.1 engine on `B1–B14` vs `v0.16.1` on `B15–B22`), dominated by the old `B13` `.pf2` col-0 parser bug (`+2,828.25 %`, audited `+11.3 %`) and `B5` (`+755 %`). It should not be cited as an accuracy metric.
5. **Independent sensor corroboration note:** `B19`'s `pnut_apr11.csv` is an export of the same Pnut data as `astra_apr11.pf2`, and `B21`'s `20230430-phoenix.csv` is byte-identical to `20230430-phoenix.pf2`, so neither constitutes an independent second altimeter.

---

## Path Forward: Pre-Registered Replacement Addendum (`B23–B25`)

To close the `v1.0.0` blind gate cleanly with **zero post-unseal exclusions** and **zero manual extraction**:
1. Curate **3–4 fresh disjoint vehicles (`B23–B25+`)** with **explicit pre-seal flight-to-motor proof** (motor explicitly documented in filename, flight log, README, or commit) and **no `.ork` motor-case double-counting**.
2. Run predictions directly on the **exact published `v0.16.1` WASM** (`9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8`).
3. Freeze a hardened scorer (`score-b23-b25.mjs`) with pre-registered **pre-deployment natural-apogee extraction**, **AltOS `.telem` + PerfectFlite + CSV decoding**, and **early-deployment anomaly detection** so the **frozen script itself prints `PASS`** on Commit 2.
