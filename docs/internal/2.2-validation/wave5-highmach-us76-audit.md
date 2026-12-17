# Astraea 2.2 Wave 5 — High-Mach (`M 0.0–6.0`) Aero Closure Audit, US76 (`0–1000 km`) & Multi-Season Blind Scope

- **Date:** 2026-12-17
- **Branch:** `t3/2.2-wave5-highmach-us76-release`
- **Final Unified 2.2 WASM binary (`src/engine/astraea_engine.wasm`):**
  `a7f44c6e31204980c00f292afdf06e874cf5052cd7c9c62ae2b38753e3902390`
- **Governing plan:** [2.2 Frontier Plan](../2.2-frontier-plan.md#wave-5--maximum-accuracy-m-0060-aero-closure-full-us76-861000-km--multi-class-blind-cohorts-b40)

---

## Executive Decision & Scope Honesty

Wave 5 delivers the **US76 upper-atmosphere (`86–1000 km`) hydrostatic extension**, the **clean-room `M 0.0–6.0` aerothermal screening module**, and **formal audits of `jorgensen_cdc`, `M 2.5–5.0` SU2 SST runs, and `B25`/`B26`**, while **explicitly deferring** unvalidated aerodynamic retuning, second-order shock-expansion/modified-Newtonian nose/fin upgrades, and UI mounting of the thermal screening card. **`validationScope.ts` (`DEV_EMPIRICAL_MACH_MAX = 2.50`) and `expectedError.ts` remain unchanged.**

| Planned Wave 5 Item | Status | Provenance / Scope Disposition |
| --- | --- | --- |
| 1. `jorgensen_cdc` high-AoA crossflow audit | **Completed (no duplication added)** | Active in subsonic Rogers mode (`normal_force_subsonic.rs:584–605`; `aj = 0.0` in `!rogers`) and unconditional in supersonic (`normal_force_supersonic.rs:1275–1301`) |
| 2. US76 upper atmosphere (`86–1000 km`) + rarefied `> 100 km` defense-in-depth | **Implemented & tested in Rust/WASM** | `0–86 km` bit-identical; `86–1000 km` hydrostatic quadrature within `< 2.0%` (`86–500 km`) and `< 3.0%` (`500–1000 km`) vs NASA-TM-X-74335/PDAS including off-node mid-intervals; `> 100 km` ASL already flagged `Unsupported` at `six_dof.rs:3148` and additionally enforces `enveloped = false` |
| 3. Civil `M 0.0–6.0` aerothermal screening module (`src/aero/thermalScreening.ts`) | **Module implemented & unit-tested; UI card deferred** | `provenanceTier: 'engineering-model'`; strictly refuses `M > 6.0`; not yet wired into a production UI panel (preserves 12 audited `<ProvenancePill>` sites) |
| 4. Second-order shock-expansion / modified Newtonian nose/fin upgrades & `M 2.5–5.0` SST / `B25`/`B26` audit | **Audited; aerodynamic upgrades explicitly deferred** | No changes to `drag_supersonic.rs`, `drag_subsonic.rs`, or `friction.rs`; deferred pending unseen `M > 2.5`, steep-boattail, and LPR blind flights (`n >= 3` per class) |
| 5. Multi-season pre-sealed blind cohorts (`B40+`) | **Open (multi-season collection)** | Zero fabricated flights; `validationScope.ts` and `expectedError.ts` unchanged |
| 6. 3D ARCAS anisotropic prism-layer SU2 RANS (`M 0.80–2.00`) | **Deferred to external HPC node** | Verified local screening package (`scripts/cfd-qual/arcas_3d_phase4b_package.py`) awaits `>= 32 GiB` RAM / `3–6M`-cell prism meshing |

---

## 1. Audit of Existing `jorgensen_cdc` High-AoA Crossflow Terms

Both calibrated normal-force passes were audited directly:

- **Subsonic pass (`crates/astraea-core/src/calibrated/normal_force_subsonic.rs:524, 584–607, 622–627`):**
  Computes the Jorgensen crossflow drag coefficient `jorgensen_cdc(M·sin(α), Re·sin(α))` **conditionally when Rogers mode is enabled** (`if rogers { ... aj = az * ax * (cg / ce) * alpha.sin().powf(2.0); ... }`, with `az = 0.509 + 0.183 * log10(L / D)`). When `!rogers`, the branch explicitly sets `aj = 0.0` (standard Barrowman linear normal force without viscous crossflow).
- **Supersonic pass (`crates/astraea-core/src/calibrated/normal_force_supersonic.rs:16, 1275–1301`):**
  Imports `jorgensen_cdc` from `normal_force_subsonic` and applies the viscous crossflow normal-force aggregation **unconditionally** at both the queried incidence `α` and the `4°` reference incidence (`REF_ALPHA_RAD`).

**Conclusion:** High-AoA Jorgensen crossflow is already wired into the calibrated normal-force engine (Rogers-conditional subsonically, unconditional supersonically). Adding a separate crossflow term would duplicate the existing viscous crossflow contribution. No changes were made to `normal_force_subsonic.rs` or `normal_force_supersonic.rs`.

---

## 2. US Standard Atmosphere 1976 Upper-Atmosphere Extension (`0–1000 km`)

### Implementation & Error Bounds

- **File:** [`crates/astraea-core/src/calibrated/atmosphere.rs`](../../../crates/astraea-core/src/calibrated/atmosphere.rs)
- **Lower atmosphere (`0–86 km` geometric / `0–84.852 km` geopotential):** Preserved **bit-for-bit** via the existing 7-layer geopotential model (`us76_geopotential(geometric_to_geopotential(z))`). Negative and `NaN` altitudes clamp to sea level (`0 m`); altitudes above `1,000 km` clamp to the `1,000 km` state.
- **Upper atmosphere (`86–1000 km` geometric — approximate hydrostatic extension):**
  Replaces the previous isothermal stub above `86 km` with:
  1. The NASA-TM-X-74335 4-segment kinetic temperature profile `T(z)` (`86–91 km` isothermal `186.8673 K`, `91–110 km` elliptical arc to `240 K`, `110–120 km` linear `+12 K/km` to `360 K`, `120–1000 km` Bates exponential thermosphere asymptoting to `T_∞ = 1000 K`), smoothly blended over `86–91 km` across the `0.08 K` mesopause molecular-scale offset for strict `C0` continuity.
  2. Piecewise-linear NASA-TM-X-74335 Table I mean molecular weight `M(z)` (`28.9644 → 3.94 kg/kmol`, 23 altitude nodes including intermediate `105, 115, 140, 160, 175 km`).
  3. Composite Simpson hydrostatic integration of `d(ln P)/dz = -M(z) · g(z) / (R*_anchored · T(z))` from the exact `86 km` lower-atmosphere boundary (with `R*_anchored = US76_R * US76_M0` so `R_local(86 km) == US76_R` identically with zero sound-speed jump) and ideal-gas density `ρ(z) = P(z) / (R_local(z) · T(z))`.
- **Verified accuracy vs. NASA-TM-X-74335 / PDAS Table I (nodes + off-node mid-intervals):**
  - Pressure `P(z)` and density `ρ(z)` agree within **`< 2.0 %` across `86–500 km`** (including off-node mid-intervals such as `435 km`: `−1.41 %` density) and **`< 3.0 %` across `500–1000 km`** (`+2.64 %` density at off-node `745 km`; `−1.78 %` at `1000 km`, where NASA-TM-X-74335 integrates individual species number densities with thermal/eddy diffusion).
  - Satisfies the ideal-gas law `P = ρ · R_local · T` to `< 1e-12`, guarantees strict monotonic decrease of `P(z)` and `ρ(z)` across `86–1000 km`, and achieves strict `C0` continuity of `T`, `P`, `ρ`, and `a` across `86 km`.
- **Rarefied-flow Knudsen boundary (`> 100 km` ASL):**
  - `six_dof.rs:3148` already classifies `alt_asl > 100,000 m` as `StageValidity::Unsupported` (`86–100 km` as `Extrapolated`), producing `validity = "UNKNOWN"`.
  - Wave 5 adds `is_rarefied_knudsen_regime(z_m: f64)` (`!z_m.is_finite() || z_m > 100_000.0`, fail-safe on `NaN`) in `atmosphere.rs`, updates the stale isothermal continuation comment at `six_dof.rs:3146–3148`, enforces `enveloped = false` as defense-in-depth at `six_dof.rs:5406`, and updates the Verify provenance fallback strip to `US76 default fallback (0–1000 km; >100 km rarefied)` (`Verify.tsx:437`, clarifying that measured soundings/anchored profiles take precedence when supplied).

### Unit Test Verification

- `cargo test --manifest-path crates/astraea-core/Cargo.toml` passes (`331/331` lib tests), including:
  - `us76_upper_matches_nasa_tm_x_74335_and_pdas_nodes_including_off_node_altitudes` (11 altitudes from `86 km` to `1000 km` including `90, 110, 175 km`, plus `< 1e-12` ideal-gas consistency checks), and
  - `us76_geometric_is_strictly_c0_continuous_monotonic_and_clamps_bounds_cleanly` (`86 km` `T`/`P`/`ρ`/`a` continuity, `2 km`-step monotonicity sweep from `86` to `1000 km`, negative/`NaN`/`> 1000 km` clamping, and `NaN`/`Infinity` fail-safe `is_rarefied_knudsen_regime` checks).

---

## 3. Civil `M 0.0–6.0` Aerothermal Screening Module (`Engineering model`, UI Mounting Deferred)

- **Files:** [`src/aero/thermalScreening.ts`](../../../src/aero/thermalScreening.ts), [`src/aero/thermalScreening.test.ts`](../../../src/aero/thermalScreening.test.ts)
- **Clean-room formulation:**
  - Total stagnation temperature `T_0 = T_∞ · (1 + ((γ − 1)/2) · M²)` (`γ = 1.4`) and adiabatic-wall recovery temperature `T_aw = T_∞ · (1 + r · ((γ − 1)/2) · M²)` with `r = sqrt(Pr)` (laminar) and `r = Pr^(1/3)` (turbulent) using **`Pr = 0.72`** (`AIR_PRANDTL = 0.72`).
  - Stagnation-point convective heat flux via **Sutton–Graves (NASA TR R-376, 1971)** for Earth air: `q_dot_s = k_SG · sqrt(ρ / R_nose) · V³` with `k_SG = 1.7415e-4 kg^(1/2)/m` in SI (yielding `W/m²` when `ρ` is in `kg/m³`, `R_nose` in `m`, and `V` in `m/s`).
  - **Applicability caveat:** Sutton–Graves is a hypersonic detached-shock correlation (`M >= 3–4`); at lower Mach it is reported strictly as a screening proxy, not a calibrated subsonic/low-supersonic heat-transfer coefficient.
  - Screens five representative airframe structural material ceilings (`STRUCTURAL_MATERIAL_LIMITS`):
    1. `g10-epoxy`: Standard G10 / laminating epoxy (`393.15 K` / `120 °C`)
    2. `high-tg-carbon`: High-Tg carbon / epoxy (`453.15 K` / `180 °C`)
    3. `aluminum-6061`: Aluminum 6061-T6 (`523.15 K` / `250 °C`)
    4. `phenolic-ablative`: Phenolic / thermal-barrier composite (`573.15 K` / `300 °C`)
    5. `stainless-304`: Stainless steel 304 (`1073.15 K` / `800 °C`)
    Reporting both body/fin wall recovery margin (`marginK = maxServiceTempK - turbulentRecoveryTempK`) and nose-tip/leading-edge stagnation margin (`stagnationMarginK = maxServiceTempK - stagnationTempK`).
- **Guardrails & status:**
  - Strictly enforces civil scope (`M <= 6.0`; throws `RangeError` for `M > 6.0`, negative/non-finite inputs, non-positive radius/density/temperature/sound speed, or overflowed `density / noseTipRadiusM`).
  - Returns `provenanceTier: 'engineering-model'` and `disclaimer: AERO_THERMAL_DISCLAIMER`.
  - **Explicit deferral:** Shipped as a standalone, unit-tested TypeScript module with **no production UI caller yet** (preserving the 12 audited `<ProvenancePill>` sites in `provenanceAudit.test.ts` and the `< 10 KiB` landing bundle). Surfacing it in Aero/Verify is deferred to a follow-up UI slice.

---

## 4. Reconciliation of `M 2.5–5.0` SU2 SST Runs, Shock-Expansion/Newtonian Deferral & `B25` / `B26`

### High-Mach Supersonic (`M 2.5–5.0`)

Re-examining the 24-run viscous Menter SST SU2 dataset from [`docs/internal/2.1-validation/wave4-su2-rans-frontier.md`](../2.1-validation/wave4-su2-rans-frontier.md):

- **Base drag (`drag_supersonic.rs:61–65`):** On the 3-level grid study (`vk_cyl_ld10 @ M = 4.00`, `d_sting/D = 0.25`), SU2 base drag converges monotonically (`0.03800 → 0.04944 → 0.05522`, `p = 0.984`, `GCI_fine = 13.39 %`) to a Richardson-extrapolated value of **`0.06114`**, within **`+1.99 %`** of Astraea's shipped annulus polynomial (`0.06235`).
- **Compressible skin friction (`friction.rs`):** Smooth forced-turbulent `Cf_inc / (1 + 0.144 M²)^0.65` sits `−2.68 %` to `−5.64 %` below adiabatic SST at `M = 2.5–3.0` and `−8.48 %` to `−15.24 %` below SST at `M = 4.0–5.0`. Pairing SU2 wave drag with Astraea's smooth friction + base polynomial leaves medium-grid hybrid totals `+1.91 %` to `+6.73 %` above SU2 (`+1.91 %` to `+6.14 %` at `M = 3.0–5.0`).
- **Explicit deferral of planned analytical wave-drag upgrades:** While `drag_supersonic.rs:53–120` already contains `isentropic_cp` and shape-specific nose wave fits, the planned Wave 5 second-order shock-expansion and modified-Newtonian nose/fin bluntness upgrades (`2.2-frontier-plan.md:153`) were **not implemented in this wave** and are explicitly deferred alongside any `friction.rs` retuning until unseen `M > 2.5` blind flights (`n >= 3`) exist to validate them against non-development data.

### Low-Re LPR (`B26`) & Steep Subsonic Boattail (`B25`)

- **`B25-PSP-DarkMatter3` (`L/ΔD = 0.96`, `27.5°` boattail, `+19.35 %` on unified replay):** `2.1` Wave 4 SST runs showed SU2 total afterbody drag (`boattail + base`) `+0.0280` medium / `+0.0310` fine higher than Astraea at `M = 0.87` for `L/ΔD = 0.963`, while intermediate slopes (`L/ΔD = 2.0–3.0`) at `M = 0.60–0.80` sit near or below Astraea. `drag_subsonic.rs` was not retuned on a single exposed vehicle.
- **`B26-GreenEggs` (Estes C11-5, `−17.06 %`):** Remains outside the composite-HPR validation envelope pending unseen LPR blind cohorts (`n >= 3`).

---

## 5. Multi-Season Blind Cohorts (`B40+`) & Optional 3D ARCAS HPC Runs

- **Blind cohorts (`B40+`):** Zero synthetic or fabricated flights were created. `B28` (liquid + freeform fins, `−1.98 %` / `−0.36 %`) remains historical evidence (`n = 1 < 3`). **`src/console/data/validationScope.ts` (`DEV_EMPIRICAL_MACH_MAX = 2.50`) and `src/console/data/expectedError.ts` remain unchanged.**
- **3D Finned ARCAS anisotropic prism-layer SU2 RANS (`M 0.80–2.00`):** [`scripts/cfd-qual/arcas_3d_phase4b_package.py`](../../../scripts/cfd-qual/arcas_3d_phase4b_package.py) remains ready for external HPC execution (`>= 32 GiB` RAM, `3–6M` cells, `y+ <= 1` prism layers).
