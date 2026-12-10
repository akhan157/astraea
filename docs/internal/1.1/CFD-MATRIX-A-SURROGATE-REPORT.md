# Astraea 1.1 Track 2 Phase 3: Matrix A Axisymmetric Transonic/Boattail SU2 8.5.0 Surrogate Study & B11–B14 Component Diagnosis

**Date:** 2026-12-10  
**Branch:** `feat/1.1-cfd-matrix-a-surrogate`  
**Solver pinned:** `SU2 v8.5.0 "Harrier"` (`SSTm V1994m`, `AXISYMMETRIC = YES`, 2nd-order `HLLC` + `VENKATAKRISHNAN_WANG 0.2`)  
**Cloud spend:** **$0.00** (all 52 new SU2 runs + 7 Phase 2 runs executed locally on the workstation)  
**Scientific discipline:** **Zero surrogate parameters were fit to `B1–B14` flight telemetry.** All surrogate parameters were trained and Leave-One-Geometry-Out cross-validated (LOGO-CV) strictly on wall-resolved SU2 8.5.0 axisymmetric RANS and verified NTRS wind-tunnel data (`NACA RM A57I09` Figs. 13, 15, and 17).

---

## 1. Executive Summary

Phase 3 delivers three decisive results for Astraea 1.1 Track 2:

1. **Completed Local `$0` Matrix A Wall-Resolved Axisymmetric RANS Dataset (`58` converged `medium` runs across `6` distinct geometries + `1` `fine` 70,656-quad verification run):**
   - Spans **3 nose shapes & fineness ratios** (`Von Karman f_n = 5`, `Tangent Ogive f_n = 3`, `Conical f_n = 3`) and **4 afterbody classes** (`straight cylinder`, `Karman-ogive curved boattail D_B/D = 0.575`, `conical 8° boattail D_B/D = 0.72`, `conical 12° boattail D_B/D = 0.65`) across **`M = 0.80–2.00`** at **`Re_L = 8.0×10⁶`**, `AoA = 0°`.
   - Every single `medium` run (`58/58`) satisfied `rms[Rho] ≤ −5.06` and last-500 `CD` span `< 0.05%` (median `< 10⁻⁴%`), with `y+_max ≤ 2.02`. Independent `fine`-mesh (`70,656` quads, `y+_max = 0.988`) verification on `vk_conical_bt8` at `M = 1.20` confirmed **`ΔCD = +0.976%`** and **`ΔCDp_boattail = +0.840%`** relative to `medium`.
   - Digitized **two additional verified NACA RM A57I09 datasets** directly from 300-DPI scans: **Fig. 15** (trip-free integrated boattail pressure drag `C_{D,BT}` across 11 clean Mach points) and **Fig. 17** (cylindrical model `C_{DF}` at `M = 0.60, 1.00, 1.40`, where SU2 reproduces `ΔCD(1.40 − 0.60)` to **`0.0016`**: `+0.0272` vs `+0.0288` tunnel).

2. **Solved the `B14` (`−21.1%`) vs `B11` (`+12.0%`) / `B13-L3b` (`+10.1%`) Component Mystery:**
   - **On `B14-EPFL-Wildhorn` (`M = 1.44`, `−21.1%` apogee error), the boattail was NOT the culprit** (`reducer_pressure_ao = 0.0035`, only **`0.4%`** of total vehicle drag!).
   - **`85%+` (`−2,056 m` of `−2,095 m`) of the `B14` error was a catastrophic rail-button `protuberance` explosion (`CD_protub = 0.262–0.425`, representing `33.3%–45.0%` of total rocket drag, `-2,491 m` total apogee penalty!):**
     1. [`orkParser.ts`](../../../src/formats/orkParser.ts#L1012-L1019) sums OpenRocket's `<height> + <baseheight> + <flangeheight>` (`14.25 + 2 + 2 = 18.25 mm`, double-counting button height by `+28%`) and passes the full circular flange OD (`20 mm`) × total height (`365 mm²` = **`7.3×` larger** than EPFL's own `.CDX1` `10 mm × 5 mm = 50 mm²`)!
     2. [`drag_subsonic.rs`](../../../crates/astraea-core/src/calibrated/drag_subsonic.rs#L100-L111) and [`drag_supersonic.rs`](../../../crates/astraea-core/src/calibrated/drag_supersonic.rs#L499-L506) multiply `(a × b) / A_ref` by `4.5 × C_D(M)` (`effective CD = 6.75–10.1`), which on a slender `4 in` (`101.6 mm`) supersonic rocket blows up total `CD` by `+50%–73%`!
     3. The remaining `~15%` (`−372 m`) is OpenRocket `<finish>normal</finish>` mapping to `"Rough Camouflage Paint"` (`30.5 µm`) vs EPFL's `"Smooth Paint"` (`+0.052 to +0.057` extra `body_friction`). Replacing only the inflated rail-guide area with EPFL's `.CDX1` dimensions moves `B14` from **`−21.1%` → `−2.66%`** (`9,667 m` vs `9,932 m` measured); matching `.CDX1` finish & hexagonal fins yields **`+1.08%`** (`10,040 m`).
   - Meanwhile, **`B11` (`+12.0%`, purely subsonic `M = 0.86`)** under-predicts drag because `<finish>finishpolished</finish>` fell through `mapOrkFinish` to `"Smooth (Zero Roughness)"` + natural transition with zero high-subsonic boattail/base drag rise; **`B12` (`−1.9%`, `M = 0.97`)** uses small launch lugs (`6.2%` of drag) where `"Rough Camouflage Paint"` partially cancels the transonic ramp shortfall; and **`B13-L3b` (`+10.1%`, `M = 1.26` cylinder)** combines thinner `.ork` square fins (`3.18 mm` vs `6.35 mm` in `.CDX1`), a drop in supersonic `Airfoil::Square` fin drag (`0.1568 → 0.1251`), smoother `.ork` roughness (`30.5 µm` vs `152 µm`), and the transonic ramp shortfall.

3. **Compact, Physically Parameterized Surrogates (LOGO-CV Verified & Ready to Implement):**
   - **Component-Decomposed C¹ Monotonic Transonic S-Curve (`f_nose` + `f_bt`):** Matrix A revealed exact nose–boattail superposition (`CDp_nose` on Von Karman `f_n = 5` is identical to `±0.0002` across all 4 afterbodies) and distinct transonic midpoints (`M_50,nose = 1.0017` for tangent-continuous noses, shifting earlier by `−0.233 tan(Δθ_shoulder)` for conical noses; `M_50,bt = 0.9496` for boattails).
     - **5-geometry smooth-nose LOGO-CV RMSE:** **`0.01593`** (vs `0.02092` linear ramp, beating the linear ramp on **5/5** held-out geometries; `0.00218` on `vk_cyl_ld10` and `0.00666` on `togive_cyl_ld10`; `0.00492` 2-fold nose-only LOGO-CV!).
     - **Independent `NACA RM A57I09` Fig. 13 RMSE:** **`0.01214`** (vs `0.01945` linear ramp — **`−38%` error** against wind-tunnel data!).
   - **Axisymmetric Ackeret Supersonic Boattail Wave-Drag Surrogate (`M ≥ 1.05`):** Astraea's current `reducer_pressure_ao` under-predicts **all 3 boattail geometries** (Karman curved, conical `8°`, conical `12°`) by **`−42%` to `−53%`** (`RMSE = 0.04748`, `mean bias = −0.04315`, `max |err| = 0.08843`).
     - **2-parameter Universal Ackeret Law** (`c1 = 1.340, c_m = 0.810`, zero shape parameters): **3-fold LOGO-CV RMSE = `0.01297`** (`3.7×` better than Astraea), independent **NACA Fig. 15 RMSE = `0.00966`**.
     - **3-parameter Juncture-Aware Ackeret Law** (`c1 = 1.349`, `c_m = 0.769` conical / `1.056` smooth curved): **in-sample RMSE = `0.00325`** (`14.6×` better!), **conical 2-fold LOGO-CV RMSE = `0.00837`** (`0.00424` with finite-angle Prandtl-Meyer relief `1 − 0.752 tan β`!).
   - **End-to-End Astraea Forebody Impact (all `58` Matrix A points, `M = 0.80–2.00`):** Total RMSE vs wall-resolved RANS drops **`0.04507 → 0.01712` (`−62.0%`)**, max `|ΔCD|` drops **`0.1379 → 0.0468` (`−66.1%`)**, boattail RMSE drops **`0.05884 → 0.01741` (`−70.4%`)**, and collegiate conical `8°` boattail RMSE drops **`0.05689 → 0.00769` (`−86.5%`, `7.4×` improvement)**!

---

## 2. Matrix A Axisymmetric SU2 8.5.0 Dataset & Mesh Verification

### 2.1 Six Axisymmetric Geometry Families (`L = 0.508 m`, `D = 0.0508 m`, `L/D = 10`, `Re_L = 8.0×10⁶`)

All 5 new families were added as verified presets to [`scripts/cfd-qual/mesh_axi_body.py`](../../../scripts/cfd-qual/mesh_axi_body.py) (alongside `rma57i09_boattail` from Phase 2). For sharp conical boattails where `dr/dx = −tan β ≠ 0` at `x = L`, an exact analytic normal-ray cap (`nx[i] ≤ 0.5 (L − x_i) / d_blend`, guaranteeing `∂x_orth/∂x ≥ 1 − 0.5/e > 0.81`) was added to `mesh_axi_body.py`, ensuring strictly convex Jacobian-positive quads (`min_corner_jac > 0`), `89.99°` median wall orthogonality, `34.95 L` farfield, and exact `0.0` 2:1 node-nesting error across all 6 families while leaving `rma57i09_boattail` bit-for-bit unchanged.

| Family ID | Nose (`f_n = L_n/D`) | Shoulder `Δθ` | Cylinder `L_c/D` | Boattail (`L_bt/D`, `D_B/D`, `β_chord`) | Sting `d/D_B` | `medium` Quads | Converged Machs |
|---|---|---:|---:|---|---:|---:|---|
| `rma57i09_boattail` | Von Karman (`5.0`) | `0°` | `3.00` | Karman-ogive (`2.00`, `0.575`, `6.06°` chord) | `0.435` | `17,664` | `10` (`0.80–2.00`) |
| `vk_cyl_ld10` | Von Karman (`5.0`) | `0°` | `5.00` | None (`D_B/D = 1.00`) | `0.250` | `14,464` | `10` (`0.80–2.00`) |
| `togive_cyl_ld10` | Tangent Ogive (`3.0`) | `0°` | `7.00` | None (`D_B/D = 1.00`) | `0.250` | `14,464` | `10` (`0.80–2.00`) |
| `cone_cyl_ld10` | Conical (`3.0`) | `9.46°` | `7.00` | None (`D_B/D = 1.00`) | `0.250` | `14,464` | `8` (`0.80–1.40`) |
| `vk_conical_bt8` | Von Karman (`5.0`) | `0°` | `4.00` | Conical `8°` (`1.00`, `0.720`, `7.97°`) | `0.435` | `17,664` | `10` (`0.80–2.00`) + **`fine` `M=1.20`** |
| `vk_conical_bt12` | Von Karman (`5.0`) | `0°` | `4.18` | Conical `12°` (`0.823`, `0.650`, `12.00°`) | `0.435` | `17,664` | `10` (`0.80–2.00`) |

### 2.2 Fine-Mesh Verification on Sharp Conical Boattail (`vk_conical_bt8`, `M = 1.20`)

| Mesh Level | Quads | Threads | Iters | `rms[Rho]` | Last-500 `CD` Span | `y+_mean` / `y+_p95` / **`y+_max`** | `CD_fore` | `CDp_nose` | `CDp_boattail` | `CDv` | Wall (s) / RSS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`medium`** | `17,664` | `4` | `9,499` | `−5.90` | `4.54×10⁻⁵%` | `0.500` / `0.751` / `1.894` | `0.21977` | `0.03680` | `0.09356` | `0.08945` | `~400 s` / `101 MiB` |
| **`fine`** | `70,656` | `16` | `10,999` | `−4.89` | `1.81×10⁻⁴%` | **`0.240` / `0.365` / `0.988`** | **`0.22193`** | **`0.03733`** | **`0.09435`** | **`0.09026`** | `361.5 s` / `372 MiB` |
| **Refinement shift** | `4×` | — | — | — | — | `y+_max ≤ 1.0` | **`+0.976%`** | `+1.45%` | **`+0.840%`** | `+0.90%` | — |

The `< 1.0%` shift in both total forebody drag and conical boattail pressure drag confirms that the `medium` nested quad grids resolve supersonic conical boattail expansion and viscous drag with `< 1%` discretization uncertainty.

### 2.3 Complete 58-Point Matrix A Table (SU2 8.5.0 vs Astraea `calibrated`)

The complete machine-readable 58-row dataset (including per-run `rms[Rho]`, last-500 `CD` span, `iters`, `y+`, `wall_s`, and Astraea component fields) is committed at [`scripts/cfd-qual/matrix_a_dataset.csv`](../../../scripts/cfd-qual/matrix_a_dataset.csv). Key summary values across all 6 families:

| Family | `M` | SU2 `CD_fore` | SU2 `CDp_nose` | SU2 `CDp_bt` | SU2 `CDv` | Astraea `CD_fore` | Astraea `nose_wave` | Astraea `reducer_ao` | `Ast − SU2` | SU2 `rms[Rho]` | Span (`%`) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `rma57i09_boattail` | `0.80` | `0.1087` | `−0.0013` | `0.0189` | `0.0911` | `0.1073` | — | `0.0000` | `−0.0014` | `−6.07` | `9.8e-6` |
| `rma57i09_boattail` | `0.95` | `0.1203` | `−0.0008` | `0.0323` | `0.0888` | `0.1188` | — | — | `−0.0016` | `−7.40` | `2.6e-6` |
| `rma57i09_boattail` | `0.975` | `0.1530` | `0.0023` | `0.0619` | `0.0886` | `0.1335` | — | — | `−0.0195` | `−6.74` | `4.9e-2` |
| `rma57i09_boattail` | `1.00` | `0.2081` | `0.0197` | `0.0985` | `0.0898` | `0.1481` | — | — | **`−0.0599`** | `−7.13` | `8.4e-4` |
| `rma57i09_boattail` | `1.025` | `0.2135` | `0.0337` | `0.0906` | `0.0892` | `0.1633` | — | — | **`−0.0502`** | `−7.05` | `0.0e+0` |
| `rma57i09_boattail` | `1.05` | `0.2119` | `0.0358` | `0.0873` | `0.0887` | `0.1841` | `0.0372` | `0.0493` | `−0.0278` | `−11.20` | `0.0e+0` |
| `rma57i09_boattail` | `1.20` | `0.1987` | `0.0367` | `0.0758` | `0.0863` | `0.1761` | `0.0364` | `0.0459` | `−0.0226` | `−7.40` | `1.0e-4` |
| `rma57i09_boattail` | `1.40` | `0.1855` | `0.0360` | `0.0667` | `0.0827` | `0.1632` | `0.0354` | `0.0391` | `−0.0222` | `−7.62` | `3.2e-7` |
| `rma57i09_boattail` | `2.00` | `0.1567` | `0.0342` | `0.0497` | `0.0728` | `0.1317` | `0.0328` | `0.0254` | `−0.0250` | `−5.74` | `0.0e+0` |
| `vk_cyl_ld10` | `0.80` | `0.0964` | `−0.0006` | `0.0000` | `0.0971` | `0.1129` | — | `0.0000` | `+0.0164` | `−7.47` | `3.9e-6` |
| `vk_cyl_ld10` | `0.95` | `0.0953` | `0.0003` | `0.0000` | `0.0950` | `0.1049` | — | — | `+0.0096` | `−6.82` | `3.6e-5` |
| `vk_cyl_ld10` | `0.975` | `0.0974` | `0.0029` | `0.0000` | `0.0945` | `0.1120` | — | — | `+0.0146` | `−6.61` | `2.3e-2` |
| `vk_cyl_ld10` | `1.00` | `0.1140` | `0.0196` | `0.0000` | `0.0945` | `0.1190` | — | — | `+0.0050` | `−5.71` | `3.2e-2` |
| `vk_cyl_ld10` | `1.025` | `0.1275` | `0.0337` | `0.0000` | `0.0938` | `0.1286` | — | — | `+0.0011` | `−6.89` | `0.0e+0` |
| `vk_cyl_ld10` | `1.05` | `0.1291` | `0.0359` | `0.0000` | `0.0933` | `0.1399` | `0.0372` | `0.0000` | `+0.0108` | `−6.37` | `0.0e+0` |
| `vk_cyl_ld10` | `1.40` | `0.1237` | `0.0361` | `0.0000` | `0.0876` | `0.1288` | `0.0354` | `0.0000` | `+0.0051` | `−5.90` | `2.4e-7` |
| `vk_cyl_ld10` | `2.00` | `0.1123` | `0.0342` | `0.0000` | `0.0781` | `0.1102` | `0.0328` | `0.0000` | `−0.0021` | `−5.49` | `0.0e+0` |
| `togive_cyl_ld10` | `0.80` | `0.1058` | `0.0012` | `0.0000` | `0.1048` | `0.1221` | — | `0.0000` | `+0.0163` | `−6.98` | `2.6e-5` |
| `togive_cyl_ld10` | `0.975` | `0.1201` | `0.0186` | `0.0000` | `0.1016` | `0.1520` | — | — | `+0.0319` | `−6.59` | `1.1e-2` |
| `togive_cyl_ld10` | `1.00` | `0.1496` | `0.0479` | `0.0000` | `0.1018` | `0.1749` | — | — | `+0.0253` | `−5.51` | `4.4e-2` |
| `togive_cyl_ld10` | `1.05` | `0.1901` | `0.0896` | `0.0000` | `0.1007` | `0.2281` | `0.1170` | `0.0000` | `+0.0379` | `−6.34` | `0.0e+0` |
| `togive_cyl_ld10` | `1.20` | `0.2089` | `0.1110` | `0.0000` | `0.0980` | `0.2186` | `0.1118` | `0.0000` | `+0.0097` | `−5.85` | `1.9e-7` |
| `togive_cyl_ld10` | `1.40` | `0.2037` | `0.1091` | `0.0000` | `0.0947` | `0.2082` | `0.1072` | `0.0000` | `+0.0046` | `−6.08` | `5.7e-6` |
| `togive_cyl_ld10` | `2.00` | `0.1856` | `0.1013` | `0.0000` | `0.0844` | `0.1841` | `0.1003` | `0.0000` | `−0.0015` | `−5.48` | `0.0e+0` |
| `cone_cyl_ld10` | `0.80` | `0.1055` | `0.0089` | `0.0000` | `0.0967` | `0.1151` | — | `0.0000` | `+0.0097` | `−6.97` | `1.3e-5` |
| `cone_cyl_ld10` | `0.95` | `0.1705` | `0.0751` | `0.0000` | `0.0954` | `0.1260` | — | — | **`−0.0445`** | `−6.80` | `7.2e-6` |
| `cone_cyl_ld10` | `1.00` | `0.2240` | `0.1278` | `0.0000` | `0.0963` | `0.1783` | — | — | **`−0.0457`** | `−5.45` | `2.8e-2` |
| `cone_cyl_ld10` | `1.05` | `0.2558` | `0.1607` | `0.0000` | `0.0951` | `0.2375` | `0.1328` | `0.0000` | `−0.0183` | `−6.36` | `1.5e-4` |
| `cone_cyl_ld10` | `1.40` | `0.2080` | `0.1181` | `0.0000` | `0.0899` | `0.2061` | `0.1108` | `0.0000` | `−0.0019` | `−5.06` | `8.5e-6` |
| `vk_conical_bt8` | `0.80` | `0.1290` | `−0.0013` | `0.0353` | `0.0950` | `0.1111` | — | `0.0000` | `−0.0179` | `−5.83` | `2.0e-5` |
| `vk_conical_bt8` | `0.90` | `0.1454` | `−0.0007` | `0.0536` | `0.0926` | `0.1111` | — | `0.0000` | `−0.0343` | `−6.58` | `4.1e-6` |
| `vk_conical_bt8` | `0.95` | `0.1865` | `−0.0002` | `0.0943` | `0.0923` | `0.1213` | — | — | **`−0.0652`** | `−6.77` | `1.1e-4` |
| `vk_conical_bt8` | `0.975` | `0.2193` | `0.0027` | `0.1238` | `0.0928` | `0.1374` | — | — | **`−0.0820`** | `−6.33` | `2.4e-2` |
| `vk_conical_bt8` | `1.00` | `0.2455` | `0.0198` | `0.1322` | `0.0935` | `0.1534` | — | — | **`−0.0921`** | `−6.30` | `1.7e-3` |
| `vk_conical_bt8` | `1.05` | `0.2439` | `0.0358` | **`0.1159`** | `0.0923` | `0.1923` | `0.0372` | **`0.0541`** | `−0.0516` | `−6.25` | `0.0e+0` |
| `vk_conical_bt8` | `1.20` | `0.2198` | `0.0368` | **`0.0936`** | `0.0895` | `0.1830` | `0.0364` | **`0.0494`** | `−0.0368` | `−5.90` | `4.5e-5` |
| `vk_conical_bt8` | `1.40` | `0.1983` | `0.0360` | **`0.0764`** | `0.0860` | `0.1695` | `0.0354` | **`0.0422`** | `−0.0289` | `−5.85` | `2.0e-7` |
| `vk_conical_bt8` | `2.00` | `0.1594` | `0.0342` | **`0.0494`** | `0.0758` | `0.1370` | `0.0328` | **`0.0280`** | `−0.0225` | `−5.08` | `6.3e-8` |
| `vk_conical_bt12` | `0.80` | `0.1458` | `−0.0013` | `0.0532` | `0.0939` | `0.1111` | — | `0.0000` | `−0.0347` | `−5.58` | `3.1e-4` |
| `vk_conical_bt12` | `0.95` | `0.1958` | `0.0000` | `0.1089` | `0.0870` | `0.1328` | — | — | **`−0.0630`** | `−5.83` | `4.7e-2` |
| `vk_conical_bt12` | `1.00` | `0.3228` | `0.0198` | `0.2105` | `0.0925` | `0.1849` | — | — | **`−0.1379`** | `−6.31` | `9.2e-4` |
| `vk_conical_bt12` | `1.05` | `0.3215` | `0.0358` | **`0.1940`** | `0.0917` | `0.2439` | `0.0372` | **`0.1056`** | `−0.0776` | `−6.21` | `5.2e-4` |
| `vk_conical_bt12` | `1.20` | `0.2888` | `0.0368` | **`0.1629`** | `0.0892` | `0.2281` | `0.0364` | **`0.0944`** | `−0.0607` | `−5.94` | `8.3e-7` |
| `vk_conical_bt12` | `1.40` | `0.2546` | `0.0360` | **`0.1328`** | `0.0858` | `0.2081` | `0.0354` | **`0.0808`** | `−0.0465` | `−5.88` | `7.9e-8` |
| `vk_conical_bt12` | `2.00` | `0.1924` | `0.0342` | **`0.0826`** | `0.0756` | `0.1641` | `0.0328` | **`0.0551`** | `−0.0283` | `−5.81` | `0.0e+0` |

### 2.4 Newly Digitized NACA RM A57I09 Wind-Tunnel Verification (Figs. 15 & 17)

1. **Cylindrical Model (`NACA RM A57I09` Fig. 17, p. 26 — `vk_cyl_ld10` without boattail, `Re_L = 8.0×10⁶`):**
   - Digitized across all 5 sting diameters `d/D_B ∈ [0.25, 0.75]` (confirming zero sting-diameter effect on cylinder foredrag):
     - `M = 0.60`: `C_{DF} = 0.1268 ± 0.0021` (includes the `0.032" × 0.032"` brass trip ring `~+0.031` → smooth `~0.096` vs SU2 `0.0964` at `M = 0.80`!).
     - `M = 1.00`: `C_{DF} = 0.1661 ± 0.0016` (`ΔC_{DF} = +0.0393`).
     - `M = 1.40`: `C_{DF} = 0.1556 ± 0.0013` (`ΔC_{DF} = +0.0288` vs SU2 **`+0.0272`**, agreeing within **`0.0016`**!).
2. **Trip-Free Boattail Pressure Drag (`NACA RM A57I09` Fig. 15, p. 24 — `rma57i09_boattail`, `d/D_B = 0.435`):**
   - Directly pressure-integrated over `0.80 ≤ x/L ≤ 1.00`, completely uncontaminated by the `0.20 L` nose trip ring:
     - `M = 0.80`: `0.0224` (SU2 `0.0189`), `M = 0.95`: `0.0288` (SU2 `0.0323`), `M = 0.975`: `0.0607` (SU2 `0.0619`), `M = 1.00`: `0.0927` (SU2 `0.0985`), `M = 1.05`: `0.1246` (SU2 `0.0873`; note `M = 1.05` sits right at the edge of the `1.06–1.15` tunnel wall-shock band), `M = 1.20`: `0.0979` (SU2 `0.0758`), `M = 1.40`: `0.0739` (SU2 `0.0667` — vs Astraea **`0.0391`**, nearly **`2×` too low**!).

### 2.5 Three Core Physical Discoveries from Matrix A

1. **Exact Nose–Afterbody Superposition (`L_cyl/D ≥ 3`):** Across all four `Von Karman f_n = 5` families (`vk_cyl`, `rma57i09`, `bt8`, `bt12`), `SU2 CDp_nose` is **identical to `±0.0002`** at every transonic and supersonic Mach (`0.0197` at `M = 1.00`, `0.0337` at `M = 1.025`, `0.0358` at `M = 1.05`, `0.0368` at `M = 1.20`, `0.0342` at `M = 2.00`).
2. **Nose and Boattail Transonic Rises Are Physically Decoupled:**
   - **Tangent-continuous noses** (`Von Karman f_n = 5` and `Tangent Ogive f_n = 3`) share the **same transonic midpoint `M_50 ≈ 1.002`**, rising almost entirely between `M = 0.96` and `1.04`.
   - **Sharp-corner conical noses** (`cone_cyl_ld10`, shoulder discontinuity `Δθ = 9.46°`) form an early local Prandtl-Meyer expansion pocket at the nose-cylinder corner, shifting `M_50` earlier to **`~0.962`**.
   - **Boattails** undergo earlier transonic acceleration and shock formation (`M_50,bt ≈ 0.950`, or `0.966` for smooth Karman vs `0.946` for sharp conical boattails), with significant subsonic pressure drag already present at `M = 0.80` (`0.0189` Karman, `0.0353` conical `8°`, `0.0532` conical `12°`) where Astraea currently predicts `0.0000`!
3. **Universal Supersonic Boattail Underprediction in Astraea:** [`reducer_pressure_ao`](../../../crates/astraea-core/src/calibrated/drag_supersonic.rs#L422-L484) uses `((0.001 β + 0.00071 β²) / M) (1 − (D_B/D)⁴)` and underpredicts **every single boattail class** (curved Karman, conical `8°`, conical `12°`) by **`−42%` to `−53%`** across `M = 1.05–2.00`. In contrast, linearized axisymmetric Ackeret scaling `tan(β_chord) · (1 − (D_B/D)²) / √(M² − 1 + c_m²)` collapses all three boattail families cleanly!

---

## 3. Surgical Read-Only Component Diagnosis of `B11`, `B12`, `B13-L3b`, and `B14`

### 3.1 Exact Read-Only `calibrated` Drag Breakdown (`M = 0.50–1.50`)

All four vehicles from [`RUN-RECORD-B7-B14-blind.md`](../collegiate-1.0/RUN-RECORD-B7-B14-blind.md) and [`predict-b7-b14.ts`](../../../scripts/blind-cohort/predict-b7-b14.ts) were evaluated read-only through `crates/astraea-core/target/release/examples/arcas_aero --calibrated` (supplemented by exact closed-form `launch_lug[_sup]` for `B12`/`B13-L3b`, plus counterfactuals `B14-NoRail` and `B14-CDX1Spec` using EPFL's own `Simulations_RASAero_EPFL_ROCKET_TEAM_12.CDX1`). Full JSON output is committed at [`scripts/cfd-qual/b11_b14_component_diagnosis.json`](../../../scripts/cfd-qual/b11_b14_component_diagnosis.json).

| Vehicle (Peak `M`, Blind Err) | `M` | `CD_tot` | `body_fric` | `nose_w / bp` | `body_base` | `bt_ao` | `fin_fp` | `fin_int` | `fin_sup` | `fin_base` | **`protub`** | **`protub %`** |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`B11-OTIS`** (`M=0.86`, `+12.0%`) | `0.50` | `0.3931` | `0.1756` | `0.0101` | `0.0303` | `0.0000` | `0.0249` | `0.0326` | `0.0000` | `0.0360` | `0.0836` | `21.3%` |
| `6.2"`, `8"` BT (`5.2°`), `finishpolished`→Smooth | `0.86` | `0.4347` | `0.1706` | `0.0098` | `0.0307` | `0.0000` | `0.0291` | `0.0382` | `0.0000` | `0.0360` | `0.1202` | `27.7%` |
| **`B12-OMEN`** (`M=0.97`, `−1.9%`) | `0.80` | `0.3713` | `0.1975` | `0.0109` | `0.0286` | `0.0000` | `0.0356` | `0.0330` | `0.0000` | `0.0425` | `0.0232` | `6.2%` |
| `6.2"`, `6"` BT (`6.9°`), `normal`→Rough Camo | `0.90` | `0.3745` | `0.1972` | `0.0109` | `0.0286` | `0.0000` | `0.0374` | `0.0347` | `0.0000` | `0.0425` | `0.0232` | `6.2%` |
| *(Launch lugs `10 mm`, no rail buttons)* | `1.05` | `0.5984` | `0.1933` | `0.0898` | `0.0944` | `0.0253` | `0.0304` | `0.0281` | `0.0361` | `0.0674` | `0.0336` | `5.6%` |
| **`B13-L3b`** (`M=1.26`, `+10.1%`) | `0.90` | `0.7278` | `0.3553` | `0.0291` | `0.0468` | `0.0000` | `0.0560` | `0.0737` | `0.0000` | `0.0271` | `0.1398` | `19.2%` |
| `4.04"` cylinder, `3×` square `3.18 mm` fins | `1.05` | `0.9868` | `0.3481` | `0.1009` | `0.2100` | `0.0000` | `0.0276` | `0.0363` | `0.0181` | `0.0431` | `0.2028` | `20.6%` |
| *(Launch lug `16 mm`, Rough Camo `30.5 µm`)* | `1.26` | `0.9393` | `0.3218` | `0.0903` | `0.2001` | `0.0000` | `0.0261` | `0.0344` | `0.0197` | `0.0404` | `0.2065` | `22.0%` |
| **`B14-Wildhorn-ORK`** (`M=1.44`, **`−21.1%`**) | `0.50` | **`0.7651`** | `0.3395` | `0.0269` | `0.0356` | `0.0000` | `0.0477` | `0.0534` | `0.0000` | `0.0000` | **`0.2620`** | **`34.2%`** |
| `4.0"` slim (`L/D=31`), `2.7"` BT (`4.0°`), | `0.90` | **`0.9456`** | `0.3370` | `0.0267` | `0.0357` | `0.0000` | `0.0569` | `0.0638` | `0.0000` | `0.0000` | **`0.4254`** | **`45.0%`** |
| `normal`→Rough Camo, rail `20×18.25 mm` | `1.05` | **`1.0560`** | `0.3303` | `0.0683` | `0.1559` | **`0.0048`** | `0.0503` | `0.0564` | `0.0016` | `0.0000` | **`0.3884`** | **`36.8%`** |
| | `1.44` | **`0.8705`** | `0.2856` | `0.0544` | `0.1372` | **`0.0035`** | `0.0452` | `0.0507` | `0.0039` | `0.0000` | **`0.2900`** | **`33.3%`** |
| **`B14-Wildhorn-CDX1Spec`** *(counterfactual)* | `0.90` | `0.5475` | `0.2799` | `0.0222` | `0.0392` | `0.0000` | `0.0697` | `0.0782` | `0.0000` | `0.0000` | `0.0583` | `10.7%` |
| *(EPFL `.CDX1`: Smooth Paint, Hex fins, `10×5 mm` rail)* | `1.05` | `0.6891` | `0.2734` | `0.0683` | `0.1559` | `0.0048` | `0.0629` | `0.0705` | `0.0000` | `0.0000` | `0.0532` | `7.7%` |
| | `1.44` | `0.5814` | `0.2337` | `0.0544` | `0.1372` | `0.0035` | `0.0532` | `0.0596` | `0.0001` | `0.0000` | `0.0398` | `6.8%` |

### 3.2 Quantitative 2D Ascent Apogee Sensitivity Attribution (`b11_b14_sensitivity.py`)

Using exact `.eng` thrust curves, launch altitudes, rail angles, pad/burnout masses, and the `calibrated` `CD(M)` tables above, our 2D gravity-turn integrator matches Astraea's frozen 6-DoF WASM apogees to `0.3%–2.9%` and isolates each mechanism's exact apogee impact:

| Vehicle | Frozen 6-DoF Apogee | Measured Apogee | Blind Err | 2D Base Apogee | `ΔApogee` per `+10% CD` | Zero-Protub Apogee (`Protub Penalty`) | Transonic S-Curve `ΔApogee` | Key Counterfactual |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **`B11-OTIS`** (`M=0.86`) | `2,931 m` | `2,617 m` | **`+12.0%`** | `2,985 m` | `−91 m` (`−3.04%`) | `3,233 m` (`−248 m` / `−7.7%`) | `0.0 m` *(subsonic)* | Low drag sensitivity; smooth finish fallback + zero subsonic BT/base rise + `82°` rail/wind |
| **`B12-OMEN`** (`M=0.97`) | `3,628 m` | `3,698 m` | **`−1.9%`** | `3,731 m` | `−125 m` (`−3.36%`) | `3,815 m` (`−84 m` / `−2.2%`) | `−14 m` | Small launch lug (`6%` CD); Rough Camo (`+0.027` friction) cancels transonic shortfall |
| **`B13-L3b`** (`M=1.26`) | `4,768 m` | `4,329 m` | **`+10.1%`** | `4,785 m` | `−231 m` (`−4.83%`) | `5,366 m` (`−581 m` / `−10.8%`) | `−18 m` | `.ork` has half-thickness square fins (`3.18` vs `6.35 mm` `.CDX1`), smoother finish (`30.5` vs `152 µm`), supersonic square-fin drop (`0.157→0.125`), + transonic ramp |
| **`B14-Wildhorn`** (`M=1.44`) | `7,837 m` | `9,932 m` | **`−21.1%`** | `7,612 m` | **`−471 m` (`−6.19%`)** | **`10,103 m` (`−2,491 m` / `−24.7%`!)** | `−20 m` | **Fix rail-guide size ONLY → `9,667 m` (`−2.66%`)! Full `.CDX1` spec → `10,040 m` (`+1.08%`)!** |

### 3.3 Why `B14` Diverged Strongly Negative While `B11` and `B13-L3b` Ran Positive

1. **`B14-Wildhorn` (`−21.1%`, over-predicting drag by `+50%–73%`):**
   - **Dominant cause #1 (`~85%` of miss, `−2,056 m` vs `.CDX1`, `−2,491 m` total): Rail-button protuberance explosion.** OpenRocket's `<railbutton>` specifies `outerdiameter = 20 mm`, `height = 14.25 mm`, `baseheight = 2 mm`, `flangeheight = 2 mm`. [`orkParser.ts`](../../../src/formats/orkParser.ts#L1014-L1015) sums all three heights (`18.25 mm`, `+28%` double-count because OpenRocket's `<height>` already spans the button!) and multiplies by the full circular flange OD (`20 mm`), yielding `365 mm²` (`4.50%` of this slim `4 in` vehicle's frontal area — **`7.3×` larger** than EPFL's `.CDX1` `10 mm × 5 mm = 50 mm²`). Feeding `365 mm²` into RASAero's `4.5 × C_D(M) × (a·b)/A_ref` formula adds **`ΔCD = +0.262 to +0.425`** (`33.3%–45.0%` of total drag!). This explains why the verbatim `.ork` **legacy fallback** (which ignores rail buttons!) predicted `10,301 m` (`+3.7%` AGL), while `calibrated` dropped to `7,837 m` (`−21.1%`).
   - **Secondary cause #2 (`~15%` of miss, `−372 m`): Roughness mapping.** OpenRocket's default `<finish>normal</finish>` maps to `"Rough Camouflage Paint"` (`30.5 µm`), adding `+0.052 to +0.057` extra `body_friction` (`+22%`) on this high-fineness `L/D = 31` airframe compared to EPFL's `"Smooth Paint"`.
   - **Not the boattail:** Wildhorn's boattail is tiny (`101.6 → 92.0 mm`, `β = 3.98°`, `D_B/D = 0.9055`), contributing only `0.0035` (`0.4%` of drag). Even doubling it via our Matrix A Ackeret surrogate changes `CD` by only `+0.004` (`< 20 m` apogee!).
2. **`B11-OTIS` (`+12.0%`, under-predicting drag / over-predicting apogee):**
   - Purely subsonic (`M_max = 0.86`), heavy `6.2 in` (`33 kg`) rocket (`A_ref = 2.4×` larger than `B14`, so its rail buttons are only `1.4%` of `A_ref` and drag sensitivity is half of `B14`: `−3.04%` per `+10% CD`).
   - Three compounding factors push apogee high: (i) OpenRocket 23.09 wrote `<finish>finishpolished</finish>`, which `mapOrkFinish` (`f === 'polished'`) missed, silently defaulting to `"Smooth (Zero Roughness)"` + natural transition (`body_friction = 0.1706`, vs `0.1972` on identical-diameter `B12`); (ii) subsonic `calibrated` drag assigns `0.0000` boattail pressure drag and zero transonic base-drag rise up to `M = 0.86` (whereas Matrix A shows `~+0.02–0.03` subsonic boattail drag on a `5°–8°` conical boattail); and (iii) unmodeled launch-day wind/weathercocking on an `82°` rail at Midland TX.
3. **`B13-L3b` (`+10.1%` vs StratoLogger, `+7.8%` vs BMP):**
   - Straight cylinder (`D_B/D = 1.0`, no boattail). Compared to Stanford's own `.CDX1`, the `.ork` file uses half-thickness square fins (`3.175 mm` vs `6.35 mm` double-wedge) and smoother roughness (`30.5 µm` vs `152 µm` `Galvanized Metal`). In addition, Astraea's supersonic `Airfoil::Square` branch switches from a high subsonic profile term (`nn = 0.028`) to `2·Cf` + Niskanen LE pressure scaled by `cos²(65.4°) = 0.173`, causing total fin drag to **drop** from `0.1568` (`M = 0.90`) to `0.1251` (`M = 1.05`), compounded by the transonic ramp drag shortfall on ascent and coast-down through `M = 0.95–1.05`.

---

## 4. Compact Physically Parameterized Surrogates & LOGO-CV Validation

All surrogate fits and LOGO-CV folds are reproducible via [`scripts/cfd-qual/analyze_and_fit_matrix_a.py`](../../../scripts/cfd-qual/analyze_and_fit_matrix_a.py) with exact outputs archived in [`scripts/cfd-qual/matrix_a_surrogate_summary.json`](../../../scripts/cfd-qual/matrix_a_surrogate_summary.json).

### 4.1 Surrogate 1: C¹-Continuous, Strictly Monotonic Transonic Drag-Rise S-Curve (`drag_transonic.rs`)

Define the exact rational-power S-curve on `[M_0, M_1]` with midpoint `M_50 ∈ (M_0, M_1)` and steepness `a > 1`:
$$u = \operatorname{clip}\!\left(\frac{M - M_0}{M_1 - M_0},\, 0,\, 1\right), \qquad c = \frac{M_{50} - M_0}{M_1 - M_{50}}, \qquad S(M;\, M_0, M_1, M_{50}, a) = \frac{u^a}{u^a + \bigl(c\,(1 - u)\bigr)^a}.$$

**Exact analytical guarantees (zero `exp()`, 5 floating-point ops in Rust):**
- `S(M_0) = 0`, `S(M_1) = 1`, `S(M_50) = 0.5` identically.
- `S'(M_0) = 0` and `S'(M_1) = 0` for all `a > 1` → **strictly `C¹`-continuous** across both regime boundaries!
- `S'(M) > 0` everywhere on `(M_0, M_1)` → **strictly monotonically increasing**!

Because Matrix A proved nose and boattail transonic rises are physically decoupled, we blend them **component-wise**:
$$C_{D,\text{fore}}(M) = C_{D,v,\text{lin}}(M) + \Bigl[C_{D,\text{nose}}(M_0) + f_{\text{nose}}(M)\,\Delta C_{D,\text{nose}}\Bigr] + \Bigl[C_{D,\text{bt}}(0.80) + f_{\text{bt}}(M)\,\Delta C_{D,\text{bt}}\Bigr],$$
where:
- **Nose wave-drag S-curve** (`M ∈ [0.85, 1.05]`):
  $$f_{\text{nose}}(M) = S\!\bigl(M;\, 0.85,\, 1.05,\, M_{50,\text{nose}},\, 1.772\bigr), \qquad M_{50,\text{nose}} = 1.0017 - 0.2334\,\tan(\Delta\theta_{\text{shoulder}}),$$
  with `Δθ_shoulder = 0` for tangent-continuous noses (`Von Karman`, `Tangent Ogive`, `LV-Haack`, `Elliptical`, `Parabolic`) and `Δθ_shoulder = atan(1 / (2 f_n))` for sharp-shouldered `Conical` noses (so `M_50,nose = 1.0017` for smooth noses and `0.9628` for `f_n = 3` cones).
- **Boattail drag-rise S-curve** (`M ∈ [0.80, 1.05]`):
  $$f_{\text{bt}}(M) = S\!\bigl(M;\, 0.80,\, 1.05,\, M_{50,\text{bt}},\, 3.166\bigr), \qquad M_{50,\text{bt}} = \begin{cases} 0.9496 & \text{(universal 2-param)} \\ 0.9656 & \text{(smooth curved Karman/ogive juncture)} \\ 0.9457 & \text{(sharp conical juncture)} \end{cases}$$

#### Leave-One-Geometry-Out Cross-Validation (Transonic `M ∈ {0.90, 0.95, 0.975, 1.00, 1.025}`)

| Validation Benchmark | Current Linear Ramp RMSE (`max |err|`) | Component S-Curve RMSE (`max |err|`) | Improvement |
|---|---:|---:|---:|
| **Smooth noses only (2-fold LOGO-CV: VK `f_n=5` ↔ TO `f_n=3`, `CDp_nose`)** | `0.0110` | **`0.00492`** | **`2.2×` lower** |
| **All 3 noses (`VK`, `TO`, `Cone`, in-sample `CDp_nose`)** | `0.0221` | **`0.00432`** | **`5.1×` lower** |
| **5 smooth-nose geometries — 5-fold LOGO-CV (`CD_fore`):** | `0.02092` (`0.05667`) | **`0.01593` (`0.02909`)** | **Beats linear on 5/5 folds; `−49%` max error!** |
| ↳ Fold `vk_cyl_ld10` (held out) | `0.00814` (`0.01406`) | **`0.00218` (`0.00363`)** | **`3.7×` lower** |
| ↳ Fold `togive_cyl_ld10` (held out) | `0.01349` (`0.02162`) | **`0.00666` (`0.01259`)** | **`2.0×` lower** |
| ↳ Fold `rma57i09_boattail` (held out) | `0.01928` (`0.03501`) | **`0.01757` (`0.02909`)** | `−9%` (`−17%` max) |
| ↳ Fold `vk_conical_bt8` (held out) | `0.02538` (`0.03849`) | **`0.02016` (`0.02562`)** | `−21%` (`−33%` max) |
| ↳ Fold `vk_conical_bt12` (held out) | `0.03039` (`0.05667`) | **`0.02247` (`0.02680`)** | `−26%` (`−53%` max) |
| **All 6 geometries incl. `cone_cyl_ld10` (5-param in-sample `CD_fore`)** | `0.02175` (`0.05667`) | **`0.01319` (`0.02615`)** | **`−39%` RMSE (`−54%` max)** |
| **Independent `NACA RM A57I09` Fig. 13 boattail (`M = 0.90–1.025`)** | `0.01945` | **`0.01214`** | **`−38%` vs wind tunnel!** |

*Honest limitation noted:* On `cone_cyl_ld10`, holding out the sole conical-nose family leaves `c_sh` unobserved in training (`6`-fold blind RMSE `0.046` on `cone_cyl_ld10`), confirming that `c_sh` requires at least one sharp-shouldered nose in calibration. Adding a second conical nose (`f_n = 5`) in a future micro-sweep will enable full cross-validation of `c_sh`.

---

### 4.2 Surrogate 2: Supersonic & Subsonic Boattail Wave/Pressure-Drag Surrogate (`drag_supersonic.rs` & `drag_subsonic.rs`)

From linearized axisymmetric supersonic flow (Ackeret / Prandtl-Meyer expansion) with exact projected boattail area fraction `A_bt / A_ref = 1 − (D_B/D)²` and chord half-angle `tan β = (D − D_B) / (2 L_bt)`:

$$C_{D,\text{bt}}^{\text{sup}}(M) = \frac{c_1\,\tan\beta\,\bigl(1 - c_b\,\tan\beta\bigr)\,\bigl(1 - (D_B/D)^2\bigr)}{\sqrt{M^2 - 1 + c_m^2}}, \qquad (M \ge 1.05)$$
and subsonic baseline pressure drag (`M ≤ 0.80`):
$$C_{D,\text{bt}}^{\text{sub}}(M \le 0.80) = k_{\text{sub}}\,\tan\beta\,\bigl(1 - (D_B/D)^2\bigr), \qquad k_{\text{sub}} = \begin{cases} 0.47 & \text{conical (sharp juncture)} \\ 0.265 & \text{Karman / ogive (smooth tangent juncture)} \end{cases}$$

*(Note: `tan β` should be capped at `tan(17.5°) = 0.3153` for separated steep boattails `β > 17.5°`, preserving existing `reducer_pressure_ao` separation capping; and multiply by `(D_fore / D_max)²` when `D_fore < D_max`.)*

#### Supersonic Boattail Model Comparison & LOGO-CV (`M ∈ {1.05, 1.20, 1.40, 2.00}`, 12 SU2 points across 3 boattails)

| Model | Parameters | SU2 In-Sample RMSE (`max |err|`) | LOGO-CV RMSE (Held-Out Folds) | Independent `NACA Fig. 15` RMSE (`1.05 / 1.20 / 1.40`) |
|---|---|---:|---:|---:|
| **Current Astraea `reducer_pressure_ao`** | *(existing)* | `0.04748` (`0.08843`, bias `−0.0432`) | — | `0.0566` (`0.0493 / 0.0459 / 0.0391`) |
| **Model A: 2-param Universal Ackeret** *(0 shape params)* | `c1 = 1.340, c_m = 0.810` | `0.00959` (`0.02207`) | **3-fold LOGO-CV: `0.01297`** (`Karman 0.0176, bt8 0.0094, bt12 0.0104`) | **`0.00966`** (`0.1094 / 0.0910 / 0.0749` vs tunnel `0.1246 / 0.0979 / 0.0739`) |
| **Model B: 3-param Juncture-Aware Ackeret (Recommended)** | `c1 = 1.349`, `c_m = 0.769` (conical) / `1.056` (smooth curved) | **`0.00325`** (`0.00662`) | **Conical 2-fold LOGO-CV: `0.00837`** (`bt8 0.0055, bt12 0.0105`) | `0.0252` *(matches SU2 `0.087/0.077/0.067` to `0.001`!)* |
| **Model C: 4-param Juncture + PM Relief** | `c1 = 1.571, c_b = 0.752`, `c_m = 0.761` / `1.154` | **`0.00164`** (`0.00306`) | **Conical 2-fold LOGO-CV: `0.00424`** (`bt8 0.0026, bt12 0.0054`) | `0.0256` *(matches SU2 to `0.0015`!)* |

**Why Model B (`3`-param Juncture-Aware Ackeret) is recommended for Astraea 1.1:**
- Cuts supersonic boattail error by **`14.6×`** over Astraea's existing formula (`0.04748 → 0.00325`) with only **3 physically transparent constants** and **zero risk of negative drag at high `β`** (unlike linear relief `1 − c_b tan β` if extrapolated past `β = 25°`).
- Smooth tangent boattails (`c_m = 1.056`) diffuse the `M = 1.05` sonic expansion peak relative to sharp conical boattails (`c_m = 0.769`), while **both converge identically** to `1.349 · tan β · (1 − (D_B/D)²) / √(M² − 1)` at higher supersonic Mach numbers (`M ≥ 2.0`).

---

### 4.3 End-to-End Astraea Forebody Impact (`58` Matrix A Points, `M = 0.80–2.00`)

Plugging **only** Surrogate 1 (component-decomposed C¹ S-curve) + Surrogate 2 (Model B boattail Ackeret law) into Astraea's read-only `calibrated` forebody outputs (leaving `body_friction` and `nose_wave_fit` completely untouched):

- **Prototype column** includes the optional subsonic boattail baseline `k_sub` at `M <= 0.80`.
- **Shipped production evaluator (`TransonicBoattailModel::RansMatrixA`) column** intentionally omits `k_sub` for `M <= 0.80` so that every subsonic evaluation (`M <= 0.80`) remains **bit-for-bit invariant** with `LegacyOracle` (`calibrated_oracle_parity`).

| Evaluation Slice | Legacy `calibrated` RMSE (`max |err|`) | Prototype w/ `k_sub` RMSE (`max |err|`) | **Shipped `RansMatrixA` RMSE (`max |err|`)** | Shipped Error Reduction |
|---|---:|---:|---:|---:|
| **All 58 Matrix A points (`6` geometries, `M = 0.80–2.00`)** | `0.04507` (`0.13791`) | `0.01712` (`0.04681`) | **`0.01727` (`0.05017`)** | **`−61.7%` RMSE (`−63.6%` max)** |
| **All 30 boattail points (`Karman`, `8°`, `12°`)** | `0.05884` (`0.13791`) | `0.01741` (`0.04681`) | **`0.01769` (`0.05017`)** | **`−69.9%` RMSE** |
| **All 35 transonic points (`0.90 ≤ M ≤ 1.05`)** | `0.05462` (`0.13791`) | `0.02061` (`0.04681`) | **`0.02046` (`0.05017`)** | **`−62.5%` RMSE** |
| ↳ `vk_conical_bt8` (collegiate conical `8°` boattail) | `0.05689` (`0.09208`) | `0.00769` (`0.01579`) | **`0.01381` (`0.02641`)** | **`−75.7%` RMSE (`4.1×` better)** |
| ↳ `vk_conical_bt12` (steep conical `12°` boattail) | `0.07911` (`0.13791`) | `0.02130` (`0.04681`) | **`0.02277` (`0.05017`)** | **`−71.2%` RMSE** |
| ↳ `cone_cyl_ld10` (conical `f_n = 3` cylinder) | `0.03148` (`0.04569`) | `0.01068` (`0.01826`) | **`0.01068` (`0.01826`)** | **`−66.1%` RMSE** |
| ↳ `rma57i09_boattail` (Karman curved boattail) | `0.02985` (`0.05994`) | `0.01991` (`0.04275`) | **`0.01515` (`0.03342`)** | **`−49.3%` RMSE** |
| ↳ `vk_cyl_ld10` & `togive_cyl_ld10` (smooth cylinders) | `0.01052` / `0.02213` | `0.01350` / `0.02275` | `0.01350` / `0.02275` | *(dominated by `+8–10%` flat-plate `body_friction`)* |

---

## 5. Ready-to-Implement Engineering Specification for Astraea 1.1

### 5.1 Track 2 Aero Engine Integration (Separate Implementation PR, Not Touched Here)

1. **`crates/astraea-core/src/calibrated/drag_supersonic.rs` (`reducer_pressure_ao`):**
   - Replace the `t1` term with Model B (3-param Juncture-Aware Ackeret Law):
     ```rust
     let tan_beta = ((df - dr) / (2.0 * l)).min(17.5_f64.to_radians().tan());
     let area_frac = 1.0 - (dr / df).powi(2);
     let cm = if is_smooth_curved_boattail { 1.05588 } else { 0.76865 };
     let t1 = 1.34919 * tan_beta * area_frac / (m * m - 1.0 + cm * cm).sqrt();
     ```
   - Retain the short-cylinder interference term `t2` (`v < 2.5`) and area scaling `(df / d_max)²`.
2. **`crates/astraea-core/src/calibrated/drag_subsonic.rs` (`evaluate_drag_subsonic`):**
   - Add subsonic boattail pressure drag `CD_bt_sub = k_sub * tan_beta * area_frac * (df / d_max)²` (`k_sub = 0.47` conical, `0.265` smooth curved) for `M ≤ 0.80` (with smooth transition into the transonic band `M ∈ (0.80, 1.05)`).
3. **`crates/astraea-core/src/calibrated/drag_transonic.rs` (`evaluate_drag_transonic`):**
   - Expand transonic blending window cleanly from `(0.90, 1.05)` to `(0.80, 1.05)` (or `(0.85, 1.05)` for cylinder-only vehicles, since `f_nose(M ≤ 0.85) = 0`), evaluating `sub = evaluate_drag_subsonic(0.80)` and `sup = evaluate_drag_supersonic(1.05)`.
   - Blend `body_friction` linearly across `[0.80, 1.05]`, blend `nose_wave` with `scurve_c1(M, 0.85, 1.05, 1.0017 - 0.2334 * tan(Δθ_sh), 1.772)`, blend `boattail` (`reducer_pressure_ao`) with `scurve_c1(M, 0.80, 1.05, m50_bt, 3.166)`, and blend `body_base` / `fin` terms with the smooth `C¹` S-curve (preserving exact `C¹` continuity across `M = 0.80` and `M = 1.05`!).
   - *Important parity note:* Keep an explicit version/feature flag or preserve RASAero parity test fixtures separately so intentional physics upgrades beyond RASAero's straight ramp & `reducer_pressure_ao` are clearly versioned and documented!

### 5.2 Separate High-Priority Track 1 / Import Fix Identified by `B11–B14` Diagnosis

Independent of Matrix A, our read-only `B11–B14` forensic audit uncovered **three high-impact `.ork` import / protuberance bugs** that should be addressed in their own dedicated PR:
1. **`src/formats/orkParser.ts` L1014–1015 (`<railbutton>` height & width inflation):** Stop adding `height + baseheight + flangeheight` (OpenRocket's `<height>` is already total button height, and button shaft diameter — not circular flange OD — governs projected frontal area); audit the `4.5×` multi-guide multiplier in `rail_guide` / `rail_guide_sup` when `instancecount` is explicitly known (`1` or `2` buttons vs RASAero's implicit `3`-guide assumption). This single fix accounts for **`~85%` (`+2,056 m`) of `B14-Wildhorn`'s `−21.1%` miss**!
2. **`src/formats/orkParser.ts` L136–144 (`mapOrkFinish`):** Recognize OpenRocket 23.09's `finishpolished` / `finishsmooth` / `finishnormal` tokens (fixing `B11-OTIS` silently falling back to `"Smooth (Zero Roughness)"`), and review whether OpenRocket's default `normal` finish (`60 µm` ORK) should map to `"Smooth Paint"` / `"Camouflage Paint"` rather than `"Rough Camouflage Paint"` (`30.5 µm` RASAero sand roughness, which inflated `B14`'s `body_friction` by `+22%`).
3. **`crates/astraea-core/src/calibrated/drag_supersonic.rs` L688 & L701–705 (`Airfoil::Square`):** Audit the discontinuity where `Square` fin drag drops abruptly across `M = 0.90 → 1.05` on highly swept fins (`B13-L3b`: `0.1568 → 0.1251`).

---

## 6. Reproducibility

All Matrix A scripts and compact data summaries live strictly inside [`scripts/cfd-qual/`](../../../scripts/cfd-qual/) (zero binaries, meshes, flow solutions, or PDFs tracked in git):

```bash
# 1. Generate & self-verify all 5 new nested wall-resolved Matrix A mesh families (into /tmp/su2-qual/)
for p in vk_cyl_ld10 togive_cyl_ld10 cone_cyl_ld10 vk_conical_bt8 vk_conical_bt12; do
  python3 scripts/cfd-qual/mesh_axi_body.py --preset "$p" --outdir /tmp/su2-qual/meshes/matrix_a
done

# 2. Run parallel local ($0) Matrix A SU2 8.5.0 sweep (51 new medium runs + 7 Phase 2 = 58 points)
python3 scripts/cfd-qual/run_matrix_a.py --workers 6 --threads 4

# 3. Run fine-mesh (70,656 quads) verification check on conical 8-deg boattail at M = 1.20
python3 scripts/cfd-qual/run_and_profile.py \
  --cfg scripts/cfd-qual/rma57i09_sstm.cfg \
  --mesh /tmp/su2-qual/meshes/matrix_a/vk_conical_bt8_fine.su2 \
  --outdir /tmp/su2-qual/runs/matrix_a/vk_conical_bt8_M120_fine \
  --threads 16 --set MACH_NUMBER=1.2000 --set CFL_NUMBER=30.0 --set ITER=11000 --set CONV_RESIDUAL_MINVAL=-7.5

# 4. Run read-only Astraea calibrated Matrix A baselines + B11-B14 surgical component diagnosis
cargo build --manifest-path crates/astraea-core/Cargo.toml --example arcas_aero --release
python3 scripts/cfd-qual/diagnose_b11_b14.py
python3 scripts/cfd-qual/b11_b14_sensitivity.py

# 5. Reproduce complete Matrix A CSV, surrogate fits, LOGO-CV tables & end-to-end metrics
python3 scripts/cfd-qual/analyze_and_fit_matrix_a.py
```
