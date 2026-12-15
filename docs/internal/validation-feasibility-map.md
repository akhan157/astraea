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
| **Subsonic stability & Barrowman CP** | `Engineering model` | Analytical Barrowman + NACA 1307 canard downwash; wind-tunnel checked subsonically. | **Compute & literature frontier** | **2.1:** Validate transonic/supersonic CP travel against NACA/ARCAS tunnel archives and SU2 RANS. |
| **Transonic & boattail axial drag (`M 0.80–1.40`)** | `Benchmarked` (within built-up scope) | Matrix A SU2 RANS S-curve + Ackeret boattail wave drag; ARCAS-short base-free CA 15.7% MAE vs. 15% target; NACA RM A57I09 up to `M 1.40`. | **Compute & literature frontier** | **2.1:** Expand SU2 RANS sweeps for ARCAS short-body transonic drag, steep subsonic boattails (`L/ΔD < 3`, tracking B25), and supersonic base-corrected CA (`M > 1.20`). |
| **Supersonic flight drag (`M > 2.50` to `6.0`)** | `Engineering model` | Extrapolated beyond dev empirical scope (`M ≤ 2.50`); ~12% low on Qu8k / Proteus 6. | **Compute & literature** + **Partner flights** | **2.1:** Euler/RANS high-Mach sweep (`M 2.5–5.0`). **2.2+:** Blind high-Mach flight cohort. |
| **Low-power black-powder flights** | `Engineering model` | Outside composite HPR envelope; B26 missed at −17.3% (low Reynolds + launch-lug/fin-root roughness sensitivity). | **Public flight archives** | **2.2+:** Dedicated low-power cohort tracking B26 as regression + fresh blind LPR flights. |
| **Freeform fins & legacy drag fallback** | `Engineering model` | Built-up drag refuses unsupported shapes and falls back to legacy tables (~26% low on 10 dev flights of one airframe). | **Compute & literature frontier** | **2.0:** Active legacy-fallback badge & honest flutter `unknown`. **2.1:** Extend built-up drag to general fin planforms. |
| **6-DOF rotational dynamics & damping** | `Engineering model` | Numerically verified 6-DOF integrator; uses uniform-cylinder dry inertia and hardcoded roll/pitch damping constants. | **Compute & literature frontier** | **2.1:** Component-derived inertia tensors and physical aerodynamic roll/pitch damping cross-checked against RocketPy / OpenRocket. |
| **Rail-exit speed & stability** | `Engineering model` | Numerically verified (frictionless 1D kinematics on rail); liftoff static margin explicitly labeled as proxy for rail-exit rules. | **Formula fix (done in 2.0)** + **Partner flights** | **2.0:** Honest wording & ruleset qualification done. **2.2+:** High-rate rail accelerometer comparison when available. |
| **Fin flutter (`NACA TN-4197`)** | `Engineering model` | Analytical NACA TN-4197 across all trapezoidal/elliptical fin sets; unknown materials fail closed (no plywood fallback); freeform emits `unknown`. | **Compute & literature frontier** | **2.0:** Honest gating done. **2.1:** Cross-check against FEA / modal flutter benchmarks. |
| **Parachute descent rate & touchdown** | `Engineering model` | Biased slow on B1/B3/B4 (`0.9–3.8 m/s`), close on B10 (`+0.07/+0.26 m/s`); effective-Cd guidance only. | **Public flight archives** + **Partner flights** | **2.2+:** Separate drogue, main, and touchdown validation across canopy types on held-out flights. |
| **Monte Carlo landing dispersion & waiver** | `Engineering model` | Seeded input-dispersion ensembles; strict fail-closed denominator (`X of N requested` + excluded counts). | **Partner flights** | **2.0:** Fail-closed waiver denominator done. **2.2+:** GPS landing dispersion compared against measured winds aloft. |
| **Drag calibration (1-flight coast fit)** | `Engineering model` | Local least-squares coast fit with explicit wind-profile applicability key and multi-stage guard. | **Public flight archives** | **2.0:** Applicability key & staging guard done. **2.2+:** Single-flight vs. pooled multi-flight calibration on unseen flights of the same airframe. |
| **Two-stage, motor clusters, airbrakes** | `Engineering model` | Implemented and cross-code/numerically tested (airbrakes 0.1% closed-loop tracking in sim; booster `terminated` gated); zero blind flight records scored. | **Partner flights** | **2.0:** Excluded from single-stage error band & booster timeout gated. **2.2+:** Dedicated blind flight cohorts per configuration. |
| **BATES grain geometry (`BatesPanel`)** | `Labs` | Analytic burn-area vs. burned-web geometry only in 2.0 (fake constant-burn-rate `Pc` removed). | **Compute & literature frontier** | **2.0:** Geometry-only `Labs` panel done. **2.1:** Pressure-coupled Saint-Robert (`r = a·Pc^n`) cross-checked against OpenMotor / BurnSim. |
| **Propellant equilibrium & nozzle (`Labs`)** | `Labs` | Simplified thermochemical equilibrium; separated from flight-readiness checks. | **Compute & literature frontier** | **2.1:** Cross-check `Tc`, `c*`, `γ`, `Isp` against NASA CEA across standard APCP / KNSU formulations. |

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
