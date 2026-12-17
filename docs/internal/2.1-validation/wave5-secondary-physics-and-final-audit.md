# Wave 5 — Secondary Physics & Propulsion Cross-Checks + Final UI Provenance Audit (Waves 1–5 Consolidation)

**Date:** 2026-12-16  
**Branch:** `t3/validation-wave5-cea-secondary-audit`  
**Unified 2.1 WASM binary:** `src/engine/astraea_engine.wasm`  
**Exact WASM SHA-256:** `6471daa4c93170368a867755bbe5fd8ae86ee7f5d16b4e3bb3499bfc6b43a1ee`  
**Waves 1–5 PR Trail (strict merge order #107 → #108 → #110 → #111 → Wave 5):**
- Wave 1 (Unified 2.1 corpus, standard-day band, 1-flight calibration): [PR #107](https://github.com/akhan157/astraea/pull/107) — **Merged**
- Wave 2 (Phase-specific recovery descent & GPS/Monte Carlo): [PR #108](https://github.com/akhan157/astraea/pull/108) — **Merged**
- Wave 3 (`B28–B31` pre-sealed blind cohorts, RocketPy retro, `B26` LPR, `staging.ts` fix): [PR #110](https://github.com/akhan157/astraea/pull/110)
- Wave 4 (Phase 4b viscous SST SU2 RANS frontier + 3D ARCAS package): [PR #111](https://github.com/akhan157/astraea/pull/111)
- Wave 5 (NASA CEA2 16/27 frozen-exit expansion, BATES/6-DOF/TN-4197 checks, exhaustive 10-pill UI audit): this PR

---

## 1. Wave 5 Secondary Physics & Propulsion Cross-Checks

### 1.1 NASA CEA2 Frozen-Exit Corpus Expansion (`3/14 → 16/27` Full 3-Station Fixtures)
- **Root cause of the prior 3/14 frozen-exit coverage:** Official NASA-Glenn `FCEA2` (May 21, 2004) halts a frozen expansion whenever static temperature falls below a chamber condensed species' `thermo.lib` melting range (e.g., `K2CO3(L) < 1174 K` on sea-level sugar propellants, `Al2O3(L) < 2327 K` on sea-level aluminized APCP, `MgO = 3100 K` on `AP/Mg/HTPB`).
- **Expansion (`scripts/expand-cea-corpus.py` → `scripts/cea-propellant-corpus.json`):** Preserved all 14 original `RocketCEA / CEA2 (Glenn, 2002)` cases verbatim and appended 13 additional full 3-station (chamber + throat + exit) frozen-expansion cases run on compiled official NASA-Glenn `FCEA2` (`sha256: 6c4adfab…`, `thermo.lib sha256: bd29483a…`) spanning gas-phase oxidizer/fuel ratios (`AP/HTPB`, `AN/HTPB`, `KP/HTPB`) and moderate expansion ratios (`Ae/At = 2–3`) staying above condensed-phase melt limits on `KNSB`, `KNDX`, `KNSU`, `APCP`, and `AP/Al/HTPB/Fe2O3`. Total corpus: **`27` cases (`27/27` 3-station equilibrium; `16/27` full 3-station frozen exit + `10` chamber/throat + `1` chamber-only `AP/Mg/HTPB`)**.
- **Measured verification (`crates/astraea-core/src/propellant.rs`, `cea_propellant_corpus_within_bands`):**
  - Enforced test bands remain `5e-4` (`0.05 %`) on `T`, `c*`, `Cf`, `Isp`, `Ivac` (`2e-3` on `P`, `son`, `Ae/At`; `1e-3` eq / `5e-3` frozen on `γ`).
  - **Measured max deviations** across all 27 cases:
    - Equilibrium (27/27 3-station): `T 5.05e-6`, `P 4.93e-5`, `M 1.93e-5`, `γ 4.93e-5`, `c* 5.12e-5`, `Cf 3.88e-5`, `Isp 3.24e-5`, `Ivac 2.33e-5`, `Ae/At 3.42e-5`
    - Frozen (16 full 3-station + 10 chamber/throat + 1 chamber-only): `T 8.80e-6`, `P 4.93e-5`, `M 1.85e-5`, `c* 3.74e-5`, `Cf 2.82e-5`, `Isp 4.05e-5`, `Ivac 2.38e-5`, `Ae/At 6.61e-6` (`<= 0.005 %` measured; `γ 2.11e-3` / `son 8.63e-4` on chamber-pinned `AP/Mg/HTPB`).
  - Only `#[cfg(test)]` assertions changed in `propellant.rs`; production WASM binary `6471daa4…` is byte-identical.

### 1.2 Coupled Saint-Robert BATES Static-Fire Cross-Check (`src/propulsion/batesStaticFireCrossCheck.test.ts`)
Cross-checked `simulateCoupledBates` (`src/propulsion/grainRegression.ts`) against Richard Nakka's published 4-grain Kappa SRM hardware (`OD = 55.9 mm`, `core = 19.05 mm`, `L = 101.6 mm`, `throat = 12.7 mm`, `Ae/At = 11:1`, uninhibited ends):
- **Nakka `Kappa-DX` (`KDX-002`, using `COUPLED_BATES_PRESETS.kndx`):** predicted **`1,926.1 N·s`** (`−3.7 %` vs `~2,000 N·s` **design target**), **`127.7 s`** delivered Isp (`−6.8 %` vs `137 s` **measured**), burn time `2.64 s`, progressivity `1.203`, mass conservation error **`0.0010 %`** (enforced test bounds `1,850–2,050 N·s`, `122–140 s`, `< 0.05 %` mass error).
- **Nakka `Kappa-SB` (`KSB-002`, using Nakka's published KNSB 0.81–3.79 MPa burn-rate law `a = 5.13 mm/(s·MPa^0.222), n = 0.222`, `c* = 885 m/s`, `γ = 1.136`):** predicted **`1,807.4 N·s`** (`−0.75 %` vs `1,821 N·s` **measured**), **`119.8 s`** delivered Isp (`−4.2 %` vs `125.0 s` **measured**), mass conservation error **`< 0.002 %`** (enforced test bounds `1,720–1,920 N·s`, `115–130 s`). Note: `COUPLED_BATES_PRESETS.kndx` in `grainRegression.ts` currently shares the `5.13 / 0.222` default constants.
- **54 mm 3-grain APCP:** exact point-by-point agreement with analytical `coupledChamberPressure` and verified Summerfield flow-separation flag (`false` at `Ae/At = 8`, `true` at `Ae/At = 40`). `BatesPanel` remains **`Labs`** with its mandatory static-test warning intact.

### 1.3 6-DOF Live WASM Stability & Rotational Regression Check (`src/validation/sixDofDampingCrossCheck.test.ts`)
Exercised Track 1 (`component-dry-motor-inertia/2.0.0` + `component-aero-jet-rate-couple/2.0.0`) live on the shipped WASM binary (`PRESET_ESTES_ALPHA` + `Estes C6`, `totalCNa = 24.32`, `CP = 0.4061 m`, `CG = 0.2871 m`):
- Verified `stabilityOf` component-breakdown consistency (`sum(C_Ni * (x_cp_i - x_cg)) == totalCNa * (cp - cg)` to `1e-5`) and live 6-DOF calm (`325.0 m`) vs `4 m/s` crosswind (`309.6 m`) weathercocking (`−15.4 m`) with smooth rail-exit AoA settling (`24.00° → 1.83° → 0.06°`, combining airspeed rise, weathercock turn, and pitch-yaw damping). Empirical flight damping-ratio validation remains 2.2+.
- **Wave 5 engineering finding (tracked for 2.2+):** Testing `1.5°` canted fins on Estes Alpha surfaced that `crates/astraea-core/src/six_dof.rs:2937–2938` uses a simplified body-radius roll-driving torque `q * S * r_body * sin(δ) * 4` (omitting fin area, span, and fin lift slope), yielding steady peak spin `~2.07 rad/s` vs a fin-helix estimate of `~60–70 rad/s` (~30× low). The test is therefore scoped strictly as a numerical boundedness/separation regression guard rather than physical roll validation, and the torque upgrade is logged for 2.2+.

### 1.4 Fin Flutter Primary-Source Parameter Check (`src/aero/finFlutterCrossCheck.test.ts`)
Appended primary-source Martin (1958) NACA TN-4197 p. 7 (Figs. 3 & 4) consistency checks alongside the existing `< 0.5 %` cantilever torsional divergence and Apogee PoF #291 checks:
- **Fig. 4 stiffness parameter check (`AR = 2, t/c = 4 %, λ = 1`, sea level):** Astraea's Eq. (18) implies `2 * G_psi / M_f^2 = 1.228 × 10^6 psi`, matching Martin's explicitly printed Fig. 4 reading `X = 1.25 × 10^6 psi` within **`−1.76 %`**, with monotonic material ordering `Mg < Al < Steel`.
- **Titanium constant-margin locus consistency (`G = 44 GPa, λ = 1`, Fig. 4 ordinate `0.8`):** Martin's three hand-read points `(AR = 1, t/c = 2.5 %)`, `(AR = 2, t/c = 4.5 %)`, `(AR = 3, t/c = 6.5 %)` yield flutter speeds within **`±3.5 %`** of one another across a 3× aspect-ratio span.

---

## 2. Final Exhaustive 10-Pill UI Provenance & Safety Disclosure Audit (Waves 1–5)

Enforced by [`src/console/kit/provenanceAudit.test.ts`](../../../src/console/kit/provenanceAudit.test.ts), which walks every non-test `.tsx` file under `src/console/` (with comments stripped) and asserts the **exact count (10)**, exact file-by-file prop inventory, and active (uncommented) hardware-test warnings so no unreviewed `tier="benchmarked"` pill or commented-out disclosure can slip in:

| # | UI Surface (`file:line`) | Before (pre-Wave 1) | After (Waves 1–5) | Governing Evidence on WASM `6471daa4…` |
|---:|---|---|---|---|
| 1 | Flight header (`Flight.tsx:210`) | `Benchmarked` (temp-provided only; blank temp downgraded) | **`Benchmarked` (measured temp AND standard-day blank temp)** / `Engineering model` outside scope | Wave 1: 61-flight / 26-airframe unified corpus (`86.2 %` LOAO standard-day coverage); 9/9 selected `B15–B27` within `±10 %`; all out-of-scope guards (`M ≤ 2.50`, single-stage, no airbrake/cluster/calibration) preserved. |
| 2 | Aero drag header (`Aero.tsx:115`) | `Benchmarked` (built-up) / `Engineering model` (legacy) | **`Benchmarked` (built-up) / `Engineering model` (legacy)** | Track 4: all 4 ARCAS CA bands `< 15 %` (short transonic `13.85 %`, combined `11.51 %`), 1,386/1,386 TS/Rust parity. Wave 4: 24-run viscous SST screening frontier published without premature retuning. |
| 3 | Aero stability (`Aero.tsx:250`) | `Engineering model` | **`Engineering model`** (unchanged) | Track 4: 19-point ARCAS CP MAE `5.31 → 3.61 pp`; Wave 4: 16-case 3D ARCAS screening package dryrun-verified for HPC. |
| 4 | Aero fin flutter (`Aero.tsx:365`) | `Engineering model` | **`Engineering model`** (unchanged) | Track 2 + Wave 5: `< 0.5 %` cantilever torsional divergence + Apogee PoF #291 + NACA TN-4197 p. 7 `X = 1.25e6 psi` (`−1.76 %`) & Ti locus consistency. |
| 5 | Landing dispersion (`Flight.tsx:619`) | `Engineering model` | **`Engineering model`** (unchanged) | Wave 2: 8 complete GPS tracks + NOAA/IEM RAOB soundings (`880 m` median error, `0/8` recommended R90 containment). |
| 6 | Recovery stage (`Recovery.tsx:34`) | `Engineering model` | **`Engineering model`** (unchanged) | Wave 2: 42 clean touchdowns `1.05 m/s` MAE (`0.70 m/s` small single-deploy), but drogues `+6.08 m/s` fast and collegiate mains `−1.51 m/s` slow; fixed `.ork` `<overridecg>` `deployRole` loss. |
| 7 | Separation charge (`RecoveryCard.tsx:343`) | `Engineering model` | **`Engineering model`** (unchanged) | 4F BP sizing (`R = 119.2`, `1837 K`, +20 %, 2× shear); mandatory ground-test warning preserved at `RecoveryCard.tsx:389`. |
| 8 | Drag calibration (`CalibrationCard.tsx:358`) | `Engineering model` | **`Engineering model`** (unchanged) | Wave 1: experimental 1-flight transfer improved 2/6 airframes (`minidx3-mod`, `top-shot`) but degraded 4/6; UI fits legacy only. |
| 9 | Verify verdict (`Verify.tsx:324`) | `Engineering model` | **`Engineering model`** (unchanged) | Deterministic fail-closed competition rulesets; never approves a flight. |
| 10 | BATES grain & Propellant Studio (`BatesPanel.tsx:157`, `Motor.tsx:288`) | `Labs` | **`Labs`** (unchanged) | Wave 5: NASA CEA2 `16/27` full 3-station frozen exit (measured `<= 0.005 %`, enforced `0.05 %`); Nakka `KDX-002` (`−3.7 %` vs design / `−6.8 %` meas Isp) & `KSB-002` (`−0.75 %` / `−4.2 %` meas); mandatory static-test warning preserved at `BatesPanel.tsx:330`. |
