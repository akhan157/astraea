# Diagnostic Audit: Root-Cause Decomposition of `B2-Hyperion-II` (+26.0 %), `B3-UND-SLI-2024-Full` (+33.9 % / +44.7 %), and `B4-UND-SLI-2024-Scale` (+99.9 %)

Date: 2026-12-06  
Branch: `collegiate-1.0` (baseline HEAD `684cd28`)  
Data status: **Post-hoc development diagnostics.** Frozen blind records ([B2-B6-PREDICTIONS.json](B2-B6-PREDICTIONS.json), [B2-B6-SCORES.json](B2-B6-SCORES.json), [RESULTS-B2-B6-blind.md](RESULTS-B2-B6-blind.md)) are untouched.

## Executive Verdict

The `+26.0 %` (`B2`) and `+33.9 % / +44.7 %` (`B3`) blind-cohort over-predictions were caused by **both** (1) **three genuine, general `.ork` importer defects** in `src/formats/orkParser.ts` that silently lowered imported drag and mass, and (2) **stale/unmeasured `.ork` design inputs** proven directly by the flight accelerometers and burnout velocities — plus (3) a known, documented **subsonic/transonic base-drag model difference** between Astraea's RASAero II calibrated aero (`CD_base ≈ 0.065`) and OpenRocket (`CD_base ≈ 0.152` at M 0.5, `0.225` at M 0.9).

Specifically:

1. **Three genuine `.ork` importer defects found and fixed in `src/formats/orkParser.ts` (zero physics changes, zero vehicle-specific tuning):**
   - **Surface finish (`<finish>`) silently dropped:** OpenRocket writes `<finish>normal</finish>` (60 µm "Regular paint") on every external part of `B2`, `B3`, and `B4`. `orkParser.ts` never read `<finish>`, so every imported `.ork` vehicle silently defaulted to `Smooth (Zero Roughness)` (`0 µm`). Fixing this maps OpenRocket's 5 finish tiers monotonically to Astraea's calibrated `SURFACE_FINISH_NAMES` (`normal` → `'Rough Camouflage Paint'`, 30.5 µm).
   - **Launch lugs (`<launchlug>`) and rail buttons (`<railbutton>`) silently dropped:** `B2-Hyperion-II` has two 10 mm OD `<launchlug>` elements (`6.7 g` each) that went straight into `losses.skippedParts`, even though `BodyTubeComponent` and Astraea's Rust calibrated aero model already support `launchLugDiameter`, `railGuideDiameter`, and `railGuideHeight`.
   - **Fin through-the-wall tabs (`<tabheight>`, `<tablength>`) silently dropped:** `B3` (`2024_NASA_L1420.ork` and `2024_NASA_L1420_Emergency.ork`) has 4 fiberglass fin tabs (`33.02 × 254 × 3.175 mm`, `1850 kg/m³`) totaling **`0.1971 kg`**, which OpenRocket counts when `overridemass` is absent and Astraea previously dropped (explaining 100 % of the `0.197 kg` mass gap on `B3-Emergency` and 62 % of the `0.317 kg` gap on `B3-L1420`).
   - **Post-hoc impact of these three general `.ork` fixes alone:**
     - `B2-Hyperion-II (v3)`: `+26.0 %` (`3,592 m`) → **`+18.1 %` (`3,368 m`)**, `−224 m` (`−7.9 pp`), `skippedParts = 0`.
     - `B3-FS1 (L1420.ork)`: `+33.9 %` (`1,792 m`) → **`+28.8 %` (`1,723 m`)**, `−69 m` (`−5.1 pp`); vs OpenRocket `+11.9 %` → **`+7.0 %`**.
     - `B3-FS1 (Emergency.ork)`: `+10.9 %` (`1,485 m`) → **`+7.5 %` (`1,438 m`)**, **now within ±10 % of measured FS1** and `+4.1 %` vs OpenRocket (`m0 = 22.39 kg` exact match to OpenRocket).
     - `B3-NSL (Emergency.ork)`: `+20.0 %` (`1,482 m`) → **`+16.2 %` (`1,435 m`)**, `+3.9 %` vs OpenRocket.
     - `B4-Scale (Scale.ork)`: `+99.9 %` (`456 m`) → **`+95.0 %` (`445 m`)**, `+5.5 %` vs OpenRocket.

2. **Stale/unmeasured `.ork` inputs account for the bulk of the remaining error (proven by flight telemetry):**
   - **`B2-Hyperion-II` (`2025-08-21`):** TeleMega boost accelerometer (`max 111.3 m/s²` vs OpenRocket `129.2 m/s²`) and Blue Raven burnout velocity (`272.4 m/s` vs OpenRocket `306.7 m/s`) prove the as-flown `T/m` ratio was **~13–14 % lower** than `hyperion_II_v3.ork` (`22.03 kg`) + nominal `M2505` — equivalent to **`25.2 kg` pad mass (`+3.2 kg` / `+14.5 %`)** at nominal thrust (or correspondingly lower delivered motor impulse). In addition, Blue Raven records **`8°–11°` boost tilt** and TeleMega coast deceleration shows implied `CD` rising from **`0.49–0.52`** (`t = 3.5–8.0 s`, matching OpenRocket's `0.489`) to **`0.61 → 0.70 → 1.07`** at `t = 10–14 s` (consistent with active airbrakes on the `Airbrakes` module or high coast tilt).
   - **`B3-UND-SLI-2024-Full` (FS1 & NSL):** Stratologger burnout velocities (**`168.6 m/s`** FS1, **`162.5 m/s`** NSL) are **18–21 % slower** than `2024_NASA_L1420.ork` (`205.6 m/s` in OpenRocket, `214.5 m/s` in Astraea) and **5–8 % slower** than even the heavier `2024_NASA_L1420_Emergency.ork` (`22.39 kg`, `176.8 m/s` in OpenRocket). OpenRocket itself predicts **`1,611 m`** (`+20.4 %` / `+30.4 %` high) on `2024_NASA_L1420.ork` and **`1,381 m`** (`+3.2 %` on FS1) on `Emergency.ork`.
   - **`B4-UND-SLI-2024-Scale`:** Stratologger burnout velocity (**`61.9 m/s` @ `0.95 s`**) is **34 % slower** than both OpenRocket (`94.0 m/s`, `421.6 m`) and Astraea (`96.6 m/s`, `455.9 m`), confirming the subscale flew on a smaller motor or heavier ballast than the `.ork` default `H268R` + `2.96 kg`.

3. **Known RASAero II vs OpenRocket base-drag difference (not an importer bug; no physics fudge applied):**
   - At `M = 0.50`, OpenRocket's Barrowman/Fleeman base drag is `0.1526` (`0.2252` at `M = 0.90`), whereas Astraea's RASAero II calibrated model uses Hoerner's smooth-body base drag `0.029 / sqrt(CD_fb)` ≈ `0.065` (`−0.087` at M 0.5, `−0.160` at M 0.9). After fixing `<finish>`, lugs, and fin tabs, Astraea agrees with OpenRocket within **`+3.9 % to +7.0 %`** on all subsonic cases (`B3`, `B4`) and **`+12.1 %`** on transonic `B2` (`M = 0.93`, tracked separately under `R6-TRANSONIC-PLAN.md`).

---

## 1. Side-by-Side Audit: OpenRocket 24.12 vs. Astraea (Pre-Fix & Post-Fix) vs. Measured Telemetry

All OpenRocket runs were executed headless with `/home/ak/rocketry-data/tools/OpenRocket-24.12.jar` on the exact quarantined `.ork` files; embedded `<flightdata>` matched live 24.12 runs to `< 1 m` (except `Emergency.ork`, where 24.12 uses the updated `22.39 kg` mass overrides consistently across all sims).

### A. Mass, Geometry, and Importer Parity

| Case (`.ork` file) | OpenRocket `m0` / `m_bo` (kg) | Astraea Pre-Fix `m0` / `m_bo` (kg) | Astraea Post-Fix `m0` / `m_bo` (kg) | OpenRocket `<finish>` | Astraea Pre-Fix / Post-Fix Finish | Rail Hardware / Tabs in `.ork` |
|---|---:|---:|---:|---|---|---|
| `B2_v3` (`hyperion_II_v3.ork`) | `22.03 / 18.65` | `22.02 / 18.60` | **`22.04 / 18.61`** | `normal` (60 µm) | `0 µm` → `Rough Camo (30.5 µm)` | 2× 10 mm `<launchlug>` (6.7 g ea) — **now imported** |
| `B2_v2` (`hyperion_II_v2.ork`) | `21.69 / 18.31` | `21.68 / 18.26` | **`21.70 / 18.27`** | `normal` (60 µm) | `0 µm` → `Rough Camo (30.5 µm)` | 2× 10 mm `<launchlug>` (6.7 g ea) — **now imported** |
| `B3_main` (`2024_NASA_L1420.ork`) | `19.43 / 16.89` | `19.11 / 16.55` | **`19.31 / 16.75`** | `normal` (60 µm) | `0 µm` → `Rough Camo (30.5 µm)` | 4× fin tabs (`0.197 kg`) — **now imported** (`−0.12 kg` residual is hollow ogive shell formula) |
| `B3_emerg` (`2024_NASA_L1420_Emergency.ork`) | `22.39 / 19.86` | `22.20 / 19.64` | **`22.39 / 19.83`** | `normal` (60 µm) | `0 µm` → `Rough Camo (30.5 µm)` | 4× fin tabs (`0.197 kg`) — **now imported** (exact mass match) |
| `B4_scale` (`2024_NASA_L1420_Scale.ork`) | `2.96 / 2.77` | `2.91 / 2.72` | **`2.94 / 2.76`** | `normal` (60 µm) | `0 µm` → `Rough Camo (30.5 µm)` | 4× fin tabs (`0.035 kg`) — **now imported** |

Note on `B2` fins: `hyperion_II_v3.ork` stores its 3 fins as a 4-point `<freeformfinset>` (`(0,0) → (0.0955, 0.135) → (0.2352, 0.135) → (0.3307, 0)`), which is geometrically a trapezoid. Verification confirmed Astraea **already** routed `B2_v3` through the calibrated drag model (promoting it to `trapezoidfinset` produced identical `3,595.3 m` and `CD@M0.5 = 0.3418`), so freeform fallback was **not** the cause of `B2`'s error.

### B. Trajectory, Drag Coefficient, and Post-Hoc Development Re-Run

| Flight / Design | Measured Apogee (`t_ap`, `v_bo`) | OpenRocket 24.12 Apogee (`t_ap`, `v_bo`, `CD@M0.5`) | Astraea Pre-Fix Frozen Blind (`err vs meas`, `CD@M0.5`) | Astraea Post-Fix Dev Re-Run (`err vs meas`, `err vs OR`, `CD@M0.5`) |
|---|---|---|---|---|
| **`B2-Hyperion-II`** (`v3`, 295 m, 3 m/s wind) | **2,851.8 m** (`24.14 s`, `272.4 m/s`) | **3,003.3 m** (`23.82 s`, `306.7 m/s`, `0.489`) | 3,592.1 m (**+26.0 %**, `0.342`) | **3,367.8 m** (**+18.1 %**, `+12.1 %` vs OR, `0.398`) |
| **`B2-Hyperion-II`** (`v2` sens.) | **2,851.8 m** (`24.14 s`, `272.4 m/s`) | **3,030.2 m** (`23.87 s`, `311.3 m/s`, `0.489`) | 3,636.6 m (**+27.5 %**, `0.342`) | **3,405.3 m** (**+19.4 %**, `+12.4 %` vs OR, `0.398`) |
| **`B3-FS1`** (`L1420.ork`, 254 m, 85°) | **1,338.1 m** (`18.10 s`, `168.6 m/s`) | **1,611.3 m** (`18.13 s`, `205.6 m/s`, `0.565`) | 1,791.9 m (**+33.9 %**, `0.421`) | **1,723.4 m** (**+28.8 %**, `+7.0 %` vs OR, `0.459`) |
| **`B3-FS1`** (`Emergency.ork` sens.) | **1,338.1 m** (`18.10 s`, `168.6 m/s`) | **1,381.1 m** (`17.33 s`, `176.8 m/s`, `0.559`) | 1,484.6 m (**+10.9 %**, `0.417`) | **1,438.3 m** (**+7.5 %**, `+4.1 %` vs OR, `0.455`) |
| **`B3-NSL`** (`L1420.ork`, 177 m, 85°) | **1,235.4 m** (`17.85 s`, `162.5 m/s`) | **1,611.3 m** (`18.13 s`, `205.6 m/s`, `0.565`) | 1,787.5 m (**+44.7 %**, `0.421`) | **1,718.9 m** (**+39.1 %**, `+6.7 %` vs OR, `0.459`) |
| **`B3-NSL`** (`Emergency.ork` sens.) | **1,235.4 m** (`17.85 s`, `162.5 m/s`) | **1,381.1 m** (`17.33 s`, `176.8 m/s`, `0.559`) | 1,481.8 m (**+20.0 %**, `0.417`) | **1,435.4 m** (**+16.2 %**, `+3.9 %` vs OR, `0.455`) |
| **`B4-Scale`** (`Scale.ork`, 254 m, 90°) | **228.0 m** (`6.90 s`, `61.9 m/s`) | **421.6 m** (`9.43 s`, `94.0 m/s`, `0.577` @ M0.28) | 455.8 m (**+99.9 %**, `0.427` @ M0.28) | **444.7 m** (**+95.0 %**, `+5.5 %` vs OR) |

### C. OpenRocket Term-by-Term Drag Breakdown vs. Astraea Calibrated Drag

| Vehicle | Mach | OpenRocket `CD_tot` (`fric + press + base`) | Astraea Pre-Fix (`0 µm`, no lugs) | Astraea Post-Fix (`30.5 µm` + lugs) | Residual `CD` Gap (OR − Astraea Post-Fix) |
|---|---:|---|---:|---:|---:|
| `B2_v3` | `0.50` | `0.4892` (`0.3141 + 0.0225 + 0.1526`) | `0.3418` | `0.3978` | `+0.0914` (dominated by base drag: OR `0.153` vs Hoerner `~0.065`) |
| `B2_v3` | `0.90` | `0.6662` (`0.2961 + 0.1449 + 0.2252`) | `0.4301` | `0.5027` | `+0.1635` (base drag `0.225` vs `~0.065` + transonic pressure rise) |
| `B3_main` | `0.50` | `0.5652` (`0.3688 + 0.0441 + 0.1524`) | `0.4211` | `0.4587` | `+0.1065` (base drag `0.152` vs `~0.065` + 60 µm vs 30.5 µm finish) |
| `B3_emerg` | `0.50` | `0.5603` (`0.3496 + 0.0582 + 0.1526`) | `0.4172` | `0.4550` | `+0.1053` (same) |

---

## 2. Flight Telemetry Physics Checks (Separating Mass/Thrust from Drag)

### A. `B2-Hyperion-II` (`2025-08-21`, Blue Raven + TeleMega)

- **Boost accelerometer mass check (`t = 0.5–2.3 s`):** TeleMega pre-liftoff median acceleration is `0.245 m/s²` (net acceleration, `g` already subtracted). Using the nominal `Cesaroni_M2505.eng` thrust curve (`F_max = 2,938 N` @ `1.20 s`, `I = 7,396 Ns`, `m_prop = 3.423 kg`) and `m_inst = (F − D) / (a + g cos θ)`:
  - `t = 0.5 s`: `F = 2,655 N`, `a = 91.7 m/s²`, `θ = 5.0°` → `implied m0 = 26.11 kg`
  - `t = 1.1 s`: `F = 2,917 N`, `a = 101.5 m/s²`, `θ = 11.3°` → `implied m0 = 26.65 kg`
  - `t = 1.4 s`: `F = 2,905 N`, `a = 108.9 m/s²`, `θ = 10.1°` → `implied m0 = 25.04 kg`
  - `t = 2.0 s`: `F = 2,644 N`, `a = 98.6 m/s²`, `θ = 8.9°` → `implied m0 = 24.82 kg`
  - **Median implied liftoff mass: `25.22 kg`** vs `.ork` `22.03 kg` (**`+3.19 kg` / `+14.5 %`** heavier, or equivalent motor thrust shortfall).
- **Coast drag check (`t = 3.5–14.0 s`, `A_ref = 0.01539 m²`):**
  - From `t = 3.5 s` (`M = 0.77`) to `t = 8.0 s` (`M = 0.54`), `CD_implied = 2 m_bo (−a − g cos θ) / (ρ v² A_ref)` is flat at **`0.410–0.442`** (at `18.65 kg` `.ork` burnout mass) or **`0.479–0.517`** (at `21.8 kg` accel-implied burnout mass) — directly corroborating OpenRocket's `CD@M0.5 = 0.489` and ruling out Astraea's pre-fix `0.342`.
  - From `t = 10.0 s` to `t = 14.0 s`, `CD_implied` climbs sharply (`0.61 → 0.70 → 1.07` at `21.8 kg`) while Blue Raven tilt rises from `15°` to `22°`, consistent with active airbrake deployment or high-AoA coasting.

### B. `B3-UND-SLI-2024-Full` (FS1 & NSL Stratologger)

- **Burnout velocity (`v_bo`):** FS1 measured **`168.6 m/s`** (`t = 2.95 s`, `z = 274.6 m`); NSL measured **`162.5 m/s`** (`t = 3.70 s`, `z = 312.1 m`). Both are far below `2024_NASA_L1420.ork` (`205.6 m/s` OR / `214.5 m/s` Astraea) and slightly below `2024_NASA_L1420_Emergency.ork` (`176.8 m/s` OR / `182.0 m/s` Astraea).
- **Global 1D coast `CD` fit (`t = 4.0 s` to apogee, `A_ref = 0.01929 m²`):**
  - **FS1** (`z0 = 412.6 m`, `v0 = 152.2 m/s` → `1,338.1 m`): `CD_implied = 0.475` at `Emergency.ork` burnout mass (`19.86 kg`) and `0.503` at `21.0 kg` — closely matching Astraea's post-fix `CD = 0.455`!
  - **NSL** (`z0 = 358.9 m`, `v0 = 151.2 m/s` → `1,235.4 m`): `CD_implied = 0.575` at `19.86 kg` (higher effective vertical drag / weathercocking into Huntsville wind).

### C. `B4-UND-SLI-2024-Scale` (Stratologger)

- Measured burnout velocity is **`61.9 m/s`** at `t = 0.95 s` (`z = 40.8 m`), reaching `228.0 m` at `6.90 s` — versus `94.0 m/s` / `421.6 m` (OpenRocket) and `96.6 m/s` / `455.9 m` (Astraea) on `H268R` (`309.5 Ns`, `2.96 kg`). Global coast fit from `t = 1.5 s` gives `CD_implied = 0.372` (`2.77 kg`) to `0.469` (`3.50 kg`). The 2× apogee error is unambiguously an as-flown motor/mass mismatch in the archived `.ork` file.

---

## 3. Code Changes & Verification

- **Changed files:**
  - `src/formats/orkParser.ts`: import `<finish>` → `vehicle.surfaceFinish`, import `<launchlug>` and `<railbutton>` onto host `BodyTubeComponent` (with contiguous-run consolidation for calibrated aero + mass preservation), and import fin through-the-wall tabs (`<tabheight>`, `<tablength>`) mass when `overridemass` is absent.
  - `src/formats/orkParser.test.ts`: updated `skippedParts` test (using `<ringtail>`) and added unit tests covering `<finish>`, `<launchlug>`, `<railbutton>`, contiguous-run lug consolidation, and fin tab mass (with and without `overridemass`).
- **Verification:**
  - `vitest run src/formats/`: **17/17 files, 295/295 tests passed.**
  - `vitest run src/sim/ src/aero/ src/application/`: all passing.
  - `tsc --noEmit` & `vite build`: clean (no Rust/WASM changes required).
