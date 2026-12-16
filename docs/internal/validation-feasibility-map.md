# Astraea 2.0 — Step 0 Validation Feasibility Map

**Date:** 2026-12-14  
**Scope:** Governs 2.0 (shipped baseline) vs. 2.1 (compute & wind-tunnel frontier) vs. 2.2+ (real-world flight-data frontier) so data-bottlenecked validation never stalls shippable engineering fixes.  
**Related:** [Public roadmap](../roadmap.md#20-and-staged-envelope-expansion) · [Flight accuracy record](../accuracy.md) · [2.0 execution plan](2.0-validation-realignment-plan.md)

Every user-facing calculation in Astraea is classified by:
1. **UI Provenance Tier** (`Benchmarked`, `Engineering model`, or `Labs`),
2. **Feasibility Lane** (what is realistically required to move it forward), and
3. **Target Milestone** (`2.0`, `2.1`, or `2.2+`).

---

## Calculation-by-Calculation Feasibility Map

| Calculation / Feature | 2.0 UI Tier | Current Evidence Ceiling | Feasibility Lane | Target Milestone & Concrete Exit Gate |
| --- | --- | --- | --- | --- |
| **Single-stage apogee (composite HPR, `M ≤ 1.79` blind / `≤ 2.50` dev)** | `Benchmarked` | Blind B15–B27 (9/9 selected composite flights within ±10% across pre-1.0 builds; B27 −6.5% post-fix); 61-flight / 26-airframe dev interval `−12.2% / +15.0%` (88.8% LOO airframe / 70.5% flight coverage). | **Public flight archives + frozen binary** | **2.0:** Re-score living benchmark corpus on the frozen 2.0 WASM binary so published numbers match shipped bytes. |
| **Black-powder ejection charge sizing (`bpMass`)** | `Engineering model` | Empirical 4F BP ideal-gas model (`R = 119.2 J/(kg·K)`, `T = 1837 K`, +20% margin, 2× shear-pin factor); mandatory ground-test disclosure. | **Formula fix (done in 2.0)** + **Partner ground tests** | **2.0:** Done (fixed 2.5× air-constant bug + disclosures). Ground testing remains mandatory per vehicle. |
| **Part sizing & geometry sanity** | `Engineering model` | Deterministic physical-fit checks (motor OD/length vs. mount, fin root vs. tube, wall thickness) + realistic proportion warnings & scale-aware slider bounds. | **Formula / contract fix (done in 2.0)** | **2.0:** Done (hard errors fail Verify live; extreme proportions emit live caution). |
| **Subsonic stability & Barrowman CP** | `Engineering model` | Analytical Barrowman + NACA 1307 canard downwash + Helmbold finite-wing compressibility scaling (`x_cp` MAE `5.31 → 3.61 pp` over 19 ARCAS TN D-4013/D-4014 points; `M 1.0–1.2` aft excursion still understated). | **Compute & literature frontier** | **2.1 (partial — Phase 4a done):** Restored finite-wing supersonic CP travel ([Track 4](2.1-track4-transonic-supersonic-audit.md)). **2.1 Phase 4b:** Viscous SST SU2 ±1° transonic moment slopes. |
| **Transonic & boattail axial drag (`M 0.80–1.40`)** | `Benchmarked` (within built-up scope) | Matrix A SU2 S-curve + Ackeret boattail wave drag; matched `M = 1.1` double-wedge sonic bridge cut ARCAS-short base-free CA MAE from `15.72% → 13.85%` (passing `< 15%` target; long `12.97%`, combined `11.51%`). Archived SU2 runs audited as Euler. | **Compute & literature frontier** | **2.1 (Phase 4a done, Phase 4b open):** ARCAS `< 15%` gate passed ([Track 4](2.1-track4-transonic-supersonic-audit.md)). **Phase 4b:** Viscous SST SU2 sweeps for steep subsonic boattails (`L/ΔD < 3`, tracking B25) and supersonic base-corrected CA (`M > 1.20`). |
| **Supersonic flight drag (`M > 2.50` to `6.0`)** | `Engineering model` | Extrapolated beyond dev empirical scope (`M ≤ 2.50`); ~12% low on Qu8k / Proteus 6; friction/base/wave audit complete. | **Compute & literature** + **Partner flights** | **2.1 Phase 4b:** Bounded high-Mach SST SU2 sweep (`M 2.5–5.0`, [Track 4](2.1-track4-transonic-supersonic-audit.md)). **2.2+:** Blind high-Mach flight cohort. |
| **Low-power black-powder flights** | `Engineering model` | Outside composite HPR envelope; B26 missed at −17.3% (low Reynolds + launch-lug/fin-root roughness sensitivity). | **Public flight archives** | **2.2+:** Dedicated low-power cohort tracking B26 as regression + fresh blind LPR flights. |
| **Freeform fins & legacy drag fallback** | `Engineering model` | Calibrated built-up drag & normal force now strip-integrate `FreeformFinSet` polygons directly across all Mach regimes (`aero_model.rs` wired; trapezoid equivalence `< 1e-9`). | **Compute & literature frontier** | **2.0:** Active legacy-fallback badge & honest flutter `unknown`. **2.1:** Done ([Track 3](2.1-track3-freeform-builtup-drag.md); numerical equivalence verified, flight-error cohort remains 2.2+). |
| **6-DOF rotational dynamics & damping** | `Engineering model` | Component-derived principal dry inertia tensors (`component-dry-motor-inertia/2.0.0`) + physical Barrowman/jet pitch-yaw and fin-strip roll damping (`component-aero-jet-rate-couple/2.0.0`), cross-checked against RocketPy formulas. | **Compute & literature frontier** | **2.1:** Done ([Track 1](2.1-track1-6dof-inertia-damping.md); empirical damping-ratio flight validation remains 2.2+). |
| **Rail-exit speed & stability** | `Engineering model` | Numerically verified (frictionless 1D kinematics on rail); liftoff static margin explicitly labeled as proxy for rail-exit rules. | **Formula fix (done in 2.0)** + **Partner flights** | **2.0:** Honest wording & ruleset qualification done. **2.2+:** High-rate rail accelerometer comparison when available. |
| **Fin flutter (`NACA TN-4197`)** | `Engineering model` | Analytical NACA TN-4197 across trapezoidal/elliptical fin sets; cross-checked against cantilever-plate torsional divergence (`< 0.5%` match on rectangular isotropic plates; `≥ 2.25×` q-margin at 1.5× `Vf`) and Apogee PoF #291; unknown materials & freeform fail closed. | **Compute & literature frontier** | **2.0:** Honest gating done. **2.1:** Modal/torsional-divergence cross-check & conservatism bounds done ([Track 2](2.1-track2-bates-cea-flutter.md)). |
| **Parachute descent rate & touchdown** | `Engineering model` | [Wave 2 audit](2.1-validation/wave2-recovery-gps.md) (`6471daa4…`): clean single-deploy `0.70 m/s` MAE (`n=25`), all clean touchdowns `1.05 m/s` MAE (`n=42`), but dual-deploy drogues `+6.08 m/s` fast (`n=17`) and collegiate dual-deploy mains `−1.51 m/s` slow (`n=12`, touchdown `2.03 m/s` MAE `n=11`). Fixed `.ork` `<overridecg>` `deployRole` loss. | **Public flight archives** + **Partner flights** | **2.1 Wave 2 (audited; stays `Engineering model`):** Phase-separated audit & automated regression done; requires validated tumbling body drag and canopy-type `Cd` model before upgrading tier. |
| **Monte Carlo landing dispersion & waiver** | `Engineering model` | Seeded input-dispersion ensembles with strict fail-closed denominator. [Wave 2 GPS audit](2.1-validation/wave2-recovery-gps.md) (`n=8` complete GPS tracks + NOAA/IEM RAOB soundings, `N=100`; `DDVulcanite` excluded airborne): median nominal error `880 m`, `0/7` evaluable (1 withheld) default and `0/8` recommended R90 containment (`1/8` R90, `5/8` R99 widened synoptic). | **Partner flights** | **2.1 Wave 2 (audited; stays `Engineering model`):** Real GPS + RAOB containment measured; requires on-site wind soundings and validated drogue drag before claiming calibrated landing probability. |
| **Drag calibration (1-flight coast fit)** | `Engineering model` | Local least-squares coast fit with explicit wind-profile applicability key and multi-stage guard. | **Public flight archives** | **2.0:** Applicability key & staging guard done. **2.2+:** Single-flight vs. pooled multi-flight calibration on unseen flights of the same airframe. |
| **Two-stage, motor clusters, airbrakes** | `Engineering model` | Implemented and cross-code/numerically tested (airbrakes 0.1% closed-loop tracking in sim; booster `terminated` gated); zero blind flight records scored. | **Partner flights** | **2.0:** Excluded from single-stage error band & booster timeout gated. **2.2+:** Dedicated blind flight cohorts per configuration. |
| **BATES grain ballistics (`BatesPanel`)** | `Labs` | Quasi-steady pressure-coupled Saint-Robert (`r = a·Pc^n`, `0 <= n < 1` stability guard) with shrinking uninhibited-end length, 1D isentropic nozzle `Cf`, Summerfield risk, and CEA `c*/γ` feed; mass conservation `< 0.5%` on OpenMotor/Nakka KNSU & APCP cases. | **Compute & literature frontier** | **2.0:** Geometry-only `Labs` panel done. **2.1:** Done ([Track 2](2.1-track2-bates-cea-flutter.md); remains `Labs`, no erosive burning or ignition transient). |
| **Propellant equilibrium & nozzle (`Labs`)** | `Labs` | NASA RP-1311 Gibbs minimization (`equilibrium.rs` / `propellant.rs`) verified against 14 NASA CEA2 cases (`cea_propellant_corpus_within_bands`, `0.05%` bands on `Tc`, `c*`, `Isp`; only 3/14 frozen fixtures include exit stations); studio provenance labels clarified. | **Compute & literature frontier** | **2.1:** Verified & audited ([Track 2](2.1-track2-bates-cea-flutter.md)). |

---

## Frozen-2.0-Binary Benchmark Protocol

Before tagging `2.0.0`:
1. Build the release-candidate WASM binary (`corepack pnpm build:engine`) and record its exact SHA-256 hash.
2. Run the full living flight-validation corpus (`corepack pnpm validate:round2`, `corepack pnpm validate:mini-dx3`, and `corepack pnpm benchmark:flight` where external raw logs are mounted) against that exact binary.
3. Publish raw scores, exclusions, and audited corrections separately in [docs/accuracy.md](../accuracy.md) and [docs/flight-validation/coverage.md](../flight-validation/coverage.md), syncing generated claims with `corepack pnpm evidence:sync`.

### Frozen 2.0.0 Release-Candidate Benchmark Results (2026-12-15)
- **Commit / PR:** `658d7e9` (merged as `0b79278` via PR #102)
- **Frozen WASM SHA-256:** `4c6ab6bf986b5f9bd493c886a63d8bf37a21be9efdf8f490b10e697c3ccb0dcd`
- **Pre-registered flight validation (`validate:mini-dx3` + `round2-validation`):** 2/2 files, 3/3 suites passed (436 s) — all 5 Mini DX3 flights (`G69N × 2`, `G77R/L`, `G79W/L`, `H128W`) and all 10 Round 2 vehicles (`bella-lui`, `andromeda`, `astra`, `cavour`, `erebus-11`, `genesis`, `lince`, `prometheus`, `juno-iii`, `valkyrie`) completed with zero regressions.
- **External development flight corpus (`benchmark:flight` against `/home/ak/rocketry-data/bench-root`):**
  - `adventurer-j510w-2021-04-17`: apogee signed error `+120.01 m` (baseline `-156.92 m`), RMSE `908.60 m` (baseline `994.33 m`, 1072 residuals)
  - `cosmic-cargo-2986`: apogee signed error `+71.72 m` (baseline `+71.72 m`), RMSE `137.81 m` (baseline `137.81 m`, 9591 residuals)
  - `mini-dx3-g69n-2017-06-30`: apogee signed error `+292.37 m` (baseline `+292.39 m`), RMSE `282.33 m` (baseline `282.34 m`, 647 residuals)
  - `top-shot-e12-2017-12-14`: apogee signed error `-13.40 m` (baseline `-7.65 m`), RMSE `92.32 m` (baseline `91.20 m`, 343 residuals)
- **Wind-tunnel benchmarks (`benchmark:arcas`):**
  - ARCAS non-base CA: subsonic short `11.2%` / long `4.9%`, transonic long `13.8%` (all `< 15%`), transonic short `15.72%` (known 2.1 target above).
  - NASA/TM-2005-213541 config 3 (`n=7`, M 0.60–3.95): relative MAE `16.3%` (`-2.5%` to `+1.7%` supersonic M 1.70–3.95).
- **Evidence sync (`src/evidence/publishedClaims.test.ts`):** 11/11 tests passed (`docs/accuracy.md`, `README.md`, and `index.html` synced with zero drift).

### Astraea 2.1 Frontier Integration Baseline (2026-12-15)
- **Branch:** `t3/astraea-2-1-frontier` (Tracks 1–4 reconciled on top of `v2.0.0` `fef8950`)
- **Integrated WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`
- **Rust & TS verification:** `astraea-core` 349/349 pass (incl. `cea_propellant_corpus_within_bands`, `calibrated_app_adapter`, `calibrated_oracle_parity`), `astraea-engine` 183/183 pass (incl. `freeform_fin_parity` 3/3, `float_roundtrip` 1/1), Vitest 270/270 files (2,958/2,958 tests) pass, `tsc --noEmit` pass, `vite build` pass.
- **Wind-tunnel & parity (`benchmark:arcas` + `test:arcas-runtime`):** ARCAS non-base CA: subsonic short `11.22%` / long `4.91%`, transonic short `13.85%` (down from `15.72%`, passing `< 15%` gate) / long `12.97%`, combined `11.51%`; 19-point ARCAS CP MAE `3.61 pp` (down from `5.31 pp`); NASA/TM-2005-213541 config 3 report-only relative MAE `17.2%` (`-6.6%` to `+1.7%` supersonic `M 1.70–3.95`); TS/Rust runtime parity 1,386/1,386 comparisons (`0.000000%` max rel diff).
- **Pre-registered flight validation (`validate:mini-dx3` + `round2-validation`):** 2/2 files, 3/3 suites passed (431 s), confirming zero regressions across Mini DX3 and Round 2 cohorts with 2.1 component inertia, physical damping, and strip-integrated freeform fins.
- **Remaining 2.1 Phase 4b compute work:** External viscous SST SU2 sweeps (Colab or qualified SU2 install) for steep subsonic boattails (`L/ΔD < 3`, B25), viscous transonic ARCAS ±1° moment slopes, and `M 2.5–5.0` high-Mach coast cases (see [Track 4 audit](2.1-track4-transonic-supersonic-audit.md)).
