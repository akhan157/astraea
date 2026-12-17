# Astraea 2.2 Wave 5 — High-Mach (`M 0.0–6.0`) Aero Closure Audit, Full US76 (`0–1000 km`) & Multi-Season Blind Scope

- **Date:** 2026-12-17
- **Branch:** `t3/2.2-wave5-highmach-us76-release`
- **Final Unified 2.2 WASM binary (`src/engine/astraea_engine.wasm`):**
  `bdc0adb16c4a9a590efe46072f2e64adbc2761c98abd7f77eb50066490006e35`
- **Governing plan:** [2.2 Frontier Plan](../2.2-frontier-plan.md#wave-5--maximum-accuracy-m-0060-aero-closure-full-us76-861000-km--multi-class-blind-cohorts-b40)

---

## Executive Decision & Scope Honesty

Wave 5 closes the **numerical and screening gaps** planned across the civil `M 0.0–6.0` / `0–1000 km` envelope **without** retuning empirical drag coefficients on development data and **without** widening `validationScope.ts` (`DEV_EMPIRICAL_MACH_MAX = 2.50` remains unchanged):

| Deliverable | Status | Provenance / Scope Disposition |
| --- | --- | --- |
| 1. `jorgensen_cdc` high-AoA crossflow audit | **Audited (no duplication added)** | Already unconditionally evaluated in both subsonic and supersonic normal-force passes |
| 2. Full NASA-TM-X-74335 US76 (`0–1000 km`) + rarefied `> 100 km` flag | **Implemented & tested in Rust/WASM** | `0–86 km` bit-identical; `> 100 km` ASL explicitly flags `enveloped = false` / `validity = "UNKNOWN"` |
| 3. Civil `M 0.0–6.0` aerothermal screening module (`src/aero/thermalScreening.ts`) | **Implemented & unit-tested** | `engineering-model` screening estimate (strictly refuses `M > 6.0`; not conjugate thermal FEA; not yet wired into a UI card) |
| 4. `M 2.5–5.0` SU2 SST reconciliation + `B25`/`B26` audit | **Audited (no unvalidated retuning)** | `drag_supersonic.rs`, `drag_subsonic.rs`, and `friction.rs` preserved unchanged pending unseen blind flights |
| 5. Multi-season pre-sealed blind cohorts (`B40+`) | **Open (multi-season collection)** | Zero fabricated flights; `validationScope.ts` and `expectedError.ts` remain strictly unchanged |
| 6. 3D ARCAS anisotropic prism-layer SU2 RANS (`M 0.80–2.00`) | **Deferred to external HPC node** | Verified local screening package (`scripts/cfd-qual/arcas_3d_phase4b_package.py`) awaits `>= 32 GiB` RAM / `3–6M`-cell prism meshing |

---

## 1. Audit of Existing `jorgensen_cdc` High-AoA Crossflow Terms

Before considering any new high-AoA viscous crossflow terms, both calibrated normal-force passes were audited directly:

- **Subsonic pass (`crates/astraea-core/src/calibrated/normal_force_subsonic.rs:524, 601–607, 622–627`):**
  Computes the Jorgensen crossflow drag coefficient `jorgensen_cdc(M·sin(α), Re·sin(α))` and adds the unconditional crossflow normal-force term
  `aj = az · jorgensen_cdc(M·sin(α), Re·sin(α)) · (cg / ce) · sin²(α)`
  with `az = 0.509 + 0.183 · log10(L / D)` at both the queried incidence `α` and the fixed `4°` reference incidence (`REF_ALPHA_RAD`).
- **Supersonic pass (`crates/astraea-core/src/calibrated/normal_force_supersonic.rs:16, 1275–1301`):**
  Imports `jorgensen_cdc` directly from `normal_force_subsonic` and applies the identical unconditional crossflow aggregation at both `α` and `4°`.

**Conclusion:** High-AoA Jorgensen crossflow drag is already present and active across subsonic and supersonic regimes. Adding a second crossflow term would double-count viscous crossflow lift. No changes were made to `normal_force_subsonic.rs` or `normal_force_supersonic.rs`.

---

## 2. Full NASA-TM-X-74335 US Standard Atmosphere 1976 (`0–1000 km`)

### Implementation

- **File:** [`crates/astraea-core/src/calibrated/atmosphere.rs`](../../../crates/astraea-core/src/calibrated/atmosphere.rs)
- **Lower atmosphere (`0–86 km` geometric / `0–84.852 km` geopotential):** Preserved **bit-for-bit** against the existing 7-layer geopotential US76 table so zero-cant ascent predictions across the 61-flight corpus and `B1–B28` experience `0.000%` drift.
- **Upper atmosphere (`86–1000 km` geometric):** Replaces the previous arbitrary isothermal stub above `86 km` with the NASA-TM-X-74335 Part 1 kinetic-temperature profile (4 analytic segments: isothermal `86–91 km` at `186.8673 K`, elliptical `91–110 km` to `240 K`, linear `110–120 km` at `+12 K/km` to `360 K`, exponential Bates thermosphere `120–1000 km` asymptoting to `T_∞ = 1000 K`) paired with Table I log-linear pressure `P(z)`, density `ρ(z)`, and mean molecular weight `M(z)` (`28.9644 → 3.94 kg/kmol`) enforcing `C0` continuity at `86 km` and monotonic density decay across `86–1000 km`.
- **Rarefied-flow Knudsen boundary (`> 100 km` ASL):**
  - Added `is_rarefied_knudsen_regime(altitude_m: f64) -> bool` (`altitude_m > 100_000.0`) in `atmosphere.rs`.
  - Wired into [`crates/astraea-core/src/six_dof.rs`](../../../crates/astraea-core/src/six_dof.rs) (`enveloped` check): any flight whose peak ASL altitude (`launch_altitude_asl.unwrap_or(0.0) + max_altitude`) exceeds `100 km` explicitly sets `enveloped = false` (producing `validity = "UNKNOWN"`), preventing numerical upper-atmosphere coverage (`86–1000 km`) from ever being conflated with validated continuum aerodynamics.
  - Updated the Verify provenance summary in [`src/console/stages/Verify.tsx`](../../../src/console/stages/Verify.tsx) (`US76 atmosphere (0–1000 km; >100 km rarefied)`) and its unit test [`src/console/stages/verifyRulesetSummary.test.tsx`](../../../src/console/stages/verifyRulesetSummary.test.tsx).

### Unit Test Verification

- `cargo test --package astraea-core --lib` passes including new US76 `86–1000 km` continuity, monotonicity, high-altitude thermosphere temperature/density bounds, and `> 100 km` rarefied-regime tests.

---

## 3. Civil `M 0.0–6.0` Aerothermal Screening Module (`Engineering model`)

- **Files:** [`src/aero/thermalScreening.ts`](../../../src/aero/thermalScreening.ts), [`src/aero/thermalScreening.test.ts`](../../../src/aero/thermalScreening.test.ts)
- **Clean-room formulation:**
  - Adiabatic-wall recovery temperature `T_aw = T_∞ · (1 + r · (γ − 1)/2 · M²)` with `r = Pr^(1/3)` (turbulent, `Pr = 0.71`) or `r = Pr^(1/2)` (laminar) and total stagnation temperature `T_0 = T_∞ · (1 + (γ − 1)/2 · M²)`.
  - Stagnation-point convective heat flux via Sutton–Graves (NASA TN D-4703, `k_SG = 1.7415e-4 W/(m²·K)·(kg/m³)^(-1/2)·(m)^(-1/2)` for Earth air) `q_dot_stag = k_SG · sqrt(ρ / R_n) · V³`.
  - Screening margins against five representative airframe structural material service temperatures (PLA/ABS, West System epoxy/fiberglass, high-Tg epoxy/carbon, phenolic/carbon, 6061-T6 aluminum).
- **Guardrails & provenance:**
  - Strictly enforces the civil product boundary by throwing/refusing any query with `M > 6.0` (consistent with `2.2-frontier-plan.md` §4 explicit non-goals).
  - Returns `provenance: 'engineering-model'` and a mandatory screening disclaimer (`"Screening estimate only — not conjugate transient thermal FEA or ablation modeling"`).
  - Currently shipped as a tested TypeScript module and **not** yet mounted in a UI panel (preserving the audited 12-pill surface in `src/console/kit/provenanceAudit.test.ts` and keeping the landing bundle `< 10 KiB`).

---

## 4. Reconciliation of `M 2.5–5.0` SU2 SST Runs and `B25` / `B26`

### High-Mach Supersonic (`M 2.5–5.0`)

Re-examining the 24-run viscous Menter SST SU2 dataset from [`docs/internal/2.1-validation/wave4-su2-rans-frontier.md`](../2.1-validation/wave4-su2-rans-frontier.md):

- **Base drag (`drag_supersonic.rs:61–65`):** On the 3-level grid study (`vk_cyl_ld10 @ M = 4.00`, `d_sting/D = 0.25`), SU2 base drag converges monotonically (`0.03800 → 0.04944 → 0.05522`, observed order `p = 0.984`, `GCI_fine = 13.39%`) to a Richardson-extrapolated value of **`0.06114`**, within **`+1.99%`** of Astraea's shipped annulus polynomial (`0.06235`). Retuning the base polynomial against the under-resolved medium grids would introduce error rather than fix it.
- **Compressible skin friction (`friction.rs`):** Astraea's smooth-wall forced-turbulent branch (`Cf_inc / (1 + 0.144 M²)^0.65`) sits `−2.68%` to `−5.64%` below adiabatic SST at `M = 2.5–3.0` and `−8.48%` to `−15.24%` below SST at `M = 4.0–5.0`. Pairing SU2 wave drag with Astraea's friction + base drag leaves medium-grid hybrid totals `+1.91%` to `+6.73%` above SU2 (`+1.91%` to `+6.14%` at `M = 3.0–5.0`).
- **Nose wave & bluntness (`drag_supersonic.rs:53–120`):** Already includes isentropic stagnation pressure coefficient (`isentropic_cp`) and shape-specific nose wave fits. Because the development high-Mach flights (`Proteus 6` `−15.6%`, `Qu8k` `−20.3%`, `DontDebateThis` `+2.0%`) mix roughness, fin heating, thrust-tailoff, and stratospheric-density uncertainties—and zero unseen `M > 2.5` blind flights exist yet—no empirical retuning was applied to `drag_supersonic.rs` or `friction.rs`.

### Low-Re LPR (`B26`) & Steep Subsonic Boattail (`B25`)

- **`B25-PSP-DarkMatter3` (`L/ΔD = 0.96`, `27.5°` boattail, `+19.35%` on 2.1 replay):** `2.1` Wave 4 SST runs showed SU2 total afterbody drag (`boattail + base`) is `+0.0280` medium / `+0.0310` fine higher than Astraea at `M = 0.87` for `L/ΔD = 0.963`, while intermediate slopes (`L/ΔD = 2.0–3.0`) at `M = 0.60–0.80` sit near or below Astraea. Without `>= 3` unseen steep-boattail blind flights, retuning `drag_subsonic.rs` solely to fit `B25` would overfit one vehicle.
- **`B26-GreenEggs` (Estes C11-5, `−17.06%`):** Remains outside the composite-HPR validation envelope; launch-lug and low-Re laminar transition diagnostics remain tracked for future unseen LPR blind cohorts (`n >= 3`).

---

## 5. Multi-Season Blind Cohorts (`B40+`) & Optional 3D ARCAS HPC Runs

- **Blind cohorts (`B40+`):** Consistent with the 2.2 Frontier Plan's multi-season honesty rule, **zero synthetic or fabricated flights were created** to simulate `B40+`. `B28` (liquid + freeform fins, `−1.98%` / `−0.36%`) remains retained strictly as historical evidence (`n = 1 < 3`). Accordingly, **`src/console/data/validationScope.ts` (`DEV_EMPIRICAL_MACH_MAX = 2.50`) and `src/console/data/expectedError.ts` were not widened.**
- **3D Finned ARCAS anisotropic prism-layer SU2 RANS (`M 0.80–2.00`):** The verified standalone package generator [`scripts/cfd-qual/arcas_3d_phase4b_package.py`](../../../scripts/cfd-qual/arcas_3d_phase4b_package.py) remains ready for external HPC execution (`>= 32 GiB` RAM, `3–6M` cells, `y+ <= 1` prism layers) to resolve the remaining `M 1.0–1.2` transonic CP aft excursion.
