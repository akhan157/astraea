# Results B27: strictly blind BYU Rocketry FAR Test Flight on fixed engine (`7e2bc1a`)

- **Frozen pre-unseal commit (Commit 1):** `a0eaf09ecd7a88a96072855334d003bf9573de20` ([RUN-RECORD-B27-blind.md](RUN-RECORD-B27-blind.md), [B27-SEALED-MANIFEST.json](B27-SEALED-MANIFEST.json), [B27-PREDICTIONS.json](B27-PREDICTIONS.json), [score-b27.mjs](../../../scripts/blind-cohort/score-b27.mjs))
- **Frozen engine tested verbatim:** Built directly from commit `7e2bc1adeb67e11ff5e11b3620823d80baed7a87` (WASM SHA-256 `77c737fc0b13a1aac4aa3eb01c82b95805bd3be78719f28be143ef51ae11fbf5`).
- **Custody integrity:** All 3 sealed telemetry CSVs (`Primary_lowrate.csv`, `Secondary_lowrate.csv`, `GPSTrk05406_03-21-2026_11_52_18.csv`) passed SHA-256 verification automatically inside the frozen scorer ([B27-SCORES.json](B27-SCORES.json)) with **zero manual extraction and zero post-unseal edits**.

## Automated Frozen-Scorer Result (`PASS`)

| Metric | Primary Raven (`Primary_lowrate.csv`) | Secondary Raven (`Secondary_lowrate.csv`) | GPS Tracker (`GPSTrk05406…csv`) | Frozen Astraea Prediction |
|---|---:|---:|---:|---:|
| **Apogee (m AGL)** | **7,094.7** | **7,090.7** (`-0.056 %` vs Primary) | **7,480.1** *(Mojave warm air vs ISA baro)* | **6,633.0** (`90 %` band `5,766–7,558 m`) |
| **Time to apogee (s)** | 36.62 | 36.30 | — | 35.10 |
| **Max Mach** | — | — | — | **1.59** |
| **Signed error vs Primary Raven** | **`-6.51 %`** (**PASS**, within `±10 %`) | **`-6.45 %`** | `-11.33 %` *(still inside 90 % band)* | **Inside 90 % interval: Yes** |

## Combined Collegiate / HPR Blind Validation Rollup (`B15–B27`, Mach 0.29 – 1.79)

- **All 6 clean transonic & supersonic blind flights (`B15` M 1.13 `+2.00 %`, `B16` M 1.07 `+6.39 %`, `B18` M 0.97 `-4.61 %`, `B23` M 1.79 `+7.60 %`, `B24` M 0.93 `+5.88 %`, `B27` M 1.59 `-6.51 %`):**
  - **6 / 6 vehicles across 6 independent universities within `±7.6 %`**
  - Mean bias: **`+1.79 %`** (target `±5 %`)
  - 90 % interval coverage: **6 / 6 (`100 %`)**
- **All 9 clean composite-motor collegiate/HPR blind flights (`B15, B16, B18, B19, B20, B22, B23, B24, B27`, 8 independent sources):**
  - **9 / 9 within `±8.8 %`**
  - Vehicle-weighted mean bias: **`+2.45 %`** (target `±5 %`)
  - 90 % interval coverage: **9 / 9 (`100 %`)**
- **Transparently documented exclusions & out-of-band diagnostics across `B15–B27`:**
  - `B17` (DX3 J415W): mid-ascent early-ejection anomaly (`72 m/s` at `16.55 s`).
  - `B21` (Phoenix 75 mm): unverified motor mismatch (`117 m/s` 54 mm motor vs `.ork` default `L1256WS`).
  - `B25` (PSP DarkMatter): `DM2` 60° weathercocking anomaly; `DM3` (`+27.7 %` on `v0.16.1`, improved to `+19.0 %` on `7e2bc1a`) surfaced subsonic steep-boattail separation drag and mixed-finish weighting, both fixed in `7e2bc1a`.
  - `B26` (Estes Green Eggs `C11-5`): tiny 130 g black-powder LPR (`-17.3 %`; OpenRocket `-11.6 %`).
