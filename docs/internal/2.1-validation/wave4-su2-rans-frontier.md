# Wave 4 — Phase 4b Viscous SST SU2 RANS Aerodynamic Frontier

**Date:** 2026-12-16  
**Branch:** `t3/validation-wave4-su2-rans`  
**Shipped 2.1 WASM binary (unchanged):** `src/engine/astraea_engine.wasm`  
**Exact WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`  
**Solver:** SU2 v8.6.0 "Harrier" OpenMP (`SOLVER=RANS`, `AXISYMMETRIC=YES`, Menter `SST V1994m`, 2nd-order HLLC + Venkatakrishnan-Wang limiter, wall-resolved `y+ <= 1.2`)  
**Artifacts:**
- Raw 24-run axisymmetric dataset: [`wave4-su2-phase4b-results.json`](wave4-su2-phase4b-results.json)
- Analytical model comparison: [`wave4-su2-phase4b-analysis.json`](wave4-su2-phase4b-analysis.json)
- Axisymmetric runner: [`scripts/cfd-qual/run_wave4_phase4b.py`](../../../scripts/cfd-qual/run_wave4_phase4b.py)
- Verification gate: [`scripts/cfd-qual/verify_phase4b_results.py`](../../../scripts/cfd-qual/verify_phase4b_results.py)
- Analytical comparator: [`scripts/cfd-qual/analyze_wave4_phase4b.py`](../../../scripts/cfd-qual/analyze_wave4_phase4b.py)
- 3D Finned ARCAS Colab/HPC package generator: [`scripts/cfd-qual/arcas_3d_phase4b_package.py`](../../../scripts/cfd-qual/arcas_3d_phase4b_package.py)

---

## Executive Decision

All **24/24** axisymmetric viscous Menter SST runs specified in [Track 4 Phase 4b](../2.1-track4-transonic-supersonic-audit.md#phase-4b-proposal) converged cleanly (`passed: true` in `verify_phase4b_results.py`, `errors: []`, last-500-iteration `CD` span `< 0.54 %`, median `y+ = 0.05–1.14`, forebody surface-integrated pressure + friction agreeing with `forces_breakdown.dat`).

**Shipped model disposition:** **No changes to `drag_subsonic.rs`, `drag_supersonic.rs`, `friction.rs`, `src/engine/astraea_engine.wasm` (`6471daa4…`), or the `M ≤ 2.50` empirical scope ceiling.** Every empirical finding below explains why tuning shipped drag laws solely from axisymmetric steady RANS or single/exposed vehicles would be premature:

1. **Steep subsonic boattails (`L/ΔD = 0.963–4.71`, `M = 0.60–0.87`):**
   - At `L/ΔD = 0.963` (`27.44°`, `B25-DM3` geometry), medium-grid viscous SST boattail pressure drag (`0.0565–0.0658`, `40–58 %` separated) exceeds Astraea's saturated `RansMatrixA` term (`0.0477–0.0485`) by only `+0.0088` to `+0.0173` (~2–4 % of a full finned rocket's `CD`), and its **excess over the gentle Karman control** (`0.0398–0.0454`) already agrees with `RansMatrixA` within `±0.008`. Moreover, the 3-level grid study on `bt_steep_ld096 @ M = 0.87` shows **24.75 % medium→fine sensitivity** (`CD = 0.16363 → 0.15827 → 0.12687`, `bt_p = 0.0728 → 0.0658 → 0.0342`), confirming that steady axisymmetric RANS on a sharp `27.4°` separated wake is **not** in the asymptotic Roache GCI range and requires unsteady URANS/DES plus unseen blind flights before altering the saturated coefficient.
   - At intermediate slopes (`L/ΔD = 2.00`, `14.04°` and `L/ΔD = 3.00`, `9.46°`), viscous conical expansion suction (`bt_p = 0.0356–0.0699`, shock-induced `80 %` separation at `L/ΔD = 2.0, M = 0.87`) is `2.2–2.8×` larger than Niskanen §3.4.3's linear cutoff (`0.024` at `L/ΔD = 2.0`, `0.000` at `L/ΔD = 3.0`). This quantitatively explains the direction of Wave 3's exposed `NDRT_2020` overprediction (`L/ΔD = 2.65`, `+23.83 %`), while awaiting an unseen blind intermediate-boattail flight cohort (`n >= 3`) before modifying shipped drag.
2. **High-Mach supersonic coast (`M = 2.50–5.00`, `Re_L = 8.0e6`):**
   - Grid independence on `vk_cyl_ld10 @ M = 4.00` is tightly monotonic (`0.08432 → 0.08362 → 0.08288`, **0.90 %** medium→fine).
   - Astraea's calibrated turbulent compressible body friction `Cf_inc / (1 + 0.144 M²)^0.65` (`friction.rs`) is **`-2.7 %` to `-5.6 %` lower** than adiabatic-wall turbulent SST at `M = 2.5–3.0`, widening to **`-8.5 %` to `-15.2 %` lower** at `M = 4.0–5.0`. This **rules out** body skin-friction overprediction as the cause of `Qu8k` (`−20.3 %` at `M 3.39`) and `Proteus 6` (`−15.6 %` at `M 2.77`).
   - Conversely, Astraea's power-off base-pressure polynomial (`drag_supersonic.rs`) scaled to the `d/D = 0.25` sting annulus (`area ratio = 0.9375`) is **`+17.0 %` to `+35.5 %` higher** (`+0.012` to `+0.016` in `CD`) than SU2 SST (`base_cd_annulus`), producing a net body forebody+base drag `+5 %` to `+6 %` above SU2 at `M = 3–5` (with the explicit caveat that a `d/D = 0.25` wind-tunnel sting raises base pressure relative to a free-flight wake). Fin-local Reynolds friction/wave drag, free-flight base pressure, and propulsion/input fidelity remain the primary drivers of high-Mach apogee misses.
3. **3D Finned ARCAS viscous SST (`M = 0.90–1.20`, `AoA = 0°, ±1°`, 16 cases):**
   - Packaged as a self-contained reproducible Colab/HPC generator (`scripts/cfd-qual/arcas_3d_phase4b_package.py`) and **locally verified end-to-end** on dryrun Gmsh OCC meshes (`short`: 78,987 cells, `long`: 170,807 cells, `forebody_fins=17, base=1, symmetry=1, farfield=3`) with `SU2_CFD -d` exiting `0` on both zero-incidence (`a0`) and pitched (`ap1`) configs. Full wall-resolved `y+ <= 1` 3D prism-layer execution at `Re/m = 9.8e6` requires `3–6M` cells, `>= 32 GiB` RAM, and `8–16` CPU-hours across 16 cases — deferred to Colab/HPC rather than running under-resolved 3D meshes locally.

---

## 1. Steep Subsonic Boattail Matrix (12 Medium Runs + 3-Level Grid Check)

All 12 medium runs use exact 2:1 nested structured multi-block meshes (`Re_L = 8.0e6`, `L = 0.508 m`, `D = 0.0508 m`, `d_sting / D_B = 0.435` matched to NACA RM A57I09, `D_B / D = 0.700` for the three conical steep geometries matching `B25-DM3`). Forebody and base segments are separated using exact Tecplot `FELINESEG` connectivity in `run_wave4_phase4b.py`.

| Case | `L/ΔD` | Half-angle | Mach | `CD_fore` | `CD_p,bt` (SU2) | `Δbt_p` vs gentle | Sep % | `CD_bt` (`RansMatrixA`) | SU2 − Astraea | `y+` med | Last-500 span |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `bt_steep_ld096_M060_medium` | 0.963 | 27.44° | 0.60 | 0.15126 | 0.05652 | +0.03979 | 57.5% | 0.04771 | +0.00881 | 0.59 | 0.400% |
| `bt_steep_ld096_M080_medium` | 0.963 | 27.44° | 0.80 | 0.15386 | 0.06079 | +0.04188 | 40.0% | 0.04831 | +0.01248 | 0.54 | 0.494% |
| `bt_steep_ld096_M087_medium` | 0.963 | 27.44° | 0.87 | 0.15827 | 0.06580 | +0.04537 | 45.0% | 0.04854 | +0.01726 | 0.52 | 0.359% |
| `bt_steep_ld200_M060_medium` | 2.000 | 14.04° | 0.60 | 0.14885 | 0.05280 | +0.03607 | 0.0% | 0.02362 | +0.02918 | 0.60 | 0.007% |
| `bt_steep_ld200_M080_medium` | 2.000 | 14.04° | 0.80 | 0.15887 | 0.06679 | +0.04788 | 7.5% | 0.02421 | +0.04258 | 0.56 | 0.007% |
| `bt_steep_ld200_M087_medium` | 2.000 | 14.04° | 0.87 | 0.15915 | 0.06993 | +0.04950 | 80.0% | 0.02467 | +0.04526 | 0.54 | 0.193% |
| `bt_steep_ld300_M060_medium` | 3.000 | 9.46° | 0.60 | 0.13103 | 0.03557 | +0.01884 | 0.0% | 0.00000 | +0.03557 | 0.60 | 0.002% |
| `bt_steep_ld300_M080_medium` | 3.000 | 9.46° | 0.80 | 0.13530 | 0.04183 | +0.02292 | 0.0% | 0.00000 | +0.04183 | 0.56 | 0.002% |
| `bt_steep_ld300_M087_medium` | 3.000 | 9.46° | 0.87 | 0.14789 | 0.05659 | +0.03616 | 5.0% | 0.00000 | +0.05659 | 0.54 | 0.009% |
| `rma57i09_boattail_M060_medium` | 4.706 | 6.06° | 0.60 | 0.10786 | 0.01673 | 0.00000 | 0.0% | 0.00000 | +0.01673 | 0.59 | 0.002% |
| `rma57i09_boattail_M080_medium` | 4.706 | 6.06° | 0.80 | 0.10845 | 0.01891 | 0.00000 | 0.0% | 0.00000 | +0.01891 | 0.55 | 0.002% |
| `rma57i09_boattail_M087_medium` | 4.706 | 6.06° | 0.87 | 0.10932 | 0.02043 | 0.00000 | 0.0% | 0.00000 | +0.02043 | 0.53 | 0.002% |

### Grid Independence (`bt_steep_ld096 @ M = 0.87`, `r = 2.0`)

| Grid level | `y+` med | Iterations | `rms[Rho]` | `CD_fore` | `CD_p,bt` | `CD_v` | Sep % | Last-500 span |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Coarse | 1.136 | 6,374 | −4.86 | 0.16363 | 0.07275 | 0.09222 | 40.0% | 0.165% |
| Medium | 0.519 | 7,499 | −4.12 | 0.15827 | 0.06580 | 0.09285 | 45.0% | 0.359% |
| Fine | 0.247 | 13,649 | −4.15 | 0.12687 | 0.03417 | 0.09334 | 40.0% | 0.538% |

- **Interpretation:** Skin friction `CD_v` is grid-independent within `1.2 %` (`0.0922 → 0.0929 → 0.0933`), whereas the separated boattail pressure integral `CD_p,bt` shifts from `0.0728 → 0.0658 → 0.0342` (`24.75 %` total `CD` shift medium→fine, `observed_order_p = -2.55`, non-asymptotic). On the fine grid, steady RANS resolves a sharper separated shear-layer reattachment bubble with slow pseudo-time drift (`rms[Rho] = -4.15`). Accordingly, steady axisymmetric RANS gives an upper/lower bracket (`0.034–0.066`) that straddles Astraea's existing `0.0485`, rather than a converged correction factor.

---

## 2. High-Mach Supersonic Coast Matrix (`M = 2.50–5.00`, 8 Medium Runs + 3-Level Grid Check)

Two `L/D = 10` axisymmetric HPR reference shapes (`Re_L = 8.0e6`, `D_B/D = 1.0`, `d_sting/D = 0.25`, base annulus area fraction `0.9375`, adiabatic wall):
- `vk_cyl_ld10`: Von Karman `fn = 5` nose + `5D` cylinder (exact mesh `S_wet / A_ref = 33.0707`)
- `togive_cyl_ld10`: 3:1 tangent ogive nose + `7D` cylinder (exact mesh `S_wet / A_ref = 36.1317`)

Note: `togive_cyl_ld10_M500_medium` required an adaptive low-CFL ramp (`CFL 1.0 → 8.0`, `VENKAT_LIMITER_COEFF = 0.05`) to avoid an iteration-0 shock overshoot at `M = 5.0` and converged to `span = 0.0014 %` in `46.6 s`.

| Case | Mach | `CD_fore` (SU2) | `CD_wave` (SU2) | `CD_fric` (SU2) | `CD_fric` (Astraea) | Fric diff | `CD_base,ann` (SU2) | `CD_base,ann` (Astraea) | Base diff | `y+` med |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `vk_cyl_ld10_M250_medium` | 2.50 | 0.10354 | 0.03307 | 0.07048 | 0.06785 | −3.73% | 0.09323 | 0.10911 | +17.03% | 0.24 |
| `vk_cyl_ld10_M300_medium` | 3.00 | 0.09570 | 0.03212 | 0.06358 | 0.05999 | −5.64% | 0.07491 | 0.08897 | +18.77% | 0.18 |
| `vk_cyl_ld10_M400_medium` | 4.00 | 0.08362 | 0.03071 | 0.05291 | 0.04735 | −10.50% | 0.04944 | 0.06235 | +26.12% | 0.11 |
| `vk_cyl_ld10_M500_medium` | 5.00 | 0.07479 | 0.02973 | 0.04506 | 0.03819 | −15.24% | 0.03428 | 0.04646 | +35.51% | 0.07 |
| `togive_cyl_ld10_M250_medium` | 2.50 | 0.17285 | 0.09668 | 0.07617 | 0.07413 | −2.68% | 0.09234 | 0.10911 | +18.15% | 0.26 |
| `togive_cyl_ld10_M300_medium` | 3.00 | 0.16195 | 0.09321 | 0.06874 | 0.06554 | −4.64% | 0.07412 | 0.08897 | +20.04% | 0.20 |
| `togive_cyl_ld10_M400_medium` | 4.00 | 0.14484 | 0.08831 | 0.05653 | 0.05174 | −8.48% | 0.04928 | 0.06235 | +26.52% | 0.13 |
| `togive_cyl_ld10_M500_medium` | 5.00 | 0.13431 | 0.08516 | 0.04915 | 0.04172 | −15.12% | 0.03578 | 0.04646 | +29.84% | 0.09 |

### Grid Independence (`vk_cyl_ld10 @ M = 4.00`, `r = 2.0`)

| Grid level | `y+` med | `CD_fore` | `CD_wave` | `CD_fric` | Last-500 span |
|---|---:|---:|---:|---:|---:|
| Coarse | 0.244 | 0.08432 | 0.03045 | 0.05387 | 0.0002% |
| Medium | 0.109 | 0.08362 | 0.03071 | 0.05291 | 0.0172% |
| Fine | 0.054 | 0.08288 | 0.03064 | 0.05224 | 0.1570% |

- **Interpretation:** Monotonic `< 0.90 %` change from coarse→medium (`0.845 %`) and medium→fine (`0.897 %`), confirming clean grid independence for attached supersonic coast flow (wave drag constant to `0.23 %`, skin friction within `1.3 %`).
- **Sting caveat on base drag:** The `d/D = 0.25` wind-tunnel sting relieves base wake suction relative to an unsupported free-flight base, so the `+17–36 %` difference between Astraea's free-flight base correlation and sting-annulus SU2 base drag is an **upper bound** on any free-flight base-drag excess. Combined with the `-3 %` to `-15 %` body skin-friction deficit, net axisymmetric body drag agrees within `~5–6 %` through `M = 5.0`, confirming that `Qu8k` / `Proteus 6` (`−20.3 %` / `−15.6 %`) cannot be fixed by ad-hoc adjustments to body friction alone.

---

## 3. 3D Finned ARCAS Viscous SST Package (`M = 0.90–1.20`, 16 Cases)

`scripts/cfd-qual/arcas_3d_phase4b_package.py` generates the full 16-case Colab/HPC execution bundle for NASA TN D-4013/D-4014 Short (`L = 13.702 in`) and Long (`L = 17.502 in`) 4-fin ARCAS models (`y >= 0` half-model, `y = 0` symmetry, 3D pitch `AoA = 0°, ±1°` in the `x–z` plane so `CP_x / L = -CM_y / CN_z`):
- 8 zero-incidence cases: Short & Long × `M = 0.90, 0.95, 1.00, 1.20` (`Re/m = 9.8e6`, Long `M = 0.95` kept prediction-only).
- 8 moment-slope cases: Short & Long × `M = 1.00, 1.20` × `AoA = -1°, +1°`.

**Local end-to-end verification (completed):**
- Gmsh 4.15.2 OCC half-model mesh generation succeeded on dryrun density:
  - `arcas_short`: `78,987` cells (`forebody_fins = 17` faces, `base = 1`, `symmetry = 1`, `farfield = 3`)
  - `arcas_long`: `170,807` cells (`forebody_fins = 17` faces, `base = 1`, `symmetry = 1`, `farfield = 3`)
- `SU2_CFD -d` dryrun validation returned `Exit Success` on both `arcas_short_M100_a0` and `arcas_short_M100_ap1` configs.
- **Why production execution is deferred to Colab/HPC:** Wall-resolved (`y+ <= 1`) 3D prism-layer meshes at `Re/m = 9.8e6` around 4 sharp double-wedge fins require `3–6M` cells per geometry, `>= 32 GiB` RAM per case, and `8–16` CPU-hours across all 16 cases — exceeding local interactive host memory (`15.5 GiB` available).

---

## 4. Verification Summary

- `python scripts/cfd-qual/verify_phase4b_results.py`: **`passed: true`**, `24/24` cases, `0` errors.
- `python scripts/cfd-qual/analyze_wave4_phase4b.py`: generated [`wave4-su2-phase4b-analysis.json`](wave4-su2-phase4b-analysis.json).
- Shipped WASM SHA-256 unchanged: `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`.
- `corepack pnpm benchmark:arcas` & `corepack pnpm test:arcas-runtime`: unchanged (all 4 ARCAS CA gates `< 15 %`, CP `3.61 pp`, 1,386/1,386 parity).
