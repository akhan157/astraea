# Wave 4 — Phase 4b Viscous SST SU2 RANS Aerodynamic Frontier

**Date:** 2026-12-16  
**Branch:** `t3/validation-wave4-su2-rans`  
**Shipped 2.1 WASM binary (unchanged):** `src/engine/astraea_engine.wasm`  
**Exact WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`  
**Solver:** SU2 v8.6.0 "Harrier" OpenMP (`SOLVER=RANS`, `AXISYMMETRIC=YES`, Menter `SST V1994m`, 2nd-order HLLC + Venkatakrishnan-Wang limiter)  
**Artifacts:**
- Raw 24-run axisymmetric dataset: [`wave4-su2-phase4b-results.json`](wave4-su2-phase4b-results.json) (`sumCaseWallSeconds = 1,959.6 s`)
- Controlled smooth-wall analytical diagnostic: [`wave4-su2-phase4b-analysis.json`](wave4-su2-phase4b-analysis.json)
- Axisymmetric runner: [`scripts/cfd-qual/run_wave4_phase4b.py`](../../../scripts/cfd-qual/run_wave4_phase4b.py)
- Strict verifier: [`scripts/cfd-qual/verify_phase4b_results.py`](../../../scripts/cfd-qual/verify_phase4b_results.py)
- Analytical comparator: [`scripts/cfd-qual/analyze_wave4_phase4b.py`](../../../scripts/cfd-qual/analyze_wave4_phase4b.py)
- 3D Finned ARCAS screening package generator: [`scripts/cfd-qual/arcas_3d_phase4b_package.py`](../../../scripts/cfd-qual/arcas_3d_phase4b_package.py)

---

## Executive Decision & Solver-Quality Disclosure

All **24/24** axisymmetric viscous Menter SST screening cases specified in [Track 4 Phase 4b](../2.1-track4-transonic-supersonic-audit.md#phase-4b-proposal) completed with finite forces and passed [`verify_phase4b_results.py`](../../../scripts/cfd-qual/verify_phase4b_results.py) (`passed: true`, `errors: []`, Tecplot `FELINESEG` surface integrals matching SU2 `forces_breakdown.dat` within **0.273 %** pressure and **0.029 %** friction across all 24 cases).

**Important numerical caveats (read before interpreting any table):**
- **Residual vs. force stability:** **0/24** runs reached the configured `CONV_RESIDUAL_MINVAL = -7.8` density residual criterion; every run terminated at its iteration cap (`ITER − 1`) with final `rms[Rho]` between **−4.860 and −0.457**. All 24 cases met the `< 1.0 %` last-500-iteration forebody `CD` span check (maximum span **0.538 %** on `bt_steep_ld096_M087_fine`, which ran the retry attempt at `CFL = 4.0`, `ITER = 13,650`). The four `M = 0.60` subsonic medium runs stopped at elevated residuals (`rms[Rho] = −0.87` to `−0.46`, with positive `Cp_base` on `ld200`/`ld300`) and must be treated as residual-unconverged screening points.
- **Wall resolution (`y+`):** Median forebody `y+` is `0.054–1.136` across all 24 cases (`0.074–0.603` on medium grids, `0.054–0.247` on fine grids), while local maximum `y+` reaches **1.89** on medium grids and **3.368** on the coarse grid.

**Shipped model disposition:** **No changes to `drag_subsonic.rs`, `drag_supersonic.rs`, `friction.rs`, `src/engine/astraea_engine.wasm` (`6471daa4…`), or the `M ≤ 2.50` empirical scope ceiling.**

1. **Steep subsonic afterbody (`L/ΔD = 0.963–4.71`, `M = 0.60–0.87`, afterbody-to-afterbody comparison):**
   - Comparing boattail pressure drag alone is misleading because forebody/base pressure partitioning shifts strongly with grid refinement on separated wakes. On `bt_steep_ld096 @ M = 0.87`, forebody `CD` drops `24.75 %` from medium to fine (`0.15827 → 0.12687`) while base drag rises `0.03075 → 0.06541` (`+52.99 %`), leaving **total afterbody drag (`boattail + base`) within `±2.1 %`** (`0.10066 → 0.09654 → 0.09957`) and **combined `forebody + base` within `±1.7 %`** (`0.19154 → 0.18902 → 0.19228`).
   - Compared afterbody-to-afterbody against the controlled smooth forced-turbulent diagnostic of `drag_subsonic.rs` (`mt_boattail + mr_annulus`, using exact `ms + mt` with `mt = 0.085·ms` at `L/D = 10`, `0.06854`), SU2's `L/ΔD = 0.963` (`27.44°`) afterbody drag is `+0.0091` (`M 0.60`, high residual), `+0.0195` (`M 0.80`), and `+0.0280` medium / `+0.0310` fine (`M 0.87`) higher than Astraea.
   - At intermediate slopes (`L/ΔD = 2.00`, `14.04°` and `L/ΔD = 3.00`, `9.46°`), once base drag is included, `L/ΔD = 2.00` at `M = 0.60–0.80` (`0.0186–0.0325`) and `L/ΔD = 3.00` (`0.0201–0.0324`) sit close to or below Astraea's afterbody sum (`0.0465` / `0.0243`). Only `bt_steep_ld200 @ M = 0.87` (`0.07386`, `91.4 %` wetted area with `Cf_x < 0`) rises substantially above Astraea (`+0.0274`). These screening runs therefore do **not** isolate boattail drag as the sole cause of `B25-DM3` or exposed `NDRT_2020`.
2. **High-Mach supersonic coast (`M = 2.50–5.00`, `Re_L = 8.0e6`, sting `d/D = 0.25`):**
   - On `vk_cyl_ld10 @ M = 4.00`, forebody `CD` changes monotonically (`0.08432 → 0.08362 → 0.08288`, `0.845 %` then `0.897 %`), which is **not** in the asymptotic Roache GCI range (`p = −0.086`, GCI undefined).
   - **Base drag** on `vk_cyl_ld10 @ M = 4.00` changes significantly across grids (`0.03800 → 0.04944 → 0.05522`, `10.47 %` medium→fine) with positive observed order **`p = 0.984`** (`GCI_fine = 13.39 %`) and Richardson-extrapolated value **`0.06114`**. Astraea's `drag_supersonic.rs` sting-annulus base estimate (`0.06235`) is only **`+1.99 %`** above the Richardson-extrapolated SU2 value (the apparent `+26.1 %` medium-grid gap was wake under-resolution on the medium grid). Combined `forebody + base` converges asymptotically (`p = 1.091`, `GCI_fine = 4.04 %`, extrapolated `0.14255`).
   - Against the smooth forced-turbulent diagnostic of `friction.rs` (`Cf_inc / (1 + 0.144 M²)^0.65`, omitting `-1700/Re` transition and roughness cutoffs), Astraea's smooth-wall body friction sits `−2.68 %` to `−5.64 %` below adiabatic SST at `M = 2.5–3.0` (comparable in magnitude to grid sensitivity) and `−8.48 %` to `−15.24 %` below SST at `M = 4.0–5.0`. Pairing SU2 wave pressure with Astraea's smooth friction and base polynomial gives a medium-grid hybrid total `+1.91 %` to `+6.73 %` above SU2 (`+1.91 %` to `+6.14 %` at `M = 3–5`). Because these are fixed-Reynolds, smooth-wall, sting-supported axisymmetric cases without an analytical wave-drag comparison or full flight roughness/fin modeling, they do **not** rule out flight-drag or input causes on `Qu8k` or `Proteus 6`.
3. **3D Finned ARCAS screening package (`M = 0.90–1.20`, `AoA = 0°, ±1°`, 16 cases):**
   - [`scripts/cfd-qual/arcas_3d_phase4b_package.py`](../../../scripts/cfd-qual/arcas_3d_phase4b_package.py) generates a standalone screening package (copying itself into `--outdir` with fixed `../../meshes/` paths and watertight 2-section fins embedded to `0.50·R_base` so there is zero aft leading-edge shift on the cylinder and zero boattail root gap).
   - Locally verified on dryrun isotropic tetrahedral meshes (`short` `L = 40.950 in`: `78,544` cells; `long` `L = 53.500 in`: `172,523` cells; `forebody_fins = 22, base = 1, symmetry = 1, farfield = 3`) with `SU2_CFD -d` returning `Exit Success` from `runs/<case>/` on both `a0` and `ap1`. Production wall-resolved (`y+ <= 1`) 3D SST runs at `Re/m = 9.8e6` still require anisotropic prism-layer meshing, convergence checks, and `−ΔCM_y / ΔCF_z` post-processing on HPC (`>= 32 GiB` RAM, `3–6M` cells, `8–16` CPU-hours).

---

## 1. Steep Subsonic Afterbody Matrix (12 Medium Runs + 3-Level Grid Check)

All 12 medium runs use exact 2:1 nested structured multi-block meshes (`Re_L = 8.0e6`, `L = 0.508 m`, `D = 0.0508 m`, `d_sting / D_B = 0.435` matched across all four geometries; `D_B / D = 0.700` on the three conical steep geometries and `0.575` on `rma57i09_boattail`). Analytical columns use the smooth forced-turbulent diagnostic of `drag_subsonic.rs:344–385` (`ms + mt` with `mt = 0.085·ms`, `mr_annulus` scaled by `1 − 0.435² = 0.811`). `Sep area` is the wetted-area fraction of the boattail with `Cf_x < 0` (distinct from segment count).

| Case | `L/ΔD` | Mach | `rms[Rho]` | `CD_fore` | `CD_p,bt` (SU2) | `CD_base` (SU2) | `CD_aft` (SU2) | `CD_bt` (Ast) | `CD_aft` (Ast) | Aft diff | Sep area | `y+` med / max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `bt_steep_ld096_M060_medium`† | 0.963 | 0.60 | −0.87 | 0.15126 | 0.05652 | +0.02111 | 0.07763 | 0.04435 | 0.06854 | +0.00909 | 73.7% | 0.59 / 1.89 |
| `bt_steep_ld096_M080_medium` | 0.963 | 0.80 | −4.16 | 0.15386 | 0.06079 | +0.02725 | 0.08804 | 0.04435 | 0.06854 | +0.01950 | 68.1% | 0.54 / 1.78 |
| `bt_steep_ld096_M087_medium` | 0.963 | 0.87 | −4.12 | 0.15827 | 0.06580 | +0.03075 | 0.09654 | 0.04435 | 0.06854 | +0.02800 | 68.3% | 0.52 / 1.75 |
| `bt_steep_ld200_M060_medium`† | 2.000 | 0.60 | −0.53 | 0.14885 | 0.05280 | −0.03420 | 0.01860 | 0.02222 | 0.04646 | −0.02786 | 0.0% | 0.60 / 1.88 |
| `bt_steep_ld200_M080_medium` | 2.000 | 0.80 | −4.30 | 0.15887 | 0.06679 | −0.03429 | 0.03250 | 0.02222 | 0.04646 | −0.01396 | 18.1% | 0.56 / 1.81 |
| `bt_steep_ld200_M087_medium` | 2.000 | 0.87 | −4.23 | 0.15915 | 0.06993 | +0.00394 | 0.07386 | 0.02222 | 0.04646 | +0.02740 | 91.4% | 0.54 / 1.77 |
| `bt_steep_ld300_M060_medium`† | 3.000 | 0.60 | −0.46 | 0.13103 | 0.03557 | −0.01550 | 0.02007 | 0.00000 | 0.02428 | −0.00421 | 0.0% | 0.60 / 1.88 |
| `bt_steep_ld300_M080_medium` | 3.000 | 0.80 | −4.46 | 0.13530 | 0.04183 | −0.02059 | 0.02125 | 0.00000 | 0.02428 | −0.00303 | 0.0% | 0.56 / 1.81 |
| `bt_steep_ld300_M087_medium` | 3.000 | 0.87 | −4.42 | 0.14789 | 0.05659 | −0.02416 | 0.03243 | 0.00000 | 0.02428 | +0.00815 | 9.7% | 0.54 / 1.76 |
| `rma57i09_boattail_M060_medium`† | 4.706 | 0.60 | −0.55 | 0.10786 | 0.01673 | +0.00060 | 0.01734 | 0.00000 | 0.01363 | +0.00371 | 0.0% | 0.59 / 1.83 |
| `rma57i09_boattail_M080_medium` | 4.706 | 0.80 | −4.35 | 0.10845 | 0.01891 | −0.00100 | 0.01791 | 0.00000 | 0.01363 | +0.00428 | 0.0% | 0.55 / 1.78 |
| `rma57i09_boattail_M087_medium` | 4.706 | 0.87 | −4.31 | 0.10932 | 0.02043 | −0.00221 | 0.01822 | 0.00000 | 0.01363 | +0.00459 | 0.0% | 0.53 / 1.75 |

† High final density residual (`rms[Rho] = −0.87` to `−0.46`); treat as residual-unconverged screening runs.

### 3-Level Grid Refinement (`bt_steep_ld096 @ M = 0.87`, `r = 2.0`)

| Grid level | `y+` med / max | `rms[Rho]` | `CD_fore` | `CD_p,bt` | `CD_base` | `CD_aft` (`bt+base`) | `CD_fore+base` | Last-500 span |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Coarse | 1.136 / 3.368 | −4.86 | 0.16363 | 0.07275 | 0.02791 | **0.10066** | **0.19154** | 0.165% |
| Medium | 0.519 / 1.751 | −4.12 | 0.15827 | 0.06580 | 0.03075 | **0.09654** | **0.18902** | 0.359% |
| Fine | 0.247 / 0.830 | −4.15 | 0.12687 | 0.03417 | 0.06541 | **0.09957** | **0.19228** | 0.538% |

- **Key finding:** While individual forebody (`−24.75 %` medium→fine) and base (`+52.99 %`) splits shift sharply across grids (neither asymptotically GCI-valid), **total afterbody drag (`0.0965–0.1007`, `±2.1 %`) and `forebody + base` (`0.1890–0.1923`, `±1.7 %`) are tightly consistent**. Skin friction `CD_v` varies only `1.2 %` (`0.0922 → 0.0929 → 0.0933`).

---

## 2. High-Mach Supersonic Coast Matrix (`M = 2.50–5.00`, 8 Medium Runs + 3-Level Grid Check)

Two `L/D = 10` axisymmetric HPR reference shapes (`Re_L = 8.0e6`, `D_B/D = 1.0`, `d_sting/D = 0.25`, base annulus area fraction `0.9375`, adiabatic wall):
- `vk_cyl_ld10`: Von Karman `fn = 5` nose + `5D` cylinder (mesh `S_wet / A_ref = 33.0707`; shipped frustum approximation `~33.413`)
- `togive_cyl_ld10`: 3:1 tangent ogive nose + `7D` cylinder (mesh `S_wet / A_ref = 36.1317`; shipped approximation `~36.132`)

`togive_cyl_ld10_M500_medium` used an adaptive low-CFL ramp (`CFL 1.0 → 8.0`, `VENKAT_LIMITER_COEFF = 0.05`) to prevent an iteration-0 shock overshoot (`span = 0.0014 %` in `46.6 s`). Analytical columns reflect the **controlled smooth forced-turbulent branch** of `friction.rs` (omitting `-1700/Re` transition and roughness cutoffs) and `drag_supersonic.rs:61–65` base pressure; `Hybrid tot diff` holds SU2 wave drag fixed (no analytical wave comparison computed).

| Case | Mach | `rms[Rho]` | `CD_wave` (SU2) | `CD_fric` (SU2) | `CD_fric` (Ast smooth) | Fric diff | `CD_base` (SU2 med) | `CD_base` (Ast) | Base diff (med) | Hybrid tot diff | `y+` med |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `vk_cyl_ld10_M250_medium` | 2.50 | −3.95 | 0.03307 | 0.07048 | 0.06785 | −3.73% | 0.09323 | 0.10911 | +17.03% | +6.73% | 0.24 |
| `vk_cyl_ld10_M300_medium` | 3.00 | −3.87 | 0.03212 | 0.06358 | 0.05999 | −5.64% | 0.07491 | 0.08897 | +18.77% | +6.14% | 0.18 |
| `vk_cyl_ld10_M400_medium` | 4.00 | −3.88 | 0.03071 | 0.05291 | 0.04735 | −10.50% | 0.04944 | 0.06235 | +26.12% | +5.53% | 0.11 |
| `vk_cyl_ld10_M500_medium` | 5.00 | −3.98 | 0.02973 | 0.04506 | 0.03819 | −15.24% | 0.03428 | 0.04646 | +35.51% | +4.86% | 0.07 |
| `togive_cyl_ld10_M250_medium` | 2.50 | −4.08 | 0.09668 | 0.07617 | 0.07413 | −2.68% | 0.09234 | 0.10911 | +18.15% | +5.55% | 0.26 |
| `togive_cyl_ld10_M300_medium` | 3.00 | −3.93 | 0.09321 | 0.06874 | 0.06554 | −4.64% | 0.07412 | 0.08897 | +20.04% | +4.94% | 0.20 |
| `togive_cyl_ld10_M400_medium` | 4.00 | −3.86 | 0.08831 | 0.05653 | 0.05174 | −8.48% | 0.04928 | 0.06235 | +26.52% | +4.26% | 0.13 |
| `togive_cyl_ld10_M500_medium` | 5.00 | −3.15 | 0.08516 | 0.04915 | 0.04172 | −15.12% | 0.03578 | 0.04646 | +29.84% | +1.91% | 0.09 |

### 3-Level Grid Refinement (`vk_cyl_ld10 @ M = 4.00`, `r = 2.0`)

| Quantity | Coarse | Medium | Fine | C→M % | M→F % | Obs. order `p` | `GCI_fine` | Richardson extrap. |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Forebody `CD` | 0.084318 | 0.083618 | 0.082875 | 0.845% | 0.897% | −0.086 (non-asymp.) | n/a | n/a |
| Base `CD` (annulus) | 0.038004 | 0.049437 | 0.055219 | 20.705% | 10.471% | **+0.984** | **13.392%** | **0.061135** |
| Combined `fore + base` | 0.122322 | 0.133055 | 0.138094 | 7.772% | 3.649% | **+1.091** | **4.037%** | **0.142553** |

- **Key finding:** Forebody `CD` shifts `< 0.90 %` per level monotonically, though `p = −0.086` prevents formal asymptotic GCI. By contrast, **base drag is strongly under-resolved on the medium grid** (`10.47 %` medium→fine) and extrapolates to **`0.06114`**, within **`+1.99 %`** of Astraea's `drag_supersonic.rs` annulus estimate (`0.06235`). Any apparent `+17–36 %` medium-grid base gap is therefore dominated by mesh discretization of the base wake rather than a model error in `drag_supersonic.rs`.

---

## 3. 3D Finned ARCAS Screening Package (`M = 0.90–1.20`, 16 Cases)

[`scripts/cfd-qual/arcas_3d_phase4b_package.py`](../../../scripts/cfd-qual/arcas_3d_phase4b_package.py) generates a standalone screening package for NASA TN D-4013/D-4014 Short (`L = 40.950 in = 1.04013 m`) and Long (`L = 53.500 in = 1.35890 m`) half-scale 4-fin ARCAS models (retaining `src/validation/arcas/arcas-vehicle.ts`'s tangent-ogive nose, constant-thickness double-wedge fin, and base-diameter reconstruction caveats; half-model `y >= 0`, `y = 0` symmetry, pitch `AoA = 0°, ±1°` in the `x–z` plane so paired slopes give `CP_x / L = −ΔCM_y / ΔCF_z`):
- 8 zero-incidence cases: Short & Long × `M = 0.90, 0.95, 1.00, 1.20` (`Re/m = 9.8e6`, Long `M = 0.95` prediction-only).
- 8 moment-slope cases: Short & Long × `M = 1.00, 1.20` × `AoA = −1°, +1°`.
- Two-section watertight fins (vertical root plug from `0.50·R_base` to `R_body` + exposed swept double-wedge panel from `R_body` to `R_body + span`) eliminate both cylindrical leading-edge shift and boattail root gaps.

**Local verification (completed):**
- Standalone output bundle generated with `--build-mesh dryrun` (isotropic tetrahedra):
  - `arcas_short`: `78,544` cells (`forebody_fins = 22`, `base = 1`, `symmetry = 1`, `farfield = 3`)
  - `arcas_long`: `172,523` cells (`forebody_fins = 22`, `base = 1`, `symmetry = 1`, `farfield = 3`)
- `SU2_CFD -d` dryrun validation executed from `runs/<case>/` against `../../configs/<case>.cfg` and `../../meshes/...` returned `Exit Success` on both `arcas_short_M100_a0` and `arcas_short_M100_ap1`, and confirmed `arcas_3d_phase4b_package.py` is copied into `--outdir`.
- **What remains for HPC production execution:** Replacing the isotropic tetrahedral screening grids with anisotropic prism-layer (`y+ <= 1`) meshes (`3–6M` cells, `>= 32 GiB` RAM, `8–16` CPU-hours), plus convergence verification and `−ΔCM_y / ΔCF_z` moment-slope post-processing.

---

## 4. Verification Summary

- `python scripts/cfd-qual/verify_phase4b_results.py`: **`passed: true`**, 24/24 unique expected cases, `0` errors, surface-vs-`forces_breakdown.dat` max diff **0.2726 %** (pressure) and **0.0285 %** (friction).
- `python scripts/cfd-qual/analyze_wave4_phase4b.py`: generated [`wave4-su2-phase4b-analysis.json`](wave4-su2-phase4b-analysis.json).
- Shipped WASM SHA-256 unchanged: `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`.
- `corepack pnpm benchmark:arcas` & `corepack pnpm test:arcas-runtime`: unchanged (all 4 ARCAS CA gates `< 15 %`, CP `3.61 pp`, 1,386/1,386 parity).
