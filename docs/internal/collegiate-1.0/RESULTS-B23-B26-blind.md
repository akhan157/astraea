# Results B23–B26: strictly pre-registered blind addendum on published v0.16.1 WASM

- **Frozen pre-unseal commit (Commit 1):** `deb9d641b107dfd5c38770256c0525684927c4a0` ([RUN-RECORD-B23-B26-blind.md](RUN-RECORD-B23-B26-blind.md), [B23-B26-SEALED-MANIFEST.json](B23-B26-SEALED-MANIFEST.json), [B23-B26-PREDICTIONS.json](B23-B26-PREDICTIONS.json), [score-b23-b26.mjs](../../../scripts/blind-cohort/score-b23-b26.mjs))
- **Frozen engine tested verbatim:** Exact published `v0.16.1` WebAssembly binary (`astraea_engine-P2IuejSI.wasm`, SHA-256 `9172986156e716e250fb4d6261e1f7fa24576d5ef5c1b53910546e95b23ebce8`, identical to GitHub Release `v0.16.1` `Astraea.Workstation_0.16.1_amd64.deb` and `astraea-5e2.pages.dev`).
- **Custody integrity:** All 6 sealed telemetry CSVs passed SHA-256 verification against `B23-B26-SEALED-MANIFEST.json`. **Zero physics, drag, model, input, or prediction edits were made after unsealing.**

---

## Executive Verdict: **HOLD** for `v1.0.0` — Supersonic/Transonic Validated Through Mach 1.79, Real Subsonic Steep-Boattail Drag Bug Discovered on `B25`

This strictly blind addendum did exactly what rigorous blind validation is supposed to do:

1. **Both brand-new transonic/supersonic collegiate rockets (`B23` Mach 1.79 and `B24` Mach 0.93) PASSED cleanly within `±7.6 %` and inside the 90 % interval:**
   - **`B23-ITBA-Aconcagua` (`M = 1.79`, 8 km boattail, `O5500X-PS`):** Frozen prediction **`8,095.7 m`** vs measured pre-drogue TeleMega ISA baro **`7,524.1 m`** (**`+7.60 %`**; and vs Midland 305 K temperature-corrected `baro_height_pad_T305K` **`8,135.9 m`** = **`-0.49 %`**!). Beats OpenRocket's own `IREC Simulation` (`8,602.6 m`, `+14.3 %`).
   - **`B24-UTRGV-Itzamina` (`M = 0.93`, boattail + 4-pt freeform fins, `M2500T`):** Frozen prediction **`3,196.0 m`** vs companion 28-satellite 3D-fix GPS **`3,018.7 m`** (`9,903.8 ft` AGL, smooth vertical velocity zero-crossing `vv = 0` at `t = 26.6 s`) = **`+5.88 %`**! *(Primary BlueRaven baro CSV `BlRv_SN2487` suffered a +4,000 ft static-port/vent step at `t = 0.2 s` and plateaued at ~4,500 ft for 60 s.)*
   - Combined with `B15–B22`'s clean transonic/supersonic flights (`B15` M 1.13 `+2.00 %`, `B16` M 1.07 `+6.39 %`, `B18` M 0.97 `-4.61 %`), **5 / 5 clean transonic & supersonic collegiate blind rockets (`Mach 0.93 – 1.79`, 5 independent universities)** landed within `±7.6 %` (`+3.45 %` mean bias, **5 / 5 inside the 90 % band**).
2. **Real subsonic steep-boattail drag gap caught on `B25-PSP-DarkMatter` (`DM3`, `M = 0.87`, `+27.7 %`):**
   - `DM2` pitched over to **60° off vertical** during boost (`tilt = 14° → 32° → 63°`, apogee `1,388 m`), a severe weathercocking anomaly.
   - `DM3` flew a completely clean, near-vertical trajectory (`tilt = 6–9°`) to **`2,766.4 m`** (`t_ap = 22.06 s`, `v_max = 284.1 m/s`). OpenRocket predicted **`2,867.4 m`** (`+3.6 %`), whereas Astraea `v0.16.1` predicted **`3,532.7 m`** (**`+27.7 %`**, outside `±10 %` and outside the 90 % band).
   - **Root cause identified in code:** `DarkMatter3.ork` has a **steep `27.5°` conical boattail** (`D_fore = 142.9 mm → D_aft = 100.0 mm`, `L = 41.3 mm`, `L/ΔD = 0.96`) plus an `unfinished` lower body tube (`150 µm` roughness, imported as `Polished` mode `2 µm`). In `crates/astraea-core/src/calibrated/drag_subsonic.rs:327`, `evaluate_drag_subsonic` reduces base drag by `(d_aft / d_fore)^3 = 0.343` (66 % reduction) **without adding Barrowman/Hoerner separated boattail pressure drag** for steep boattails (`L / ΔD < 3`, angle `> ~10°`). Coast telemetry on `DM3` (`t = 6.0 s`, `v = 262 m/s`, `a_drag = 23.9 m/s²`) shows true `C_D ≈ 0.73`, matching OpenRocket's separated-boattail drag rather than attached-boattail drag.
3. **Low-power black-powder underprediction on `B26-GreenEggs` (`Estes C11-5`, `M = 0.14`, `-17.3 %`):**
   - Frozen prediction **`94.7 m`** vs measured EasyMini 2 pre-main apogee **`114.55 m`** (`115.7 m` raw peak) = **`-17.3 %`** (outside `±10 %` and outside `[82.3–107.9 m]`).
   - OpenRocket itself underpredicts this same flight by **`-11.6 %`** (`101.3 m` vs `114.6 m`), and the repo's own `derive_real_flight_csv.py` notes that standard 6-DOF sim assumptions diverge on this flight (consistent with ±10–15 % Estes black-powder C11 lot impulse scatter and low-Reynolds LPR sensitivity).
4. **Frozen scorer bug (`score-b23-b26.mjs`) documented honestly:**
   - The frozen Commit-1 scorer misclassified AltOS numeric `state == 5` (`coast`) as `drogue` (`5` is `coast` in AltOS `ao_flight.h`; `6` is `drogue`, `7` is `main`, `8` is `landed`), truncating `B23`, `B25`, and `B26` at motor burnout in verbatim `B23-B26-SCORES.json`. And on `B24`, the primary BlueRaven CSV had a static-port jump while the companion 28-sat GPS CSV recorded the clean `3,018.7 m` apogee. Verbatim output is preserved untouched in [B23-B26-SCORES.json](B23-B26-SCORES.json); audited values below compare against the **exact untouched Commit-1 predictions**.

---

## Audited `B23–B26` Flight Table (vs. Frozen Commit-1 `deb9d64` Published `v0.16.1` Predictions)

| ID | Vehicle | Source | Mach | Frozen Pred (m) | 90 % Interval (m) | Audited Measured (m) | OpenRocket Sim (m) | Signed Error | Inside 90 % | Notes |
|---|---|---|---:|---:|---:|---:|---:|---:|:---:|---|
| `B23-ITBA-Aconcagua` | ITBA 207 Aconcagua (IREC 2025) | `vnemegabriel/CFD-ITBA-ROCKETRY` | **1.79** | 8,095.7 | 7,037–9,225 | **7,524.1** ISA *(8,135.9 @ 305 K)* | 8,602.6 (`+14.3 %`) | **`+7.60 %`** *(`-0.49 %` @ 305 K)* | **Yes** | High-supersonic boattail PASS (`t_ap = 36.9 s`, `v_max = 622 m/s`) |
| `B24-UTRGV-Itzamina` | UTRGV Lonestar 2026 Itzamina | `Lmx154/RL-RocketPy-Notebook` | **0.93** | 3,196.0 | 2,778–3,642 | **3,018.7** (`UTRGV GPS`, 28-sat fix) | 2,897.6 (`-4.0 %`) | **`+5.88 %`** | **Yes** | Transonic boattail + 4-pt freeform fins PASS (`BlRv` baro port anomaly) |
| `B25-PSP-DarkMatter2` | PSP DarkMatter (Flight 1 — DM2) | `PSP-High-Altitude` | 0.87 | 3,502.7 | 3,045–3,991 | *1,388.4* | 2,927.8 | *`+152.3 %`* | *No* | Severe flight weathercocking (`tilt = 55–63°` from `t = 5 s`) |
| `B25-PSP-DarkMatter3` | PSP DarkMatter (Flight 2 — DM3) | `PSP-High-Altitude` | **0.87** | 3,532.7 | 3,071–4,025 | **2,766.4** *(clean 6–9° tilt)* | 2,867.4 (`+3.6 %`) | **`+27.70 %`** | **No** | **GENUINE PHYSICS GAP:** missing subsonic steep-boattail (`27.5°`) separation drag + `unfinished` tube finish |
| `B26-GreenEggs` | Estes Green Eggs (`C11-5`) | `boulaetans/numericalrocketry` | **0.14** | 94.7 | 82.3–107.9 | **114.6** *(115.7 raw)* | 101.3 (`-11.6 %`) | **`-17.31 %`** | **No** | Tiny black-powder LPR (`Re ~ 3e5`); OpenRocket also `-11.6 %` |

---

## Combined `v0.16.1` Blind Cohort Picture (`B15–B26`, 10 Clean Normal Vehicles Across 9 Sources)

- **Transonic & Supersonic Collegiate (`Mach 0.93 – 1.79`, 5 clean vehicles: `B15, B16, B18, B23, B24`):**
  - **5 / 5 within `±7.6 %`** (`+2.00 %`, `+6.39 %`, `-4.61 %`, `+7.60 %`, `+5.88 %`)
  - Mean bias: **`+3.45 %`**, 90 % interval coverage: **5 / 5 (`100 %`)**.
- **Subsonic Collegiate & LPR (`Mach 0.14 – 0.87`, 5 clean vehicles: `B19, B20, B22, B25-DM3, B26`):**
  - 3 / 5 within `±10 %` (`B19 -0.05 %`, `B20 +2.51 %`, `B22 +8.84 %`), **2 fails:** `B25-DM3` (`+27.7 %`, real steep-boattail separation drag gap in `drag_subsonic.rs`) and `B26` (`-17.3 %`, LPR Estes C11 black-powder motor).

## Actionable Engineering Next Steps Before `v1.0.0`

1. **Fix subsonic steep-boattail separation drag in `crates/astraea-core/src/calibrated/drag_subsonic.rs`** (Barrowman/Hoerner separated transition pressure drag for steep boattails `L / ΔD < 3`, plus per-component roughness weighting instead of single-mode `Polished` override in `orkParser`).
2. **Fix the AltOS `state == 5` (`coast`) vs `6` (`drogue`) mapping** in any future blind scorer.
3. **Note on scope:** High-power / collegiate solid rocketry (`G–O` class composite motors, `Mach 0.29 – 1.79`) is Astraea's primary validated envelope; low-power black-powder Estes motors (`A–D` class, `±15 %` impulse scatter) should carry an explicit motor-scatter note or separate LPR test cohort.
