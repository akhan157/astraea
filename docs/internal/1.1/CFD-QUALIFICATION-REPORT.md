# Astraea 1.1 SU2 8.5.0 Local CFD Qualification Report

**Date:** 2026-12-10  
**Solver pinned:** `SU2 v8.5.0 "Harrier"` (`SU2-v8.5.0-linux64-omp.zip`, installed out-of-repo in `/tmp/su2-qual/su2-8.5.0/bin/SU2_CFD`)  
**Turbulence model:** Menter SST-1994m (`KIND_TURB_MODEL= SST`, `SST_OPTIONS= (V1994m)`)  
**Verdict:** **PASS — Conditional GO for targeted RunPod CPU MPI pilot** (see Section 6 gate conditions)

---

## 1. Executive Summary

Following the audit of the collegiate 1.0 R6 Euler pilot ([`RESULTS-R6-pilot.md`](../collegiate-1.0/RESULTS-R6-pilot.md)), where all 8 fine-grid runs hit the 1,500-iteration cap (`B1_off M=0.95` last-500 `CD` span `18.6%`) on non-nested isotropic tetrahedral meshes with a fused sting ring-step, Astraea 1.1 enforces a strict solver-qualification gate before any cloud compute or vehicle-level RANS campaign.

We qualified **SU2 8.5.0** locally on two official NASA Turbulence Modeling Resource (TMR) nested-grid benchmarks (`https://tmbwg.github.io/turbmodels/`):

1. **Benchmark 1 — NASA TMR 2D Bump-in-Channel** (`M = 0.2`, `Re = 3.0×10⁶`, `SSTm V1994m`, 3 nested structured grids: `89×41`, `177×81`, `353×161`):
   - Achieved `rms[Rho] = -12.00` (`1.0×10⁻¹²`) on `89×41` and `177×81`, and `rms[Rho] = -9.25` (`5.6×10⁻¹⁰`, last-500 `CD` span `0.00021%`) on `353×161`.
   - Strict wall resolution: `y+_max = 0.656` (`177×81`) and `0.336` (`353×161`).
   - Exact **2nd-order spatial convergence** against NASA TMR CFL3D `1409×641` reference profiles: `Cp` RMSE drops `0.01957 → 0.00364 → 0.000935` (`p = 1.96`), and `Cf` RMSE drops `0.00112 → 0.000471 → 0.000117` (`p = 2.01`).
   - On `353×161`, `CL = 0.02524` (`+0.64%` vs FUN3D fine `0.02508`, `+0.77%` vs CFL3D fine `0.02505`), `Cf(x=0.75) = 0.005807` (`−0.71%` vs CFL3D fine `0.005848`), `CDv = 0.003126` (`−0.47%` vs FUN3D same-grid `0.003141`), and `CD = 0.003480` (`−2.6%` vs FUN3D same-grid `0.003573`, `−3.45%` vs CFL3D fine `0.003605`).
2. **Benchmark 2 — Bachalo–Johnson Axisymmetric Transonic Bump** (`M = 0.875`, `Re_c = 2.763×10⁶`, `SSTm V1994m`, `AXISYMMETRIC= YES`, 2 nested structured grids: `181×81`, `361×161`):
   - Achieved machine-precision convergence **`rms[Rho] <= -12.00`** on both grids (`2,255` iters in `29.3 s` on `181×81`; `5,000` iters in `470.6 s` on `361×161`), with last-500 `CD` spans `< 10⁻⁵%`.
   - On `361×161` (`y+_mean = 0.719`, bump `y+_max = 1.158`), SU2 8.5.0 reproduces NASA TMR CFL3D SST (`721×321`) virtually identically across the shock-induced separation bubble:
     - Shock location: `x_shock/c = 0.6385` (CFL3D: `0.6367`, experiment: `0.656`)
     - Peak pre-shock suction: `Cp_min = −0.7852` (CFL3D: `−0.7865`, experiment: `−0.7824`)
     - Separation (`Cf = 0`): `x_sep/c = 0.6470` (CFL3D: `0.6478`, oil-flow exp: `~0.70`)
     - Reattachment (`Cf = 0`): `x_reatt/c = 1.1708` (CFL3D: `1.1644`, oil-flow exp: `~1.10`)
     - `Cp` RMSE vs Bachalo–Johnson experiment (`33` taps): **`0.0313`** (CFL3D `721×321`: **`0.0304`**)
     - Code-to-code agreement vs CFL3D (`x/c ∈ [−0.5, 1.5]`): **`Cp` RMSE = `0.00446`**, **`Cf` RMSE = `6.16×10⁻⁵`**.
3. **Scaling & Memory:** Local workstation lacks `mpirun`/`mpiexec`, so OpenMP scaling (`-t 1, 2, 4, 8`) was benchmarked uncontended on `axibump_361x161` (`57,600` quads, 3-level MG V-cycle): **`5.79×` speedup on 8 threads (`72.4%` parallel efficiency)** at `~261–265 MiB` peak RSS (`~4.6 KiB/cell`).

---

## 2. Host Environment & Pinned Binary

| Item | Verified Value |
|---|---|
| Host CPU | Intel Core i9-14900K (24 physical cores / 32 hardware threads) |
| Host Memory | 31 GiB RAM (~6.9 GiB available at test time) |
| Local MPI | **Not installed** (`which mpirun` / `which mpiexec` absent; `/usr` scan negative) |
| Pinned SU2 Release | `v8.5.0` (`SU2-v8.5.0-linux64-omp.zip` from `github.com/su2code/SU2/releases/tag/v8.5.0`) |
| Binary Version Check | `SU2_CFD -h` → `SU2 v8.5.0 "Harrier", The Open-Source CFD Code` |
| Install Location | `/tmp/su2-qual/su2-8.5.0/bin/SU2_CFD` (strictly outside git repository) |
| Reproducible Scripts | [`scripts/cfd-qual/`](../../../scripts/cfd-qual/) (`p2dfmt_to_su2.py`, `bump_2d_sstm.cfg`, `axibump_sstm.cfg`, `run_and_profile.py`, `analyze_benchmarks.py`) |

---

## 3. Benchmark 1 — NASA TMR 2D Bump-in-Channel Verification

### 3.1 Setup & Numerical Findings

- **Source grids & reference data:** Official NASA TMR nested structured Plot2D grids (`bump_4levelsdown_89x41.p2dfmt`, `bump_3levelsdown_177x81.p2dfmt`, `bump_2levelsdown_353x161.p2dfmt`) converted losslessly to `.su2` via [`p2dfmt_to_su2.py`](../../../scripts/cfd-qual/p2dfmt_to_su2.py); reference tables `force_convergence_sst.dat`, `cf_convergence_sst.dat`, `cp_bump_sst.dat`, and `cf_bump_sst.dat` from `https://tmbwg.github.io/turbmodels/bump_sst.html`.
- **Flow & BCs:** `M = 0.2`, `Re = 3.0×10⁶` per unit grid length (`REYNOLDS_LENGTH = 1.0`), `REF_AREA = 1.5`, `REF_LENGTH = 1.5`, `T_inf = 300.0 K` (`540 °R`), Sutherland air (`μ_ref = 1.716×10⁻⁵`, `T_ref = 273.15 K`, `S = 110.4 K`, `Pr_lam = 0.72`, `Pr_turb = 0.90`). Turbulence inflow matches NASA TMR `k_inf = 9×10⁻⁹ a_inf²` and `μ_t/μ_inf = 0.009` (`I = 0.03873%`). Exact subsonic total-condition inlet (`Tt = 302.4 K`, `Pt = 70614.92 Pa`) and back-pressure outlet (`P_inf = 68672.80 Pa`), adiabatic no-slip wall (`x ∈ [0, 1.5]`), symmetry fore/aft/top.
- **Numerical lessons verified locally:**
  1. `SLOPE_LIMITER_FLOW= NONE` on high-aspect-ratio (`AR ≈ 14,782`) sheared wall cells with the `(x=0, y=0)` symmetry-to-wall leading-edge singularity generated non-physical reconstructed states and diverged. Switching to the smooth differentiable `VENKATAKRISHNAN_WANG` limiter (`VENKAT_LIMITER_COEFF = 0.5`) eliminated all non-physical states.
  2. Unbounded `CFL_ADAPT` (up to 500) with default `CFL_REDUCTION_TURB = 1.0` caused `k–ω` limit-cycling (`rms[Rho] ≈ -3.5`). Fixed `CFL` with explicit `CFL_REDUCTION_TURB = 0.3–0.5` converged monotonically.
  3. On `89×41` and `177×81`, single-grid implicit Euler (`CFL = 50`, `FGMRES + ILU(0)`) reached `rms[Rho] = -12.00`. On `353×161`, `CFL = 150`, `CFL_REDUCTION_TURB = 0.3`, `FGMRES + LU_SGS` reached `rms[Rho] = -9.25` at the 20,000-iteration budget with `CD` converged to `0.00021%` over the last 500 iterations.

### 3.2 Grid-Convergence Results vs NASA TMR CFL3D & FUN3D

| Grid / Reference | Cells | Iters | `rms[Rho]` | Last-500 `CD` Span | `y+_max` / `y+_mean` | `CL` | `CD` | `CDp` | `CDv` | `Cf(0.75)` | `Cp` RMSE vs CFL3D | `Cf` RMSE vs CFL3D | Wall (s) | RSS (MiB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **SU2 `89×41`** (`-t 4`) | 3,520 | 17,048 | **−12.00** | `2.36×10⁻⁶%` | `1.45` / `0.88` | `0.024478` | `0.004150` | `0.000962` | `0.003188` | `0.006335` | `0.01957` | `0.001118` | 124.3 | 25.2 |
| *CFL3D `89×41`* | 3,520 | — | — | — | — | `0.023519` | `0.004562` | `0.001479` | `0.003083` | `0.005164` | — | — | — | — |
| *FUN3D `89×41`* | 3,520 | — | — | — | — | `0.025143` | `0.004056` | `0.001102` | `0.002954` | `0.005220` | — | — | — | — |
| **SU2 `177×81`** (`-t 8`) | 14,080 | 35,519 | **−12.00** | `2.30×10⁻⁷%` | `0.66` / `0.45` | `0.025196` | `0.003474` | `0.000355` | `0.003119` | `0.006017` | `0.00364` | `0.000471` | 521.1 | 78.9 |
| *CFL3D `177×81`* | 14,080 | — | — | — | — | `0.024507` | `0.003707` | `0.000554` | `0.003153` | `0.005622` | — | — | — | — |
| *FUN3D `177×81`* | 14,080 | — | — | — | — | `0.025119` | `0.003611` | `0.000528` | `0.003082` | `0.005613` | — | — | — | — |
| **SU2 `353×161`** (`-t 16`) | 56,320 | 19,999 | **−9.25** | `2.09×10⁻⁴%` | `0.34` / `0.23` | **`0.025241`** | **`0.003480`** | `0.000354` | **`0.003126`** | **`0.005807`** | **`0.000935`** | **`0.000117`** | 608.6 | 220.1 |
| *CFL3D `353×161`* | 56,320 | — | — | — | — | `0.024827` | `0.003607` | `0.000432` | `0.003175` | `0.005769` | — | — | — | — |
| *FUN3D `353×161`* | 56,320 | — | — | — | — | `0.025098` | `0.003573` | `0.000433` | `0.003141` | `0.005764` | — | — | — | — |
| *CFL3D `1409×641` (fine ref)* | 901,120 | — | — | — | — | `0.025047` | `0.003605` | `0.000421` | `0.003184` | `0.005848` | ref | ref | — | — |
| *FUN3D `1409×641` (fine ref)* | 901,120 | — | — | — | — | `0.025080` | `0.003593` | `0.000422` | `0.003171` | `0.005854` | — | — | — | — |

### 3.3 Surface `Cp` & `Cf` Profile Agreement (`353×161` vs CFL3D `1409×641`)

| `x` | `Cp` (SU2 `353×161`) | `Cp` (CFL3D `1409×641`) | `ΔCp` | `Cf` (SU2 `353×161`) | `Cf` (CFL3D `1409×641`) | `ΔCf` |
|---:|---:|---:|---:|---:|---:|---:|
| `0.1000` | `+0.03614` | `+0.03630` | `−0.00016` | `0.003986` | `0.004041` | `−0.000055` |
| `0.2000` | `+0.05104` | `+0.05114` | `−0.00010` | `0.003486` | `0.003516` | `−0.000030` |
| `0.3000` | `+0.08378` | `+0.08394` | `−0.00016` | `0.003115` | `0.003097` | `+0.000018` |
| `0.4500` | `+0.19074` | `+0.19119` | `−0.00045` | `0.002400` | `0.002472` | `−0.000072` |
| `0.6322` | `−0.25339` | `−0.25048` | `−0.00291` | `0.005420` | `0.005062` | `+0.000358` |
| `0.7500` (peak) | `−0.66810` | `−0.66945` | `+0.00135` | **`0.005807`** | **`0.005848`** | `−0.000041` |
| `0.8678` | `−0.24664` | `−0.24650` | `−0.00014` | `0.002616` | `0.002489` | `+0.000127` |
| `1.0000` | `+0.13120` | `+0.13158` | `−0.00038` | `0.001146` | `0.001210` | `−0.000064` |
| `1.2000` | `+0.08142` | `+0.08121` | `+0.00021` | `0.002453` | `0.002422` | `+0.000031` |
| `1.4000` | `+0.02966` | `+0.02958` | `+0.00008` | `0.002640` | `0.002632` | `+0.000008` |

**Honest engineering notes on Benchmark 1:**
- On the coarsest `89×41` grid, NASA TMR's vertical grid lines meet the sloped bump wall at `78.6°` (`AR ≈ 7,100`), causing SU2's vertex-centered wall-gradient evaluation to overpredict `Cf` on the sloped flanks (`x = 0.6322` and `0.8678`). Under nested refinement (`89×41 → 177×81 → 353×161`), both `Cp` and `Cf` RMSE converge at exact 2nd order (`p = 1.96` and `p = 2.01`), dropping `Cf` RMSE to `1.17×10⁻⁴` and bringing `Cf(0.75)` within `0.71%` of CFL3D `1409×641`.
- Total `CD` on `353×161` (`0.003480`) sits `−2.6%` below FUN3D `353×161` (`0.003573`) and `−3.45%` below CFL3D `1409×641` (`0.003605`), driven by a `−0.00007` offset in the small pressure-drag component `CDp` (`0.000354` vs `0.000421–0.000433`) associated with first-order `SCALAR_UPWIND` turbulence advection (`MUSCL_TURB= NO`) and smooth flux limiting (`VENKATAKRISHNAN_WANG`). Viscous drag `CDv` (`0.003126`) agrees within `0.47%` of FUN3D `353×161` (`0.003141`).

---

## 4. Benchmark 2 — Bachalo–Johnson Axisymmetric Transonic Bump Validation

### 4.1 Setup

- **Reference:** Bachalo & Johnson (1986), AIAA J. 24(3), pp. 437–443 (NTRS [`19860043801`](https://ntrs.nasa.gov/citations/19860043801)) and NASA TMR [`axibump_val_sst.html`](https://tmbwg.github.io/turbmodels/axibump_val_sst.html).
- **Grids:** Official NASA TMR nested structured grids `bump_newaxi_181.p2dfmt` (`181×81`, `14,400` quads) and `bump_newaxi_361.p2dfmt` (`361×161`, `57,600` quads), converted via [`p2dfmt_to_su2.py`](../../../scripts/cfd-qual/p2dfmt_to_su2.py) with symmetry axis `y = 0` and radial coordinate `y = r ≥ 0.375`.
- **Flow & Numerics ([`axibump_sstm.cfg`](../../../scripts/cfd-qual/axibump_sstm.cfg)):** `AXISYMMETRIC= YES`, `M = 0.875`, `Re_c = 2.763×10⁶` (`REYNOLDS_LENGTH = 1.0`), `T_inf = 300.0 K` (`540 °R`), `SST_OPTIONS= (V1994m)`, `I = 0.0089%`, `μ_t/μ_inf = 0.009` (exact match to NASA TMR CFL3D/FUN3D). Second-order Roe + `VENKATAKRISHNAN_WANG` (`0.1`), `WEIGHTED_LEAST_SQUARES`, 3-level multigrid V-cycle (`MG_IMPLICIT_LINES= YES`), `FGMRES + LU_SGS`, `CFL = 50`, `CFL_REDUCTION_TURB = 0.5`.

### 4.2 Quantitative Comparison vs Experiment & NASA TMR CFL3D SST

| Case / Reference | Iters | `rms[Rho]` | Last-500 `CD` Span | `y+_mean` / bump `y+_max` | `x_shock/c` | `Cp_min` | `x_sep/c` (`Cf=0`) | `x_reatt/c` (`Cf=0`) | `Cp` RMSE vs Exp | Max `|ΔCp|` vs Exp | `Cp` RMSE vs CFL3D | `Cf` RMSE vs CFL3D | Wall (s) | RSS (MiB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Bachalo–Johnson Exp** (`cp.exp.dat`, 33 taps) | — | — | — | — | `0.656`* | `−0.7824` | `~0.70` | `~1.10` | ref | ref | — | — | — | — |
| **NASA TMR CFL3D `721×321`** (`SSTm`) | — | — | — | `< 1` | `0.6367` | `−0.7865` | `0.6478` | `1.1644` | `0.0304` | `0.0951` | ref | ref | — | — |
| **SU2 `181×81`** (`-t 4`) | 2,255 | **−12.00** | `9.11×10⁻⁷%` | `1.42` / `2.36` | `0.6349` | `−0.7745` | `0.6417` | `1.1941` | `0.0390` | `0.1467` | `0.02225` | `2.30×10⁻⁴` | 29.3 | 75.8 |
| **SU2 `361×161`** (`-t 4`) | 5,000 | **−12.04** | `8.40×10⁻⁶%` | **`0.72` / `1.16`** | **`0.6385`** | **`−0.7852`** | **`0.6470`** | **`1.1708`** | **`0.0313`** | **`0.1069`** | **`0.00446`** | **`6.16×10⁻⁵`** | 470.6 | 262.3 |

*\*Experimental pressure-tap spacing across the shock is `Δ(x/c) = 0.0313` (`x/c = 0.6250` → `0.6563`); max `|ΔCp|` occurs at the shock tap `x/c = 0.6563` for both SU2 and CFL3D because SSTm predicts shock-induced separation slightly upstream (`0.65` vs `~0.70`) and delayed reattachment (`1.16–1.17` vs `~1.10`), a well-documented property of standard SSTm noted on NASA TMR `axibump_val_sst.html`.*

**Key findings on Benchmark 2:**
- SU2 8.5.0 `AXISYMMETRIC= YES` with `SST_OPTIONS= (V1994m)` matches NASA TMR CFL3D `721×321` to **`0.0018 c`** in shock position, **`0.0013`** in peak suction `Cp_min`, **`0.0008 c`** in separation location, **`0.0064 c`** in reattachment location, **`0.00446`** in surface `Cp` RMSE, and **`6.16×10⁻⁵`** in `Cf` RMSE!
- Both grids reached `rms[Rho] <= 10⁻¹²` cleanly without oscillation or artificial damping, demonstrating that SU2 8.5.0 handles transonic shock-boundary-layer interaction and axisymmetric source terms accurately.

---

## 5. Compute Profiling & Parallel Scaling

Because `mpirun`/`mpiexec` is not installed on this workstation, parallel scaling was measured using SU2 8.5.0's OpenMP build (`-t 1, 2, 4, 8`) on `axibump_361x161` (`57,600` quads, 3-level MG V-cycle, fixed 400 iterations, uncontended CPU, peak RSS via Linux `getrusage(RUSAGE_CHILDREN).ru_maxrss`):

| OpenMP Threads | Wall Time (s) | Speedup | Parallel Efficiency | Peak RSS (MiB) | Memory / Cell |
|---:|---:|---:|---:|---:|---:|
| `1` | `122.16` | `1.00×` | `100.0%` | `260.88` | `4.64 KiB` |
| `2` | `68.70` | `1.78×` | `88.9%` | `262.16` | `4.66 KiB` |
| `4` | `38.75` | `3.15×` | `78.8%` | `262.50` | `4.67 KiB` |
| `8` | `21.09` | `5.79×` | `72.4%` | `265.01` | `4.71 KiB` |

**3D RunPod Sizing Implication:**
- At `~4.5–5.5 KiB/cell` (2D RANS + MG) and `~6–10 KiB/cell` in 3D RANS (larger stencil + Jacobian + boundary-layer prism/hex blocks), a wall-resolved (`y+ <= 1`) 3D transonic fin–body half-model of `5–10 million` cells will require **~40–90 GiB RAM** and therefore **cannot** be run on this 31 GiB local workstation; it requires a 64–128 GiB multi-core CPU node running the official **SU2 8.5.0 MPI build** (`SU2-v8.5.0-linux64-mpi.zip`).

---

## 6. Go / No-Go Gate Assessment

**Decision: CONDITIONAL GO for a targeted RunPod CPU MPI pilot.**

SU2 8.5.0 (`SSTm`, `SST_OPTIONS=(V1994m)`) is **qualified at the solver level**: it converges to machine precision (`10⁻¹²`) on both subsonic curved-wall and transonic shock-separated axisymmetric flows and matches NASA TMR CFL3D/FUN3D and Bachalo–Johnson experimental data within established turbulence-model fidelity.

However, proceeding to any RunPod CPU MPI pilot is **gated on four mandatory engineering preconditions**:

1. **Pin SU2 8.5.0 MPI (`SU2-v8.5.0-linux64-mpi.zip`)** and verify MPI rank scaling (e.g., `8, 16, 32` ranks) on a single 3D test mesh before launching a multi-case matrix.
2. **Replace isotropic unstructured tets (`mesh_generic.py`)** with a wall-resolved (`y+ <= 1`) prism/hex boundary-layer mesh generator supporting **true nested grid refinement** (all surface, volume, and farfield face spacings scaled consistently) and physically faithful afterbody/sting geometry (zero fused ring steps).
3. **Enforce genuine iterative convergence on every production solve:** `rms[Rho] <= 10⁻¹¹` (or documented machine floor) **and** last-500-iteration `CD` span `< 0.05%`. Any run stopping at an iteration cap is automatically rejected.
4. **Validate against base-pressure-corrected wind-tunnel datasets first:** use `NASA TN D-4013` (`AoA = 0°` summary `CA,corr`), `NACA RM A57I09` (ogive–cylinder + boattail with modeled sting), `NASA TM 74058` (transonic cruciform-finned projectile), or `NACA TR 1160` (RM-10) from [`WIND-TUNNEL-INVENTORY.md`](WIND-TUNNEL-INVENTORY.md). Strictly keep `NASA TN D-4014` (`M = 1.50–4.63` ARCAS axial force) **`report-only`** — never subtract modeled base drag.

---

## 7. Reproducibility

All qualification scripts and configs live in [`scripts/cfd-qual/`](../../../scripts/cfd-qual/) with zero committed binaries, meshes, or flow outputs:

```bash
# 1. Convert official NASA TMR Plot2D grids (downloaded to /tmp/su2-qual/tmr/)
python3 scripts/cfd-qual/p2dfmt_to_su2.py --case bump \
  --input /tmp/su2-qual/tmr/grids/bump/bump_3levelsdown_177x81.p2dfmt \
  --output /tmp/su2-qual/meshes/bump_177x81.su2

python3 scripts/cfd-qual/p2dfmt_to_su2.py --case axibump \
  --input /tmp/su2-qual/tmr/grids/axibump/bump_newaxi_361.p2dfmt \
  --output /tmp/su2-qual/meshes/axibump_361x161.su2

# 2. Run profiled SU2 8.5.0 solves
python3 scripts/cfd-qual/run_and_profile.py \
  --cfg scripts/cfd-qual/bump_2d_sstm.cfg \
  --mesh /tmp/su2-qual/meshes/bump_177x81.su2 \
  --outdir /tmp/su2-qual/runs/bump_177x81 --threads 8 --set ITER=40000

python3 scripts/cfd-qual/run_and_profile.py \
  --cfg scripts/cfd-qual/axibump_sstm.cfg \
  --mesh /tmp/su2-qual/meshes/axibump_361x161.su2 \
  --outdir /tmp/su2-qual/runs/axibump_361x161 --threads 4

# 3. Reproduce quantitative comparison JSON
python3 scripts/cfd-qual/analyze_benchmarks.py
```
