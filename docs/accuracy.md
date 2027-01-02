# How accurate is Astraea?

<!-- evidence:claim:start (generated from src/evidence/records/collegiate-b15-b27.v1.json; run pnpm evidence:sync, do not edit by hand) -->
Astraea default built-up model: the 61-flight development corpus (26 airframes) yields a split-conformal 90% apogee interval of −15.6% / +13.4% with site temperature set and −15.0% / +14.2% on standard day. Leaving each airframe out, it covered 85.4% and 86.2% of flights weighted by airframe, but only 70.5% and 72.1% of individual flights. 19 of 23 published R40 flights were within ±10% (6.8% mean |error|, development data). Blind cohorts B15–B27 (13 vehicles, subset chosen after post-unseal audits): 9 selected composite-motor collegiate/HPR vehicles were within ±10% on audited readings (mean error +2.41% to +2.51% depending on the B20 and B22 reading; 9 of 9 inside the 90% interval), including 6 of 6 at Mach 0.93–1.79 within ±7.6%. Counting the B25 DM3 miss (+27.7% blind, +19.0% after the 1.0 fix), 9 of 10 were within ±10%. B17 and B21 have disputed comparability and B26 (low-power, −17.3%) is out of scope. The original frozen scorers failed B15–B22 and B23–B26 and passed B27; predictions used three engine builds, none the 1.0.0 release binary. Not a prospective pass rate. Subsequent pre-sealed cohorts: B28 (liquid + strip-integrated freeform fins, Mach 0.69) passed at −1.98% (−0.36% smooth baro); B32–B38 placed 2 of 5 as-registered launched flights inside the 90% interval (4 of 4 in the post-unseal amended B32 hardware stratum; 6 of 6 motor-matched, median |error| 6.70%) and kept Recovery, Monte Carlo/KDE, drag calibration, and Mach > 2.5 on HOLD as Engineering model. Unsupported shapes use legacy drag, which lacks a clean blind comparison. Engineering design tool — not flight approval.
<!-- evidence:claim:end -->

The development figures come from flights the model was chosen on. Shapes it cannot model use legacy drag; on freeform fins, Astraea 2.1+ replaced legacy fallback with strip-integrated built-up drag (`8.8 %` MAPE across 10 `Estes Emerald Streak` flights, down from ~26 % low on legacy drag).

## Finalized validation & provenance status (current unified binary `df9e9dce…`)

Every calculation in Astraea maps to one of three honest UI provenance tiers — **`Benchmarked`**, **`Engineering model`**, or **`Labs`** — enforced across **14** production `<ProvenancePill />` call sites by [`src/console/kit/provenanceAudit.test.ts`](../src/console/kit/provenanceAudit.test.ts). Full closeout record: [`docs/internal/2.4-validation/finalized-validation-closeout.md`](internal/2.4-validation/finalized-validation-closeout.md).

| Stage / surface | Tier | Scope & current evidence on unified WASM `df9e9dce…` | What future data is required to promote |
| --- | --- | --- | --- |
| **Flight (ascent apogee)** | **Dynamic** (`Benchmarked` in scope, else `Engineering model`) | Single-stage composite-motor flights `M ≤ 2.50` (`blind M ≤ 1.79`), built-up drag, within corpus apogee range. 61-flight living corpus (`df9e9dce…`): **−15.6 % / +13.4 %** 90 % interval with site temp (**85.4 %** airframe-weighted LOAO), **−15.0 % / +14.2 %** standard day (**86.2 %** LOAO); `19/23` R40 flights within ±10 % (`6.8 %` mean `|error|`). | Gate 3 (`n ≥ 3` fresh qualifying blind vehicles per class) to widen scope to freeform fins (`1/3`), two-stage, airbrakes, steep boattails, LPR, or `M > 2.5`. |
| **Aero (built-up drag & CP)** | **Dynamic** (`Benchmarked` in scope, else `Engineering model`) | RANS-calibrated built-up drag (`M ≤ 2.50`); all 4 ARCAS wind-tunnel non-base CA bands `< 15 %` (`13.85 %` short transonic, `12.97 %` long transonic); 19-pt ARCAS CP MAE `3.61 pp` (`M 0.60–3.96`). Legacy drag fallback downgrades automatically to `Engineering model`. | Base-free supersonic wind-tunnel axial-force data (`M ≥ 1.5`) and 3D prism-layer RANS for transonic aft CP (`M 1.0–1.2`). |
| **Aero → Thermal (`M 0–6`) & Max-Q Structures** | **`Engineering model`** | Steady-state stagnation/recovery heating + Sutton–Graves screening (`M ≤ 6.0`, fail-closed above `M 6.0`) and cantilever bending + NASA SP-8007 eq. 25 buckling. | Instrumented thermal/strain flight data for empirical benchmarking. |
| **Recovery & 4F BP charge sizing** | **`Engineering model`** | 56-row recovery audit (`−0.35 m/s` DD drogue bias, `4.79 m/s` MAE; Gate 1 held-out split `−2.59 m/s` bias / `5.17 m/s` MAE on DD drogue, `−0.84 m/s` / `2.51 m/s` on collegiate main); canopy basis converter wired (`canopyPresets.ts`). Mandatory ground-test warning active on BP sizing. | Gate 1: pass all strata simultaneously on held-out airframes + fresh blind hardware-event-aligned DD flights. |
| **Monte Carlo & 3D Recovery Map (KDE)** | **`Engineering model`** | Silverman 2D KDE over `supportedNominalTerminal` runs with rejection diagnostics and vector-wind spreads; dev GPS (`n = 8`): `4/8` (`50 %`) KDE 90 % hits; `B32–B38` retrospective archived-forecast GPS (`n = 2` novel): `2/2` HIT (80 % one-sided LCB `44.7 % < 75 %`, sharpness `1.28× > 0.50×`). | Gate 0: prospective `T − 3 h` forecast-led launches (`n ≥ 10` pilot → `n ≥ 20` confirmation, LCB ≥ 75 % / 80 %, matched sharpness `≤ 0.50×`). |
| **Evidence → 1-Flight Drag Calibration (`cal-e1`)** | **`Engineering model`** | Blocking transonic (`M ≥ 0.80`), pad-elevation (`> 150 m`), and calibrated-apogee screens. On HEAD `df9e9dce…` (6 DOFPro airframes): `altitude-derivative` `2/6` eligible (`66.7 %` abstention, `20.80 → 9.98 %` MAE), `energy-integral` `3/6` (`50.0 %`, `+8.60 pp` worst regression), `velocity-integral` `3/6` (`50.0 %`, `+9.61 pp` worst regression). | Gate 2: `≥ 6` multi-flight subsonic airframes with `≤ 25 %` abstention, `≥ 2.0 pp` MAE improvement, and `≤ 2.0 pp` worst-case regression. |
| **Verify (Rulesets & Readiness Packet)** | **`Engineering model`** | Cited competition rulesets, per-section landing energy, margin sensitivity screen, and CSP-hardened PDR/FRR & Flight Readiness Packets carrying live engine SHA-256 and provenance tier. | Design review & range-safety aid; never flight approval. |
| **Motor → Labs (3D/mixed grains, `.ric`, CEA, SRAD 6-DOF bridge)** | **`Labs`** | NASA CEA2 `27`-case corpus (`16/27` full 3-station frozen exit, `≤ 0.005 %`), coupled Saint-Robert BATES / 3D grains, `.ric` import, and SRAD 6-DOF bridge with mandatory static-test warning. | Static-fire test validation per motor hardware; remains `Labs`. |

### Living 61-flight corpus on current HEAD WASM (`df9e9dceb517ad1a…`)

Re-scored directly on `src/engine/astraea_engine.wasm` (`df9e9dceb517ad1ac9b1a8e565a763251af0e42b79f6d643ba23e52fb6e53d17`, preserving `.ork` custom material densities and descent-rate landing checks from PRs `#132` and `#135`):

- **With site temperature set:** subsonic MAE **7.79 %** (14 airframes / 40 flights), transonic MAE **6.84 %** (8 / 14), supersonic MAE **9.93 %** (6 / 7); split-conformal 90 % interval **−15.6 % / +13.4 %** (`q50 = +2.0 %`), leave-one-airframe-out coverage **85.4 %** airframe-weighted and **70.5 %** individual-flight; R40 published flights `19/23` within `±10 %` (`6.8 %` mean `|error|`).
- **Standard day (blank site temperature):** subsonic MAE **8.03 %** (13 / 39), transonic MAE **6.49 %** (9 / 15), supersonic MAE **8.89 %** (6 / 7); split-conformal 90 % interval **−15.0 % / +14.2 %** (`q50 = −0.2 %`), LOAO coverage **86.2 %** airframe-weighted and **72.1 %** individual-flight.
- **Drift vs. v2.2.0 (`a7f44c6e…`):** `≤ 0.016 pp` on regime MAEs (`≤ 0.004 pp` on 90 % quantiles; identical LOAO coverage fractions).

### Pre-registered blind cohort `B32–B38` (December 2026, WASM `a7f44c6e…`)

Pre-registered (`ae2f93d9…`, commit `82b1e57`) and frozen (`eed3dbbf…`, commit `bb9e878`) prior to unsealing, with all frozen commits preserved untouched. Full audit: [`docs/internal/2.2-validation/B32-B38-BLIND-REPORT.md`](internal/2.2-validation/B32-B38-BLIND-REPORT.md).

- **Audit reclassifications disclosed up front:** `B37` matched `B6` (OSU Nomad) byte-for-byte by SHA-256 and was reclassified as historical overlap (excluded from novel aggregates); pre-registered `B32a/b/c` CSVs proved to be OpenRocket simulation exports and were disqualified from primary hardware tables (real Blue Raven companion ZIPs `B32a-hw`..`B32c-hw2` scored in a separate post-unseal amended stratum); frozen `bb9e878` dual-deploy predictions used a `250 m` fallback before `.ork` deploy-altitude retention shipped in PR `#127`.
- **Gate dispositions (all 4 Gates on HOLD — zero unauthorized promotions):**
  - **Gate 3 (Blind Apogee):** As-registered novel launched flights (`n = 5`, excluding 0-launch pad standby `B35b`): **2/5** inside 90 % PI (`B33` `−14.28 %`, `B34` `+2.28 %`; `B35a`/`B36`/`B38` showed motor/ACS/chute mismatches), median `|err|` **33.49 %**. Post-unseal amended `B32` Blue Raven hardware (`n = 4`, 1 airframe): **4/4** in 90 % PI, median `|err|` **6.70 %** (`−8.93 %`, `−4.16 %`, `−10.19 %`, `−4.48 %`). Exploratory motor-matched novel subset (`n = 6`, 3 airframes): **6/6** in 90 % PI, median `|err|` **6.70 %**. `validationScope.ts` unchanged (`M ≤ 2.50`).
  - **Gate 0 (Retrospective archived-forecast GPS):** Novel landed tracks (`B33` isolated `TkSpjutWea`, `B34`): **2/2 HIT** on Circular R90 and KDE `1.0×`/`1.5×` 90 % (median miss `198.8 m`), but retrospective weather, `n = 2`, 80 % LCB `44.7 % < 75 %`, and same-run sharpness `1.28× > 0.50×` → **HOLD** (`Engineering model`).
  - **Gate 1 (Hardware-event-aligned recovery descent):** Prereg novel DD (`n = 2`): main MAE `0.79 m/s`, drogue MAE `11.58 m/s`; amended `B32` DD (`n = 4`): main MAE `0.41 m/s`, drogue MAE `1.58 m/s`; single-deploy `B36` reefed/ballistic anomaly `−14.27 m/s` → **HOLD** (`Engineering model`).
  - **Gate 2 (`cal-e1` drag calibration):** `0/0` valid prereg novel pairs; amended `B32a-hw` (M `0.865`) abstained cleanly on transonic guard, while exploratory subsonic `B32c-hw1` passed all screens yet regressed held-out MAE `+11.10 pp` → **HOLD** (`Engineering model`).

## Calibrated prediction interval & historical unified 2.1/2.2 binary records (December 2026)

Every in-range single-stage flight shows a 90 % apogee interval computed on the
single shipped Astraea 2.1 WASM binary (`6471daa4c9317036`): split-conformal
calibration on the signed errors of 61 measured flights (26 airframes), each
airframe weighted equally.

- **With site temperature set:** residual 5 % / 95 % is −15.6 % / +13.4 %;
  leave-one-airframe-out coverage is **85.4 %** airframe-weighted and 70.5 %
  individual-flight (per-regime MAE: subsonic 7.8 %, transonic 6.8 %,
  supersonic 9.9 %).
- **Standard day (blank site temperature):** residual 5 % / 95 % is −15.0 % /
  +14.2 %; leave-one-airframe-out coverage is **86.2 %** airframe-weighted and
  72.1 % individual-flight (per-regime MAE: subsonic 8.0 %, transonic 6.5 %,
  supersonic 8.9 %). Because standard-day performance is directly benchmarked on
  all 61 flights (using ISA temperature at each flight's launch elevation),
  omitting site temperature uses this measured standard-day band rather than
  downgrading the run to `Engineering model`. Teams launching above sea level
  should still enter launch-site elevation for accurate standard-day air density.
- **Freeform fins (2.1 Track 3):** strip-integrated built-up drag replaced legacy
  fallback on freeform fins; `Estes Emerald Streak` (10 development flights)
  dropped from ~26 % low to **8.8 % MAPE** (7/10 within ±10 %).
- **Unified 2.1 replay of `B1–B27` (non-blind):** replaying archived inputs on
  `6471daa4c9317036` kept all 9/9 selected `B15–B27` vehicles within ±10 %
  (mean error +1.95 % to +2.06 %, max |error| 9.38 %; 6/6 at Mach 0.93–1.79
  within ±7.42 %) and cut `B14-EPFL-Wildhorn` (Mach 1.54 boattail) error from
  −21.1 % to −8.8 %. Original frozen `B1–B27` records remain untouched.
- **1-flight coast drag calibration (experimental out-of-sample transfer benchmark, 6 DOFPro airframes):**
  the shipped `CalibrationCard` fits legacy drag only and invalidates on motor/input changes; an experimental transfer benchmark fitting Flight 1 and predicting unseen Flights 2..N (including motor changes) showed strong reduction on high-bias subsonic airframes (`minidx3-mod`: legacy 39.2 % → 18.2 %, built-up 35.1 % → 16.3 % across 10 unseen flights; `top-shot`: legacy 3.9 % → 3.4 %, built-up 6.5 % → 3.7 % across 5 unseen flights), while transonic baro shocks, MS5 glitches, and low-speed quantization degraded or refused fits on 4 of 6 airframes (airframe-weighted legacy 15.1 % → 20.5 %, built-up 18.0 % → 20.8 %); calibration therefore remains `Engineering model`.
  Full Wave 1 record: `docs/internal/2.1-validation/wave1-unified-corpus.md`.
- **Phase-specific recovery descent & GPS landing drift / Monte Carlo (Wave 2, same binary `6471daa4c9317036`):**
  an OpenRocket import bug that dropped `deployRole` on parachutes carrying `<overridecg>` (swapping main and drogue on `ClassAdventurer`) was fixed with exact bit-for-bit Wave 1 apogee parity across all 33 programme rows. Across 42 clean flights (13 airframes), combined vertical touchdown MAE was **1.05 m/s** (`16.8 %`, bias `+0.11 m/s`, 30/42 within ±20 %), with clean small single-deploy nylon/plastic chutes at **0.70 m/s** MAE (`+0.65 m/s` conservative fast bias, 25 flights / 4 airframes). However, dual-deploy **drogues** ran systematically fast (**+6.08 m/s** bias, `8.00 m/s` / `40.9 %` MAE across 17 flights / 10 airframes), while large collegiate dual-deploy **mains** (`B1`, `B3`, `B4`, `B9`, `B24`) ran slow (**−1.51 m/s** bias, `2.49 m/s` MAE across 12 flights / 8 airframes; dual-deploy touchdown `−1.56 m/s`, `2.03 m/s` MAE across 11 flights / 7 airframes). Against 8 complete launch-to-touchdown GPS tracks (6 airframes, 6 US launch sites; `DDVulcanite-J270` excluded fail-closed after ending airborne at `91.7 m` AGL) paired with NOAA/IEM RAOB upper-air wind profiles (`N = 100` runs/ensemble), nominal median vector error was **880 m** (bearing error `5°–10°` when synoptic flow aligned, `94°` median across `140–260 km` RAOB separation); default sigmas achieved **0/7 evaluable** (1 withheld) and recommended engineering sigmas achieved **0/8** 90 % ring containment (`2/8` R99; widened synoptic sigmas `1/8` R90, `5/8` R99, with some ensembles reflecting filtered `supportedNominalTerminal` subsets). Both `Recovery` and `Monte Carlo` therefore remain **`Engineering model`**.
  Full Wave 2 record: `docs/internal/2.1-validation/wave2-recovery-gps.md`.
- **Multi-class validation (`B28–B31` pre-sealed blind + retrospective RocketPy + `B26` LPR diagnosis, Wave 3, same binary `6471daa4c9317036`):**
  - **Pre-sealed blind `B28–B31`** (frozen commits `809a82d` and `e9a8830` prior to unsealing, custody verified; `B31` motor `.eng` supplement in `B31-PROVENANCE-SUPPLEMENT.json`): **`B28-SpaceTeam-uHoubolt`** (EuRoC 2022 liquid Ethanol/N2O `Amalia 8s` + Track 3 boattail-mounted freeform fins, `M 0.69`) **passed blind** at **`−1.98 %`** verbatim (`2,165.5 m` vs `2,209.2 m`) and **`−0.36 %`** against the smooth pre-ejection baro apogee (`2,173.4 m`; raw GPS peak `2,248.0 m`, `−3.67 %`). Four additional pre-sealed candidates were excluded transparently on audit: `B29-EPFL-Hermes2` (no ascent in pressure log, `0.34 m` AGL 0.5 s median), `B30a-UNHSEDS-Aether3` (OpenRocket simulation export, not flight telemetry), `B30b-UNHSEDS-Aether4` (TeleMetrum single-burn flight, peak `76.28 m/s`, no Stage 2 ignition), and `B31-Procyon-Relapse` (Blue Raven Nov 2024 single-burn flight, peak `659.6 m/s`, vs Jan 2026 two-stage `L1553+L1081` design). Preparing `B31` triggered a fix in `src/application/staging.ts` (`tubeOf` now honors explicit upstream `isMotorMount` body tubes rather than forcing the motor into a short aft fin-can sleeve).
  - **Retrospective RocketPy benchmark (exposed corpus, NOT blind; constant surface-wind approximation vs notebook reanalysis):** hybrid `Halcyon` (`burn_time = 5.0 s`, **`+3.00 %`**, `M 0.84`); liquid + Track 3 freeform fins `Hedy` (`burn_time = 7.825 s`, `8.14 kg` propellant, **`−1.21 %`**, `M 1.13`); aft-boattail HPR `NDRT_2020` (`203 mm` body + `203 → 155 mm` `0.127 m` aft boattail `L/ΔD = 2.65`, **`+23.83 %`**, `M 0.54`). `Camões` (`3,016.0 m`, closed built-up baseline `+35.32 %`) was exercised as an **airbrakes integration/replay check** (`+2.14 %` recorded `actuation.csv` replay with `0` for `t < 3.8 s`, `+1.94 %` closed-loop `3,000 m` controller), using the team's full-vehicle `drag_airbrakes.csv` (`overrideAirframeDrag = true`) — verifying integration and controller convergence rather than Astraea's own airframe drag prediction. `Defiance Mk. IV` and `Berkeley` were verified simulation-only with no flight logs.
  - **`B26-GreenEggs` LPR diagnosis (Estes C11-5, Wave 1 replay `95.01 m` / `−17.06 %` vs `114.55 m`):** on a sea-level standard-atmosphere sensitivity baseline (`98.13 m`, `−14.34 %`), removing the RASAero `5.75 * solid_area` launch-lug drag (`ΔCd = +0.092` on a `45.6 mm` tube) raises prediction `+4.5 %` (`98.13 → 102.59 m`, `−10.44 %`, near OpenRocket's `101.3 m`); roughness (`60 → 0 µm`) had `0.00 m` effect at `M = 0.13`. Remaining `~10–12 %` is shared with OpenRocket.
  - Because no out-of-scope class yet reaches `n >= 3` qualifying unseen blind vehicles within `±10 %`, **all class exclusions in `expectedError.ts` and `validationScope.ts` remain intact** (`M ≤ 2.50` ceiling preserved).
  Full Wave 3 record: `docs/internal/2.1-validation/wave3-multi-class-validation.md`.
- **Phase 4b viscous SST SU2 RANS aerodynamic frontier (Wave 4, same binary `6471daa4c9317036`):**
  - **24/24 axisymmetric viscous Menter SST (`V1994m`, `Re_L = 8e6`) screening runs completed** across the 12-case steep subsonic boattail matrix (`L/ΔD = 0.963–4.71` × `M = 0.60–0.87`), 8-case high-Mach coast matrix (`vk_cyl_ld10`, `togive_cyl_ld10` × `M = 2.5–5.0`), and two 3-level grid-refinement checks. All 24 met `< 1 %` last-500-iteration forebody `CD` span (max `0.538 %`; median `y+ = 0.05–1.14`, max `y+ = 1.89` medium / `3.37` coarse), while `0/24` reached the `rms[Rho] = −7.8` residual target (stopping at `−4.86` to `−0.46`; the four `M = 0.60` cases stayed at `−0.87` to `−0.46`).
  - **Steep subsonic afterbody (`bt_steep_ld096 @ M = 0.87`):** forebody and base splits shift across grids, but **total afterbody drag (`boattail + base = 0.0965–0.1007`, `±2.1 %`) and `forebody + base` (`0.1890–0.1923`, `±1.7 %`) stay consistent**, sitting `+0.0195` (`M 0.80`) to `+0.0280–0.0310` (`M 0.87`) above Astraea's smooth forced-turbulent `mt_boattail + mr_annulus` (`0.0685`). At `L/ΔD = 2.0–3.0`, total afterbody drag sits near or below Astraea except at `L/ΔD = 2.0, M = 0.87` (`+0.0274`).
  - **High-Mach coast (`M 2.5–5.0`, `d/D = 0.25` sting):** on `vk_cyl_ld10 @ M = 4.0`, forebody `CD` changes monotonically (`0.85–0.90 %`/level, `p = −0.086`, non-asymptotic), whereas base drag converges asymptotically (`0.0380 → 0.0494 → 0.0552`, `p = 0.984`) toward Richardson-extrapolated **`0.06114`** — within **`+1.99 %`** of Astraea's `drag_supersonic.rs` annulus estimate (`0.06235`). Smooth forced-turbulent `friction.rs` sits `−2.7 %` to `−15.2 %` below adiabatic SST (transition/roughness excluded).
  - **3D Finned ARCAS (`L = 40.950 / 53.500 in`, 16 cases):** standalone screening package in `scripts/cfd-qual/arcas_3d_phase4b_package.py` locally verified via Gmsh OCC isotropic dryrun meshes + `SU2_CFD -d`; anisotropic prism-layer (`y+ ≤ 1`) production runs deferred to HPC (`>= 32 GiB` RAM). No shipped drag code, WASM bytes, or `M ≤ 2.50` scope bounds changed.
  Full Wave 4 record: `docs/internal/2.1-validation/wave4-su2-rans-frontier.md`.
- **Secondary physics, propulsion & final UI provenance audit (Wave 5, same binary `6471daa4c9317036`):**
  - **NASA CEA2 corpus (`crates/astraea-core/src/propellant.rs`):** preserved all 14 original RocketCEA cases verbatim and appended 13 compiled official NASA-Glenn `FCEA2` (May 21, 2004) cases (`27` total: `27/27` 3-station equilibrium + **`16/27` full 3-station frozen exit**, plus 10 chamber/throat and 1 chamber-only `AP/Mg/HTPB`) spanning `AP/HTPB`, `AN/HTPB`, `KP/HTPB`, `KNSB`, `KNDX`, `KNSU`, `APCP`, and `AP/Al/HTPB/Fe2O3`. Enforced test bands stay `5e-4` (`0.05 %`, `2e-3` on `Ae/At`), with measured max deviation `<= 0.005 %` (`4.05e-5` frozen `Isp`, `5.12e-5` eq `c*`; `γ 2.11e-3` on chamber-pinned `AP/Mg/HTPB`).
  - **Coupled BATES, 6-DOF regression & NACA TN-4197 parameter checks:** `simulateCoupledBates` tracks Richard Nakka's 4-grain `Kappa-DX` (`1,926.1` vs `~2,000 N·s` design target, `127.7` vs `137 s` measured Isp, `0.0010 %` mass error) and `Kappa-SB` using Nakka's published KNSB burn-rate law (`1,807.4` vs `1,821 N·s` measured, `119.8` vs `125.0 s` measured Isp); `finFlutterCrossCheck.test.ts` matches Martin (1958) NACA TN-4197 p. 7 Fig. 4 stiffness parameter `X = 1.25 × 10^6 psi` within `−1.76 %` and stays within `±3.5 %` across Martin's `AR = 1–3` Titanium constant-margin locus; live 6-DOF WASM regression checks confirm `stabilityOf` breakdown consistency and calm vs `4 m/s` crosswind weathercocking (`325.0 → 309.6 m`), while flagging `six_dof.rs:2937–2938`'s simplified body-radius canted-fin roll-driving torque (~30× below helix estimate) as a 2.2+ upgrade.
  - **Exhaustive 10-pill UI provenance & safety audit (`src/console/kit/provenanceAudit.test.ts`):** scans all non-test `.tsx` files under `src/console/` (comments stripped) and pins the exact count (`10`) and exact tier props of every `ProvenancePill`, plus active (uncommented) mandatory hardware-test warnings on 4F BP charge sizing (`RecoveryCard.tsx:389`) and SRAD BATES motors (`BatesPanel.tsx:330`).
  Full Wave 5 & consolidated Waves 1–5 record: `docs/internal/2.1-validation/wave5-secondary-physics-and-final-audit.md`.
- **Astraea 2.2 Waves 1–5 unified final-binary re-score (`a7f44c6e31204980`, pre-tag RC):**
  rebuilt on the single final 2.2 WASM binary (`a7f44c6e31204980c00f292afdf06e874cf5052cd7c9c62ae2b38753e3902390`) adding Wave 1 recovery tumble drag, booster/rail dynamics, 30 m DEM touchdown, and fin-strip canted roll torque; Wave 2 forecast-led ensemble winds, vertically correlated `(u, v)` Monte Carlo, dual-stage classified ensembles, 2D KDE contours, and native flight-computer log parsers; Wave 3a/3b offline-ready 3D terrain recovery map, advisory launch window/rail assist, 1-click Flight Readiness Summary Packet, offline ThrustCurve cache, and custom CSV aero import; Wave 4 blocking transonic/noise calibration abstention gate, per-class intervals, and Verify margin-sensitivity screen; and Wave 5 US76 hydrostatic upper-atmosphere extension (`86–1000 km`, within `< 2.0 %` over `86–500 km` and `< 3.0 %` over `500–1000 km` vs NASA-TM-X-74335/PDAS including off-node mid-intervals, with `> 100 km` ASL flagged rarefied `Unsupported` / `enveloped = false`) + standalone civil `M 0.0–6.0` aerothermal screening module (second-order shock-expansion/modified-Newtonian upgrades and UI thermal mounting deferred).
  - **61-flight corpus & complete `B1–B30` replay on `a7f44c6e31204980`:** `cohortError.generated.ts` and `predictionInterval.generated.ts` regenerated on `a7f44c6e31204980` with **0.000 %** documented-temp drift (`7.79 % / 6.83 % / 9.93 %`, `85.4 %` airframe-weighted LOAO), `<= 0.002 pp` standard-day drift (`8.03 % / 6.47 % / 8.89 %`, `86.2 %` LOAO), and exact `0.000 %` parity across all **38 / 38** replayable `B1–B30` flights in `v2.2.0-b1-b28-replay.json` (`B27-BYU-FAR` `6,633.6 m`, `B28-SpaceTeam-uHoubolt` `2,165.5 m`; historical custody files untouched).
  - **Honest gate dispositions (no unauthorized `Benchmarked` promotions):** Wave 1 56-row recovery audit cuts dual-deploy drogue bias `+6.08 → −0.35 m/s` but misses MAE (`4.79 > 2.5 m/s`) and collegiate main bias/MAE (`−1.51 / 2.49 m/s`); Wave 2 dev GPS/KDE (`n = 8` complete tracks) achieves `4/8` (`50.0 %`) 90 % KDE hits while Gate 0 prospective pilot (`B32–B39`) remains open; Wave 4 1-flight calibration improves 2/6 eligible airframes `20.79 % → 9.98 %` (`+10.81 pp`) while abstaining/refusing `4/6` (`66.7 % > 25 %`, catching transonic `adventurer` M 1.03); multi-season `B40+` cohorts remain open and `validationScope.ts` (`M ≤ 2.50`) is unchanged. All **12** production `ProvenancePill` surfaces are audited by `provenanceAudit.test.ts` (`Flight` and `Aero` dynamic; `Recovery`, `Monte Carlo`, `RecoveryMap`, and `CalibrationCard` stay `Engineering model`; `BatesPanel` stays `Labs`).
  Full 2.2 Wave 5 & release-gate record: `docs/internal/2.2-validation/wave5-highmach-us76-audit.md`, `docs/internal/2.2-validation/v2.2.0-release-gate.md`, `docs/internal/2.2-validation/v2.2.0-b1-b28-replay.json`.

Development data: the model was chosen on these flights. Monte Carlo bands
describe the declared input dispersions only and are labelled so.

## Public blind cohort B1–B6 (December 2026)

Six distinct collegiate vehicles across three independent public GitHub archives
(`UND-ARC`, `burnoutlabs`, `osu-bsli`). Outcomes were sealed by SHA-256 hash
(mode `0400`) before any prediction; predictions and scoring scripts were
committed before unsealing; no model parameter was changed after unsealing.
Custody was automated self-custody, not an independent human custodian.

| Vehicle | Source | Scored flights | Median apogee error | Inside 90 % interval | Notes |
|---|---|---:|---:|---|---|
| `B1` UND SLI 2023 | `UND-ARC` | 3 | **+4.1 %** | 2 / 3 | FRR −3.8 %, FS2 +4.1 %, NSL +19.1 %; main descent 0.9–1.9 m/s slow |
| `B2` Hyperion II | `burnoutlabs` | 1 | **+26.0 %** | 0 / 1 | Clean nominal transonic flight (M 0.94; Blue Raven/TeleMega agree within 0.09 %) |
| `B3` UND SLI 2024 Full | `UND-ARC` | 2 | **+39.3 %** | 0 / 2 | FS1 +33.9 %, NSL +44.7 %; `Emergency.ork` sensitivity +10.9 % / +20.0 %; main descent 2.7–2.9 m/s slow |
| `B4` UND SLI 2024 Scale | `UND-ARC` | 1 | **+99.9 %** | 0 / 1 | 456 m pred vs 228 m meas; likely motor/mass mismatch vs `.ork` default; main descent 3.8 m/s slow |
| `B5` UND IREC 2024 30k | `UND-ARC` | 1 | **+754.9 %** | 0 / 1 | Off-nominal flight / 191 % primary–secondary disagreement (1,230 m vs 3,582 m) |
| `B6` OSU BSLI Nomad | `osu-bsli` | 1 (1 unscorable) | **+104.3 %** | 0 / 1 | Out-of-scope `freeformfinset` (legacy drag) + custom O-motor; test flight unscorable (`< 5` numeric `gps_alt` rows) |

- **1.0 blind gate result: FAIL.** Breadth met (6 vehicles, 3 sources), but only
  1 of 6 vehicles met ±10 %, vehicle-weighted bias was +171.4 % (+23.1 % across
  `B1–B3` only), and only 2 of 9 scored flights (22.2 %) fell inside the 90 %
  interval (target ≥ 80 %).
- **Main descent rate audit:** Astraea under-predicted main descent speed by
  0.9–1.9 m/s on B1 and 2.7–3.8 m/s on B3/B4 (`AUDIT-B1-descent-rate.md`).
  Nominal OpenRocket canopy Cd omits canopy porosity, swing, and per-section
  separation; Verify and Recovery now surface effective-Cd / landing-energy
  guidance.
- Full records: `docs/internal/collegiate-1.0/RESULTS-B1-und-arc-blind.md`,
  `docs/internal/collegiate-1.0/RESULTS-B2-B6-blind.md`, and
  `docs/internal/collegiate-1.0/AUDIT-B1-descent-rate.md`.

## Public blind cohort B7–B14 (December 2026, frozen 1.0 engine)

Eight additional distinct collegiate vehicles across six independent public
GitHub sources (`matthewsimpsonaero`, `saividyud`, `NUSTARS`,
`RIT-Launch-Initiative`, `stanford-ssi`, `M0WW0M`), covering 13 flights from
Mach 0.28 subscale through Mach 1.44 supersonic boattail flights. Raw flight
logs were sealed by SHA-256 hash (mode `0400`) before any prediction;
predictions against the frozen 1.0 WASM engine (`0183d6e4…`, zero physics/drag
edits) and the scoring script were committed (`d8693c8`) before unsealing;
zero prediction or model changes were made after unsealing. Primary candidate
`Rose-Rocketry/2024-USLI-Vehicle` was excluded pre-seal (ambiguous flight-motor
linkage and `.ork` crash; never unsealed) and swapped with `B9-Reserve`
(`saividyud/NASA_25-26_Rocket_Simulations`); `stanford-ssi` `SA_2017-6-22` was
excluded pre-seal. Custody was automated self-custody.

Three pure telemetry-file parser bugs in the frozen scoring script (`\r`-only
line endings on Eggtimer Quasar `B7`, column-0 read on PerfectFlite `.pf2`
`B13-L3b`, and pre-GPS-lock `0 m` baseline on `B14`) are retained verbatim in
`B7-B14-SCORES.json` (12 scored + 1 unscorable, 4/8 within ±10 %, 8/12 = 66.7 %
in 90 % interval); the table below reports the audited telemetry extraction
against the exact same frozen `d8693c8` predictions:

| Vehicle | Source | Scored flights | Peak Mach | Median apogee error | Inside 90 % interval | Notes |
|---|---|---:|---:|---:|---|---|
| `B7` NC State SL Subscale | `matthewsimpsonaero` | 1 | 0.28 | **+4.3 %** | 1 / 1 | Audited `FAlt` (`+2.0 %` raw `Alt`); Eggtimer `\r` lines unscorable in frozen script |
| `B8` NC State SL Full | `matthewsimpsonaero` | 2 | 0.51 | **+4.4 %** | 2 / 2 | VDF +3.4 % (Quasar agrees within 0.04 %), Huntsville +5.4 % |
| `B9-Reserve` NASA SL 2026 | `saividyud` | 3 | 0.57 | **+4.8 %** | 2 / 3 | FS1 −1.2 %, FS2 +4.8 %, FS3 +24.1 % (high drift 428 m); 4-pt freeform → equiv. trapezoid |
| `B10` NUSTARS IREC 2026 | `NUSTARS` | 2 | 0.83 | **+8.6 %** | 1 / 2 | FT1 −3.3 % (measured 33.5 lb pad mass), Midland +20.6 % (unweighed `.ork`); main descent +0.07/+0.26 m/s |
| `B11` RIT OTIS (boattail) | `RIT-Launch-Initiative` | 1 | 0.86 | **+12.0 %** | 1 / 1 | Dual RRC3 agree within 0.07 %; inside 90 % interval |
| `B12` RIT OMEN (boattail) | `RIT-Launch-Initiative` | 1 | 0.97 | **−1.9 %** | 1 / 1 | Transonic boattail (R6 boundary); `M6000ST` sensitivity −4.2 % |
| `B13` Stanford SSI 4" | `stanford-ssi` | 2 | 1.26 | **+11.3 %** | 2 / 2 | L2a +12.4 % (`M=0.59`), L3b +10.1 % audited `.pf2` header (`+7.8 %` vs BMP, `M=1.26`; frozen script col-0 bug) |
| `B14` EPFL Wildhorn (boattail) | `M0WW0M` | 1 | 1.44 | **−21.1 %** | 0 / 1 | Supersonic boattail (`M=1.44`, unvalidated drag band; audited AGL, −22.4 % frozen ASL) |

- **1.0 blind gate result on `B7–B14`: FAIL / OPEN (full cohort).** Breadth
  passed (8 vehicles, 6 sources; combined `B1–B14`: 14 vehicles, 9 sources) and
  audited vehicle-weighted overall bias passed at **+2.80 %** (target ±5 %),
  but per-vehicle ±10 % passed on **5 of 8** vehicles (`B11`, `B13`, `B14`
  missed) and 90 % interval coverage was **10 of 13 (76.9 %)** — one flight
  short of the ≥ 80 % bar.
- **Subsonic `M < 0.80` subset (`B7`, `B8`, `B9-Reserve`, `B10-FT1`, `B13-L2a`):**
  vehicle-weighted bias **+4.52 %** (PASS), 90 % interval coverage **7 of 8
  (87.5 %)** (PASS), and **4 of 5** vehicles within ±10 % (`B13-L2a` at +12.4 %
  is the lone miss). Every clean nominal measured-mass subsonic flight (`B7`,
  `B8`, `B9-FS1/FS2`, `B10-FT1`) landed within −3.3 % to +5.4 %.
- Full records: `docs/internal/collegiate-1.0/RUN-RECORD-B7-B14-blind.md`,
  `docs/internal/collegiate-1.0/RESULTS-B7-B14-blind.md`, and
  `docs/internal/collegiate-1.0/B7-B14-SCORES.json`.

## Public blind cohorts B15–B27 (December 2026, Mach 0.14–1.79)

Three consecutive SHA-256 pre-sealed blind cohorts (`B15–B22`, `B23–B26` and
`B27`) covered 13 vehicles (14 flights) from 12 public sources. Raw telemetry
was hashed and sealed (`chmod 0400`) before any prediction; frozen predictions
and automated scoring scripts were committed before unsealing. Custody was
automated self-custody. Predictions used three engine builds: a local `v0.16.1`
build (`B15–B22`), the published `v0.16.1` WASM (`B23–B26`) and a frozen
`7e2bc1a` test build (`B27`). None is the 1.0.0 release binary; the 1.0.0
release WASM later replayed `B27` with identical numerical outputs.

The frozen scorers failed `B15–B22` and `B23–B26` and passed `B27`. The audited
results below depend on parser corrections, measurement-source choices and
eligibility decisions made after unsealing, so the selected subset is a
retrospective selection, not a prospective pass rate for 1.0.

> **Correction (1.0.1).** The 1.0.0 table under this heading listed the wrong
> vehicle for six of nine IDs (`B15`, `B16`, `B18`, `B19`, `B20`, `B22`), with
> predicted and measured altitudes that do not appear in the audited records.
> Its "+2.45 % mean bias" and "±8.8 %" figures could not be derived from the
> printed rows and were replaced by values computed from the audited record.

### Audited flight record (B15–B27)

The reported means average the audited per-flight percentage errors rounded to two decimal places. Recomputing percentages from the underlying altitudes before rounding gives +2.52% for the upper endpoint of the selected mean, compared with +2.51% using the recorded percentages.

<!-- evidence:table:start (generated from src/evidence/records/collegiate-b15-b27.v1.json; run pnpm evidence:sync, do not edit by hand) -->
Source of truth: [`src/evidence/records/collegiate-b15-b27.v1.json`](../src/evidence/records/collegiate-b15-b27.v1.json) (record 1.0.1). Original frozen-scorer outputs are preserved untouched in the cohort score files.

| Flight | Vehicle | Source | Peak Mach | Engine | Predicted | Audited measured | Audited error | Frozen scorer | Inside 90 % | Eligibility |
|---|---|---|---:|---|---:|---:|---:|---:|---|---|
| `B15-PSAS-Launch14` | PSAS Launch 14 | `psas/Launch-14` | 1.13 | v0.16.1 (local) | 4,917 m | 4,820 m | **+2.00%** | +1.62% | Yes | Selected: Clean nominal composite-motor flight; audited natural apogee. |
| `B16-ICL-APEX-I` | ICL APEX I | `icl-rocketry/art-designs` | 1.07 | v0.16.1 (local) | 3,027 m | 2,845 m | **+6.39%** | +6.39% | Yes | Selected: Clean nominal composite-motor flight. |
| `B17-ProjG-DX3-J415W` | Project G Madcow DX3 | `proj-g/rocket` | 1.09 | v0.16.1 (local) | 2,695 m | 2,865–3,016 m | **−10.60% to −5.96%** | unscorable | Yes | Disputed: Early ejection at 16.55 s while climbing at 72 m/s; natural apogee not measured. |
| `B18-SpaceConcordia-Arcturus` | Space Concordia Arcturus 2.0 | `spaceconcordia/rocketry-performance` | 0.97 | v0.16.1 (local) | 3,711 m | 3,890 m | **−4.61%** | unscorable | Yes | Selected: Clean nominal flight; manual audited extraction (25 °C-matched run −7.65%). |
| `B19-ICL-ASTRA-Mk1` | ICL ASTRA Mk 1 | `icl-rocketry/art-designs` | 0.29 | v0.16.1 (local) | 547 m | 547 m | **−0.05%** | −0.05% | Yes | Selected: Clean nominal composite-motor flight. |
| `B20-Northeastern-PTR` | AIAA Northeastern PTR V3.6 | `AIAANortheastern/KarmanSims` | 0.29 | v0.16.1 (local) | 458 m | 447–449 m | **+2.14% to +2.51%** | unscorable | Yes | Selected: Clean nominal flight; manual AltOS packet decode. |
| `B21-Hatcher-Phoenix75` | Hatcher Phoenix 75 mm | `rlhatcher/rocketry-files` | 0.50 | v0.16.1 (local) | 1,216 m | 646 m | **+88.25%** | +65.66% | No | Disputed: Flown motor does not match the .ork motor; comparability unconfirmed. |
| `B22-Procyon-Vega` | Procyon Vega | `prs2026/Procyon` | 0.47 | v0.16.1 (local) | 936 m | 856–860 m | **+8.84% to +9.42%** | +8.61% | Yes | Selected: Clean nominal composite-motor flight. |
| `B23-ITBA-Aconcagua` | ITBA Aconcagua | `vnemegabriel/CFD-ITBA-ROCKETRY` | 1.79 | v0.16.1 | 8,096 m | 7,524 m | **+7.60%** | +50.26% | Yes | Selected: Clean nominal flight; scorer state-mapping corrected after unsealing. |
| `B24-UTRGV-Itzamina` | UTRGV Itzamina | `Lmx154/RL-RocketPy-Notebook` | 0.93 | v0.16.1 | 3,196 m | 3,019 m | **+5.88%** | +9021.85% | Yes | Selected: Clean nominal flight; measurement source switched to GPS after unsealing. |
| `B25-PSP-DarkMatter2` | PSP DarkMatter | `PSP-High-Altitude/OpenRocket-Files` | 0.87 | v0.16.1 | 3,503 m | 1,388 m | **+152.30%** | +290.85% | No | Excluded: Severe weathercocking (about 60° off vertical); not a nominal ascent. |
| `B25-PSP-DarkMatter3` | PSP DarkMatter | `PSP-High-Altitude/OpenRocket-Files` | 0.87 | v0.16.1 | 3,533 m | 2,766 m | **+27.70%** (+19.0% after fix, not blind) | +116.45% | No | Miss (retained): Clean composite-motor flight outside ±10%; retained as a miss. |
| `B26-GreenEggs` | Estes Green Eggs | `boulaetans/numericalrocketry` | 0.14 | v0.16.1 | 95 m | 115 m | **−17.31%** | −3.11% | No | Out of scope: 130 g low-power black-powder motor (Estes C11-5). |
| `B27-BYU-FAR` | BYU FAR | `legomyleg/BYU_Telemetry_HUD` | 1.59 | 7e2bc1a test | 6,633 m | 7,095 m | **−6.51%** | −6.51% | Yes | Selected: Automated frozen scorer; primary barometer is the pre-registered reference. |

- **Selected subset (9 of 14 flights, 8 sources):** 9 of 9 within ±10 % on audited readings; mean error **+2.41% to +2.51%** (the range comes from the B20 and B22 readings; largest |error| 9.42 %); 9 of 9 inside the 90 % interval. Members: `B15`, `B16`, `B18`, `B19`, `B20`, `B22`, `B23`, `B24`, `B27`.
- **Selected at Mach ≥ 0.9 (6 flights, Mach 0.93–1.79):** 6 of 6 within ±7.6 %; mean error +1.79%. Members: `B15`, `B16`, `B18`, `B23`, `B24`, `B27`.
- **Counting the retained miss (`B25-PSP-DarkMatter3`):** 9 of 10 within ±10 %.
- **Not counted:** `B17` disputed (Early ejection at 16.55 s while climbing at 72 m/s; natural apogee not measured); `B21` disputed (Flown motor does not match the .ork motor; comparability unconfirmed); `B25-PSP-DarkMatter2` excluded (Severe weathercocking (about 60° off vertical); not a nominal ascent); `B26` out of scope (130 g low-power black-powder motor (Estes C11-5)).
- **Original automated gates:** `B15–B22` FAIL (Frozen scorer parsed 5 of 8 flights (+16.45% bias, 4 of 5 within ±10%)); `B23–B26` FAIL (Frozen scorer misread AltOS state 5 (coast) as drogue and used the B24 baro channel with a static-port step); `B27` PASS (Automated scorer, primary barometer. GPS reference gives −11.33%, outside ±10%). The selected subset depends on corrections and eligibility decisions made after unsealing.
- **Engines:** v0.16.1 local build `cf74b6c365f5e5ad` (cohort B15–B22); published v0.16.1 release WASM `9172986156e716e2` (cohort B23–B26); frozen 7e2bc1a test build `77c737fc0b13a1aa` (cohort B27). None is the 1.0.0 release binary; the 1.0.0 release WASM for each platform later replayed `B27` with identical numerical outputs.
- **Limits:** a retrospective selection, not a prospective pass rate for 1.0; do not infer population coverage from it. Custody was automated self-custody. The reference reading can change a result: `B27` is −6.51% on the chosen reference and −11.33% on GPS.
<!-- evidence:table:end -->

On `B23` (Mach 1.79, 8 km boattail), accounting for the Midland 305 K launch
temperature moves the error from +7.60 % (ISA) to −0.49 % (OpenRocket +14.3 %).
On `B27` (Mach 1.59, 36 weighed overrides) the primary and secondary Blue Raven
barometers agreed within 0.056 % (7,094.7 m / 7,090.7 m).

### Disclosed anomalies, exclusions, and out-of-envelope cases (B15–B27)

Every vehicle outside the selected subset is published without suppression:

- **`B17` (mid-ascent early ejection anomaly):** Altimeter fired drogue at
  `16.55 s` while still climbing at `72 m/s`; anomalous flight, not a nominal
  ascent test.
- **`B21` (unverified motor mismatch):** Sealed `.ork` exports contained a
  75 mm `L1256WS`, while raw telemetry peaked at `117 m/s` and `2,120 ft AGL`
  matching a 54 mm motor; flagged by both independent auditors as unverified
  as-flown motor identity.
- **`B25` PSP DarkMatter (`DM2` / `DM3`, steep 27.5° boattail):** `DM2`
  weathercocked ~60° off-vertical; clean `DM3` (`M 0.87`) predicted `+27.7 %`
  high on `v0.16.1`, exposing a real subsonic steep-boattail separation-drag
  omission (`L/ΔD = 0.96 < 3`) and part-count finish collapse in `.ork` import.
  Both fixes ship in `v1.0.0`; a post-unseal re-run (not blind) reduced `DM3`
  error to **+19.0 %** (remaining
  gap consistent with unmodeled rail-button/switchband/chute-bay roughness on a
  high-fineness subsonic airframe); the same re-run moved `B23` to `+7.51 %` and `B24` to
  `+4.90 %`.
- **`B26` GreenEggs (`Estes C11-5`, 130 g low-power black-powder, M 0.14):**
  Predicted **−17.3 %** (`94.7 m` vs `114.6 m`; OpenRocket predicted −11.6 %),
  consistent with low-Reynolds-number black-powder motor impulse variance and
  outside the high-power/collegiate envelope.
- Full custody & audit records: `docs/internal/collegiate-1.0/RESULTS-B15-B22-blind.md`,
  `docs/internal/collegiate-1.0/RESULTS-B23-B26-blind.md`, and
  `docs/internal/collegiate-1.0/RESULTS-B27-blind.md`.

## Speed-range boundary

<!-- evidence:speed:start (generated from src/evidence/records/collegiate-b15-b27.v1.json; run pnpm evidence:sync, do not edit by hand) -->
- **Subsonic through Mach 1.79 (collegiate & HPR):** 9 selected composite-motor flights from the `B15–B27` blind cohorts were within ±10 % on audited readings (mean error +2.41% to +2.51%), including 6 of 6 from Mach 0.93 to 1.79 within ±7.6 %; 9 of 10 counting the `B25 DM3` miss. The subset was chosen after post-unseal audits. Steep
  subsonic boattails (`L/ΔD < 3`, e.g. `B25` 27.5°) include Barrowman/Niskanen
  separated-flow pressure drag in `v1.0.0` (`RansMatrixA`), though aggressive
  aft separation remains higher-uncertainty than gentle boattails.
<!-- evidence:speed:end -->
- **Mach 2.5 and above** (`Proteus 6` at M 2.77 and `Qu8k` at M 3.39):
  **−15.6 %** and **−20.3 %** on the shipped 2.1 WASM binary (`−16.7 %` /
  `−20.4 %` with measured soundings; earlier pre-1.0 isothermal-stratosphere
  runs were ~12 % low). `DontDebateThis N5800` (17 km, M 3.11) is `+2.0 %`
  (`+0.4 %` with sounding). Wave 4 viscous SST SU2 screening runs (`M 2.5–5.0`,
  `Re_L = 8e6`, sting-supported) found Astraea's smooth forced-turbulent body
  friction `−2.7 %` to `−15.2 %` below adiabatic SST and `M = 4.0` base drag
  within `+2.0 %` of Richardson-extrapolated SU2 (`0.06114`), leaving fin
  friction/wave drag, roughness/transition, free-flight wake pressure, and
  flight inputs unresolved. Outside the current blind-validated and empirical
  (`M ≤ 2.50`) ranges; Aero and Verify flag runs above `DEV_EMPIRICAL_MACH_MAX`.

## Legacy model blind test (October 2026)

Inputs, measurement method and pass/fail rule were fixed and committed before
any prediction was made, and predictions were committed before the flight logs
were opened. Data: the public [DOFPro archive](https://dofpro.org/RCK/fltdata/FlightData.html)
(Harvey Mudd College), Madcow Mini DX3 (≈1 m, 41 mm, 3 trapezoid fins),
barometric logs.

| Flight | Predicted apogee | Measured | Error |
|---|---|---|---|
| G77R | 934 m | 872 m | +7.0 % |
| G79W | 991 m | 934 m | +6.1 % |
| H128W | 1,404 m | 1,274 m | +10.2 % |

Result: **fail** under our own rule. Each prediction was within 15 %, but all
three fell outside the predicted uncertainty range, which accounts for
uncertain inputs (mass, motor, wind, launch angle) but not for model error.

## RocketPy team-example round 2 (October 2026)

Ten predictions completed, but the two cases inside the proposed 1.0 scope had
no scorable outcome under the frozen extraction rule. A source-backed audit
identified Prometheus's raw barometric pressure channel, but its logs lack the
required ten-second prelaunch pressure baseline; the other candidate logs
still lack documented sensor/reference/units or a valid unprocessed channel.
No apogee comparison can be scored. Earlier public-summary, input-code and
post-prediction Juno metadata exposure is disclosed, so this round does not add
independent-blind vehicles. See the [protocol](flight-validation/round2-protocol.md),
[channel mapping](flight-validation/round2-channel-mapping-2026-10-22.md) and
[outcome audit](flight-validation/round2-results.md).

## Other evidence

| Comparison | Result | Limits |
|---|---|---|
| Same airframe family, 11 G69N flights (development data) | +32 % | After the missing fin edge drag was found and fixed; remaining gap unexplained |
| Estes Cosmic Cargo, 1 flight | +27 % | Fin shape estimated, mass disputed, no weather |
| NASA ARCAS wind-tunnel data | see per-band table below | Wind tunnel only, not flight |

## Transonic and supersonic aerodynamics (Astraea 2.1, NASA TN D-4013/4014)

Against NASA TN D-4013/4014 ARCAS wind-tunnel data (digitized, per-point
provenance and reading uncertainty retained). The comparison is **base-free on
both sides**: measured axial force is CA corrected to free-stream base
conditions, and the modeled Hoerner base drag is removed to match. CP residual
is stated in **percentage points of body length measured from the nose tip**,
and **bias = model − measured, so a positive value means the model places CP
further aft than the tunnel measured**. These are wind-tunnel comparisons —
they say nothing about flight prediction.

In Astraea 2.1 (Track 4, PR #105), all four ARCAS axial-force drag gates pass
(`< 15 %` per band) and overall 19-point CP MAE improved from 5.31 pp to
**3.61 pp** (`docs/internal/2.1-track4-transonic-supersonic-audit.md`):

- **ARCAS-short transonic CA (M 0.90–1.20):** **13.85 %** (was 15.72 %, PASS `< 15 %`; subsonic 11.22 %)
- **ARCAS-long transonic CA (M 0.90–1.20):** **12.97 %** (was 13.83 %, PASS `< 15 %`; subsonic 4.91 %)
- **Combined CA MAE:** **11.51 %** (was 12.42 %)
- **Overall CP MAE (19 points, M 0.60–3.96):** **3.61 pp** (was 5.31 pp; note short-body transonic CP slightly worsened and the independent NASA holdout moved from 16.3 % to 17.2 % MAE — both disclosed in the Track 4 audit).

**Remaining CP and wind-tunnel limitations:** Through the transonic rise the
model still understates the aft CP excursion (measured ARCAS-short CP reaches
83.5–85.5 % of body length at M 1.10–1.20 before moving forward to 60.0 % at
M 3.96). These wind-tunnel updates do not by themselves establish better
calibrated flight apogees.

**Coverage limits:** CA readings end at **M ≈ 1.20**, so drag across 1.20–1.50
and supersonic axial force (M ≥ 1.5) remain unvalidated against base-free wind
tunnel data. Two further CP readings at M = 4.63 fall outside the model's
M ≤ 4.0 sweep and are excluded.

**No supersonic drag validation exists** — the eleven directly sourced
supersonic axial-force readings were recorded without free-stream base
correction and are not comparable to this base-free comparison. Supersonic drag
is unvalidated, not merely untested. (The supersonic CP rows above do exist and
are scored; it is axial force that has no comparable data.)

## What this means for you

- All three holdout predictions ran **high**. One vehicle does not establish
  a general error bound or justify subtracting 5–10 % from other predictions.
- The Monte Carlo range describes the input dispersions you declare (wind
  direction and speed, rail angle, impulse, drag Cd, dry mass, parachute Cd,
  main-deploy altitude). Model error is in the calibrated 90 % interval on the
  run, not in the Monte Carlo cloud; neither is a landing-probability guarantee.
- **ARCAS wind-tunnel status (2.1):** all four base-free ARCAS axial-force
  gates now pass (`< 15 %`: short transonic 13.85 %, long transonic 12.97 %)
  and 19-point CP MAE dropped to 3.61 pp. Supersonic axial force (M ≥ 1.5)
  remains unvalidated against base-free tunnel data. See the section above.
- **Untested or unvalidated:** rail-exit speed and in-flight stability margin
  (numerically and wind-tunnel verified only), landing drift, multi-stage and
  clustered rockets in flight. Main descent was slow on all three B1 flights. Other vehicles show mixed
  results. See the [flight inventory](flight-validation/coverage.md) for phase
  comparisons, missing data and configuration gaps.

## Full record

- [Pre-registered protocol](flight-validation/mini-dx3-protocol.md) and
  [results](flight-validation/mini-dx3-results.md)
- [Cosmic Cargo comparison](flight-validation/README.md) and
  [other candidate datasets](flight-validation/candidates.md)
- [Proposed gates for 1.0](road-to-1.0.md)
- Want to help? [Share a flight](team-data-request.md).
