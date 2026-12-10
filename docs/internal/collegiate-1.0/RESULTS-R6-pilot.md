# Results R6: 3-mesh transonic Euler convergence pilot (2026-12-05)

**Status: mesh-convergence gate FAILED (0 of 4 cases < 5 %). Surrogate training halted per `R6-TRANSONIC-PLAN.md` Step 1.**

No transonic model was trained or added to `astraea-core`. The collegiate 1.0 engine and LOAO calibrated prediction interval remain unchanged, and the transonic-boattail scope boundary is locked in the app UI and docs.

## Protocol and setup

Per [R6-TRANSONIC-PLAN.md](R6-TRANSONIC-PLAN.md) Step 1, we ran a three-mesh refinement study (`h = 4.00, 2.67, 1.78 mm`, refinement ratio `r = 1.5`) in SU2 Euler (`Roe`, `MUSCL`, Venkatakrishnan limiter `0.05`, `CFL_ADAPT`, `ITER ≥ 1500`) on two geometries from `~/rocketry-data/cfd-r6/mesh_generic.py` (`D = 57.15 mm` half-model, fin-on minus bare-body `ΔCA = CD_on − CD_off`) at `M = 0.95` and `M = 1.00`:

- **`B1F1`**: `LN=5D, LT=14D` plain cylinder, 3 double-wedge fins (`root=1.5D, tip=0.75D, sweep=0.75D, span=1.0D, t=0.05D`).
- **`B2F6`**: `LN=4D, LT=9D` plain cylinder, 4 thick double-wedge fins (`root=1.8D, tip=1.2D, sweep=0.6D, span=1.1D, t=0.08D`).

All 24 solves (4 meshes × 2 Mach numbers × 3 grid levels) were run with an iteration cap of 1,500 on the fine grid (`h = 1.78 mm`, 1,500–3,000 across coarser levels). **Audit correction (2026-12-10):** the original note claiming "full iterative convergence (last-500 `CD` spread `< 0.16 %` on every non-zero drag run)" was overstated. All 8 fine-grid (`h = 1.78 mm`) runs hit the 1,500-iteration cap without reaching the `1e-14` Cauchy stop criterion; in particular, `B1_off` at `M = 0.95` exhibited a last-500-iteration `CD` span of **`18.6 %` of `|CD|`** (absolute `2.61e-5`), NOT `< 0.16 %`. Furthermore, the three mesh levels were **not a true nested grid family** (the farfield boundary face count remained ~1,770 across all three levels), and `mesh_generic.py` fuses an artificial rear sting with a ring step into the geometry. The `h = 1.78 mm` solves ran strictly sequentially (`SU2_CFD -t 8`, ~2.5–2.8 GiB RSS per solve, 271–429 s each).

### Mesh sizes (tetrahedra, half-model)

| Mesh | `h = 4.00 mm` | `h = 2.67 mm` | `h = 1.78 mm` |
|---|---:|---:|---:|
| `B1F1_on` | 401,263 | 735,114 | 1,472,000 |
| `B1_off` | 352,718 | 642,609 | 1,303,876 |
| `B2F6_on` | 349,199 | 643,661 | 1,295,958 |
| `B2_off` | 264,401 | 482,956 | 1,000,299 |

## 3-mesh fin-increment convergence and Richardson extrapolation

Frozen acceptance gate: `|ΔCA(1.78) − ΔCA(2.67)| / |ΔCA(1.78)| < 5 %`.

| Case | `h = 4.00 mm` (`on` / `off` / `ΔCA`) | `h = 2.67 mm` (`on` / `off` / `ΔCA`) | `h = 1.78 mm` (`on` / `off` / `ΔCA`) | `|Δ(2.67→1.78)|` | Observed order `p` | Richardson `ΔCA_ext` | `GCI_23` | Gate (< 5 %) |
|---|---|---|---|---:|---:|---:|---:|---|
| `B1F1` `M=0.95` | `−0.02148 / −0.00628 / −0.01519` | `−0.00448 / −0.00240 / −0.00208` | `+0.01044 / −0.00014 / +0.01058` | **119.6 %** (sign flip) | `0.088` | `+0.3577` | `4102 %` | **FAIL** |
| `B1F1` `M=1.00` | `+0.01819 / +0.00450 / +0.01369` | `+0.03390 / +0.00825 / +0.02565` | `+0.04618 / +0.01067 / +0.03551` | **27.8 %** | `0.477` | `+0.0817` | `162.6 %` | **FAIL** |
| `B2F6` `M=0.95` | `+0.04832 / −0.00557 / +0.05389` | `+0.09132 / −0.00116 / +0.09249` | `+0.12410 / +0.00166 / +0.12244` | **24.5 %** | `0.625` | `+0.2263` | `106.0 %` | **FAIL** |
| `B2F6` `M=1.00` | `+0.11881 / +0.01172 / +0.10709` | `+0.14694 / +0.01645 / +0.13049` | `+0.17091 / +0.01926 / +0.15165` | **14.0 %** | `0.248` | `+0.3517` | `164.9 %` | **FAIL** |

## Diagnosis

1. **Not in the asymptotic convergence regime.** All four cases exhibit sub-first-order observed convergence (`p = 0.09–0.63`) even at `h = 1.78 mm` (1.0–1.47M tetrahedra), with fine-grid shifts of **14.0–119.6 %** — 3× to 24× above the 5 % gate.
2. **Spurious numerical suction on coarse unstructured tets.** At `M = 0.95`, the bare-body Euler pressure drag shifts monotonically toward zero (`B1_off`: `−0.00628 → −0.00240 → −0.00014`; `B2_off`: `−0.00557 → −0.00116 → +0.00166`), and `B1F1` `ΔCA` flips sign from `−0.01519` to `+0.01058`. The isotropic tetrahedral background field in `mesh_generic.py` (`SizeMin = h/2` on fin surfaces, sharp double-wedge leading/trailing edges) produces discretization error larger than the transonic fin wave-drag signal at `h = 4.00 mm` and `h = 2.67 mm`. This also retroactively explains why earlier coarse-mesh (`h = 4.00 mm`) surrogate attempts failed to generalize.
3. **Compute-budget infeasibility for a 60-geometry sweep.** Reaching `< 5 %` grid convergence with unstructured isotropic tets at `p ≈ 0.5` would require 2–3 further `×1.5` refinements (`h ≈ 0.5–0.8 mm`, ~15–40M tets per half-model) or a structured/anisotropic shock-aligned meshing pipeline, which is infeasible on a 31 GiB workstation for a ≥ 60-geometry Latin-hypercube sweep.

4. **Incomplete iterative convergence and non-nested / sting-stepped geometry (audit addendum 2026-12-10).** All 8 fine-grid runs stopped at the 1,500-iteration cap before meeting the `1e-14` Cauchy criterion (`B1_off M=0.95` last-500 `CD` span = `18.6 %` of `|CD|`, absolute `2.61e-5`), the three grids were not a true nested family (farfield faces stayed ~1,770 across levels), and `mesh_generic.py` fuses a sting with a ring step. These defects independently invalidate Richardson extrapolation and GCI estimates from the pilot.

## Audit note on ARCAS supersonic reference (`NASA TN D-4014`)

`NASA TN D-4014` (`M = 1.50–4.63` ARCAS axial force) is strictly **report-only** for drag validation: its published `CA` is uncorrected for base pressure, and Fig. 4 reports balance-chamber axial force rather than base pressure. Subtracting a modeled base drag to compare against `NASA TN D-4014` forebody/total drag would make validation circular and is prohibited.

## Decision and collegiate 1.0 scope boundary

Per `R6-TRANSONIC-PLAN.md` Step 1 ("Without this, no surrogate is trained"), R6 surrogate training is **stopped** for collegiate 1.0. No NACA RM L52/L53 digitization or surrogate fitting is executed against unconverged CFD.

The explicit collegiate 1.0 boundary locked in the app UI (`src/console/stages/AeroControls.tsx`, `src/console/stages/Flight.tsx`) and public docs (`docs/accuracy.md`, `docs/road-to-1.0.md`, `README.md`) is:

- **Transonic (`Mach 0.9–1.2`):** covered by the 90 % calibrated prediction interval (12 of 15 transonic development flights inside under LOAO CV), with an explicit disclosed bias: designs with large fins near a boattail (e.g. Adventurer) fly 13–15 % above prediction.
- **High supersonic (`Mach ≥ 2.5`):** outside the collegiate 1.0 validated range (Qu8k and Proteus 6 at Mach 2.8–3.4 run 12–13 % low).
