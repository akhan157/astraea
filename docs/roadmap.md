# Astraea roadmap

[README](../README.md) · [Release history](../CHANGELOG.md) · [Flight evidence](accuracy.md)

**Stable release · 2.0.0** (matching [README](../README.md)). The [development milestones](#priorities-after-10) through 1.5, the 2.0 validation realignment, and the 2.1 frontier & Waves 1–5 validation are merged on `main` (see [accuracy.md](accuracy.md)). The next multi-wave push is **2.2 · Calibrated recovery, 3D landing-site prediction & remaining frontiers** ([2.2 frontier plan](internal/2.2-frontier-plan.md)). The [product QA campaign](reviews/v1.5/product-qa-campaign.md) remains open. The [2.0+ staged roadmap](#20-and-staged-envelope-expansion) sequences formula hygiene and baseline parity ahead of compute, recovery/landing-zone, and multi-class blind flight validation expansion.

![Astraea roadmap through stable 2.0, with 2.1 validation merged and 2.2 recovery and 3D landing-site frontier next, followed by design iteration, accuracy and validation, advanced flight simulation, and calibration and intelligence.](roadmap.svg)

## Release history

| Stage | What changed | What it revealed |
| --- | --- | --- |
| **0.9 · Unpublished** | First release candidate, later superseded before publication. | One small subsonic rocket ran 6–10% high in a blind test. One vehicle was not enough to support a release. |
| **0.10–0.11 · Design and simulation** | 3D airframe view with material-aware rendering. Built-up axial drag became the default flight model. Typical-error line on results. | Development data showed 5.6% mean apogee error across 20 published rockets. The model was chosen on those flights, so the figure was not a blind result. |
| **0.12 · First public blind cohort** | The team hashed logs and committed predictions and scoring code before opening the logs. | **B1–B6 failed the 1.0 gate.** One of six vehicles was within ±10%. Main descent was predicted too slow. |
| **0.13 · Second blind cohort** | B7–B14 covered eight vehicles from six sources at Mach 0.28–1.44. | Clean subsonic flights with measured mass landed between −3.3% and +5.4%. Transonic and supersonic boattails remained the weak region. The gate stayed open. |
| **0.14 · Flight models** | More nose-cone shapes, native two-stage authoring, multi-fin and canard downwash, a higher-altitude atmosphere fallback and jettisoned booster paths. | Two-stage flight predictions still need blind testing. |
| **0.15 · Transonic drag rework** | RANS-calibrated transonic and supersonic boattail drag became the default. Rail-button and collegiate `.ork`/`.rse` imports were hardened. | Subsonic drag remained bit-for-bit unchanged, which kept the earlier evidence valid below Mach 0.80. |
| **0.16 · Workstation** | Design, Aero, Flight, Verify and Build share one project. Staged 3D parachute and plume playback. Usability fixes from a student trial. | Physics was unchanged from 0.15. The release focused on making the existing model usable. |
| **1.0 · Stable** | Subsonic steep-boattail separation drag. Four real-world import fixes surfaced by blind files. Full B15–B27 record published. Beta banner removed. | Nine of 13 vehicles, selected after audit, had apogee errors within ±10%. The table below separates those results from misses and exclusions. |
| **2.0–2.1 · Validation realignment & frontier** | Formula hygiene (`bpMass` 4F BP, coupled Saint-Robert BATES, fail-closed flutter), 3-tier UI provenance pills, component inertia & physical 6-DOF damping, strip-integrated freeform fins, ARCAS transonic/CP fixes, and Waves 1–5 end-to-end validation expansion on unified WASM `6471daa4…`. | All 4 ARCAS CA bands `< 15 %`, 19-pt CP `3.61 pp`, standard-day band (`86.2 %` LOAO), blind `B28` liquid+freeform pass (`−1.98 %`), NASA CEA2 `16/27` frozen-exit (`<= 0.005 %`), and honest phase-separated recovery/GPS/SU2 limits documented in [accuracy.md](accuracy.md). |

### What 1.0 already gives a team

- Checkpoints, saved runs, one-variable sweeps and A/B comparison.
- Drag calibration from a flight log.
- A calibrated 90% apogee interval on every in-range run, with Monte Carlo bands labelled as input dispersion only.
- A `Build → Model & evidence status` panel that states the limits shown here.

## Flight evidence

See the [flight inventory](flight-validation/coverage.md) for repeat flights, engine builds and gaps by configuration.

The [B15–B27 record](accuracy.md) covers **13 vehicles**. Nine composite-motor collegiate and high-power vehicles, selected after post-unseal audits, were within ±10% of audited apogee (mean error +2.41% to +2.51%). Two flights had unresolved comparisons (B17 deployed early and B21 lacked a confirmed motor match). Two missed the target (B25 and B26).

Eight of the nine successful predictions used an earlier engine. **Only B27 was tested blind after the 1.0 correction.** The nine results span multiple engine versions and cannot establish a pass rate for the released engine.

| Prediction | Regime | Status | Basis |
| --- | --- | --- | --- |
| Apogee | Composite-motor collegiate and high-power flights, Mach 0.29–1.79 | **Blind subset** | All nine reported successes fell inside the 90% prediction interval. |
| Apogee | Same regime, post-fix test build | **One vehicle** | Only B27 (−6.5%) was predicted blind after the 1.0 fix. |
| Apogee | Steep subsonic boattails (`L/ΔD < 3`) | **Known miss** | B25 remains +19.0% after the separation-drag fix. |
| Apogee | Low-power black-powder flights | **Known miss** | B26 is −17.3%. It sits outside the high-power envelope. |
| Apogee | Freeform fins and other shapes that fall back to legacy drag | **Limited** | About 26% low across 10 development flights of one vehicle. Blind B6 also had a custom motor. |
| Apogee | Mach 2.5 and above | **Outside scope** | About 12% low on Qu8k and Proteus 6. Flagged in Aero and Verify. |
| Descent rate | Main parachute (1.0 baseline; see Wave 2 audit below) | **Biased** | Three blind flights in B1, all predicted too slow. Wave 2 audited 42 clean touchdowns (`1.05 m/s` MAE), drogues (`+6.08 m/s` fast), and collegiate mains (`−1.51 m/s` slow). |
| Time to apogee, landing drift | Any (1.0 baseline; see Wave 2 audit below) | **Partial** | Wave 2 audited 8 complete GPS tracks (`880 m` median, `0/8` recommended R90); apogee timing and on-site soundings remain open. |
| Rail-exit speed, in-flight stability | Any | **Numerical and wind tunnel only** | No flight comparison. |
| Two-stage, cluster, airbrake | In flight | **Untested** | Features exist. No flight record has been scored. |
| Transonic drag | ARCAS short body, wind tunnel | **Failing research target** | 15.7% CA error against a 15% target. CP travel through the transonic rise is understated. |
| Supersonic drag | Wind tunnel | **Unvalidated** | The published comparison lacks base-corrected axial-force data. |


## Priorities after 1.0

**Shipped** features appear in the release history. **Merged** means the code is on the main branch and may be newer than the downloadable release. **Next** marks the first priorities. **Planned** items have a defined outcome and follow those priorities. **Research** items still need evidence that the approach works. These labels describe intent without assigning release dates.

### 1.1 · Learning and workspace navigation

New projects and existing files use the same format in all three views. Choose a view on the start screen, in Help, or from the command palette. Switching views keeps the project and run history intact.

| View | What it shows |
| --- | --- |
| Essentials | The default for new users. A tip for the current workspace, contextual help and fewer Design controls. Choose More tools to reveal secondary actions. |
| Engineering | The full workspace and detailed status bar. Existing Advanced preferences open here. |
| Research | Engineering plus an expandable run record with the engine identity, result status and recording time when available. Experimental models remain a separate opt-in. |

Use the start screen or Project menu to search the browser library by project or vehicle and sort by name or recent activity. Deleting a saved copy requires confirmation. File downloads remain the portable backup.

Before release, run the [beginner study](reviews/integrated-draft/beginner-study.md) and check desktop packages. Browser walkthroughs cover navigation and save behavior but cannot measure what first-time users understand.

### 1.2 · Project history and iteration

The goal is to let a teammate reopen a project, trace a decision back to the evidence available at the time and compare revisions without losing the original record. The [combined review](reviews/v1.2/review.md) covers the workflow, findings and remaining acceptance checks.

| Workstream | Acceptance check |
| --- | --- |
| Project timeline | Find a checkpoint, a saved case and a linked log by name or variant. Navigate to the selected record without replacing the active design. |
| Experiment notes | Record what changed and why. Reopen the note with its project and identify missing references. |
| Portable archive | Move a project with its variants, checkpoints, notes and linked evidence into a clean browser profile. Reject a damaged archive without changing existing work. |
| Comparison reports | Export a readable comparison with recognized input changes, check changes, provenance and stale or missing result warnings. |
| Integrated review | Exercise the full workflow across workspace modes and browsers, including keyboard access, older projects, failed imports and unsaved edits. |

Keep raw logs and location data private unless sharing is intentional. A complete archive can contain sensitive material in older revisions as well as the current project.

### 1.3 · Evidence and validation

The public validation dashboard under Flight evidence shows which historic flight comparisons are available by metric and engine build. [Review the category limits](flight-validation/coverage.md) before using the [inventory](flight-validation/score-inventory.md). Recorded differences include disputed measurements. The counts do not measure the chance that a future prediction will be correct.

For an independent comparison, [seal an audit plan](validation-audit.md) before viewing outcomes. Keep original scores, exclusions and corrections separately identifiable. New prospective accuracy claims still require fresh observations and independent verification.

### 1.4 · Team review and handoff

1. In **Design → Revisions**, save a checkpoint and choose **Set up team**. Enter the owner and add one contributor per line. The project dashboard can search, filter and group saved copies by team or owner.
2. Pick your name and check the checkpoint label and time. Comment, reply or request changes. Resolve all requests before recording approval. A new request cancels previous approval. Only that saved checkpoint carries the decision. Missing or mismatched links remain readable without approval.
3. Preview the **Team handoff** before exporting printable HTML or Markdown. Both include names, history and discussion. To continue editing on another machine, share a **complete archive**. Open it under a new library name to preserve the previous copy.
4. Agree who returns the next archive. Copies have no live sync or automatic merge. Names are self-reported and anyone with the file can edit the record. Team review is neither a digital signature nor flight authorization.

Under **Contributor history**, choose **Remove team details** to remove the roster, history and discussions from future saves of that project. Undo restores them. Existing exports and other copies retain their data. Flight-share bundles omit team details and experiment notes, but may contain raw logs and location data.

### 1.5 · Professional maturity

The [workstation guide](workstation-guide.md) covers first use, keyboard navigation, recovery, sharing and updates. The [release review](reviews/v1.5/review.md) covers keyboard access, reduced motion, startup size, recovery after a render failure and desktop update verification. Browser automation cannot establish accessibility compliance or measure novice comprehension. The [first-session study](reviews/integrated-draft/beginner-study.md) remains a separate acceptance step.

### Project file compatibility

The 1.5 development milestone reads earlier projects. Team projects use wire format 1.15.0. Without a team, projects use 1.14.0 when they include experiment notes and 1.13.0 otherwise. Older readers refuse unfamiliar formats. A regular project file carries review messages but leaves the checkpoints behind. Use a complete archive to preserve the links.

Experiment notes belong to the project. Restoring a checkpoint leaves them in place. New checkpoints store their own checkpoint descriptions and omit experiment notes. Previously exported files and older snapshots may still contain private notes.

### Existing tools

- Open **Design → Revisions** to save a checkpoint, branch a variant and compare inputs, recorded results and checks. Older checkpoints may lack check details.
- In **Verify → Flight history** in the flight overlay, link an imported log to a revision and a completed prediction. Save the project to retain the comparison. The evidence ledger can contain raw GPS data. Review it before sharing.
- The [offline audit](validation-audit.md) records predictions, missing measurements, exclusions and reviewed corrections. Its synthetic example exercises the scorer. New blind results still require unseen logs and independent custody.

## 2.0 and staged envelope expansion

> **Execution handoff & consolidated audit reference:** See [2.0 validation realignment & execution handoff](internal/2.0-validation-realignment-plan.md) for the reconciled P0/P1/P2 backlog (Slices 1–7), PR #100 UI/UX invariants to preserve, product demo video v2 fixes, and per-slice verification commands.

Astraea follows **staged envelope expansion** rather than attempting to physically validate every calculation in one release. Peer tools (OpenRocket, RASAero II, RocketPy) stay practical by keeping tight product boundaries—outsourcing motor internal ballistics to certified thrust curves (ThrustCurve, OpenMotor, BurnSim)—publishing one transparent theory reference, warning when a run leaves tested assumptions, and giving users measured mass, CG and drag overrides. Astraea adopts that pragmatic baseline for **2.0** while fixing broken formulas, then uses modern compute and growing flight archives to push past peer validation limits in **2.1+** one axis at a time.

Every user-facing calculation maps to one of three provenance labels:

| Label | Meaning |
| --- | --- |
| **Benchmarked** | Compared against physical flight or wind-tunnel data within a stated Mach and airframe envelope on a tracked engine binary. |
| **Engineering model** | Standard textbook, analytical or cross-code verified model (Barrowman stability, 6-DOF integration, fin flutter, Monte Carlo input dispersion, airbrakes, staging) paired with in-sim regime warnings and user overrides. |
| **Labs** | Unbenchmarked or exploratory tools (propellant equilibrium chemistry, grain regression) explicitly separated from flight-readiness outputs. |

### Step 0 · Validation feasibility map

Before locking 2.0 implementation scope, classify each calculation by the strongest evidence realistically attainable so data-bottlenecked work does not stall shippable improvements:

1. **Formula or numerical fix** — Wrong constants, uncoupled physics or silent fallbacks that require code repair, not new flight tests.
2. **Compute and literature frontier** — Validatable on our own timeline via SU2 RANS/Euler sweeps, digitized NACA/ARCAS wind-tunnel archives, FEA or cross-code benchmarks (OpenRocket, RASAero II, RocketPy, NASA CEA, OpenMotor/BurnSim).
3. **Public flight archives** — Validatable from existing open datasets (DOFPro, RocketPy examples, published university flight logs).
4. **Partner flight and ground-test frontier** — Requires new instrumented flights or hardware tests accumulated over launch seasons.

### 2.0 · Parity+ baseline and safety hygiene

Match or beat OpenRocket and RASAero on the core collegiate workflow while fixing unsafe baseline formulas:

- **Formula hygiene and safety bounds:** Replace air's gas constant (`R = 287 J/(kg·K)`) in black-powder charge sizing (`src/recovery/charges.ts`) with standard 4F BP sizing constants and a mandatory ground-test warning; couple Saint-Robert pressure dependence (`r = a·Pc^n`) in grain regression (`src/propulsion/grainRegression.ts`) or restrict the UI panel to geometry-only (`K_n` and burn-area trace without a pressure curve); remove silent material fallbacks (such as unknown fin-flutter materials defaulting to plywood).
- **Release-binary flight benchmark:** Re-score a living public/collegiate flight corpus plus fresh blind checks on the actual 2.0 release candidate so published accuracy reflects the shipped binary rather than mixed historical builds.
- **Guardrails at point of use:** Surface contextual in-sim regime warnings (Mach > 2.0, steep boattails `L/ΔD < 3`, low-power black-powder flights, legacy drag fallback, high AoA) alongside the three-tier provenance label and clean mass/CG/Cd overrides.
- **Core workflow parity:** Maintain `.ork`/`.rkt` fidelity, expand certified motor database coverage and deliver clean competition-ready flight profile exports.

### 2.1 · Compute and wind-tunnel frontier (merged on `main`)

Completed across 2.1 Tracks 1–4 and Waves 1–5 on unified WASM `6471daa4…`:

- Restored finite-wing supersonic CP travel (`3.61 pp` over 19 ARCAS points) and matched double-wedge sonic bridge (all 4 ARCAS CA bands `< 15%`), plus 24 axisymmetric viscous SST SU2 screening runs and a packaged 3D ARCAS setup ([Wave 4](internal/2.1-validation/wave4-su2-rans-frontier.md)).
- Upgraded 6-DOF rotational dynamics to component-derived dry inertia tensors and physical Barrowman/jet/fin-strip damping, plus strip-integrated `FreeformFinSet` aerodynamics verified on pre-sealed blind `B28` (`−1.98%`).
- Unified 61-flight corpus + standard-day band (Wave 1), phase-separated recovery & GPS/RAOB baseline audit (Wave 2), `B28–B31` blind cohorts + `staging.ts` fix (Wave 3), and NASA CEA2 `16/27` frozen-exit (`<= 0.005%`) + BATES/6-DOF/TN-4197 cross-checks + 10-pill UI provenance audit (Wave 5).

### 2.2 · Calibrated recovery, 3D range safety & multi-class frontier (next multi-wave push)

> **Multi-wave execution plan, license guardrails & binary exit gates:** See [2.2 frontier plan](internal/2.2-frontier-plan.md) for Waves 1–5, Gate 0 vs. Gate 1 criteria, dual-stage range safety, and Apache-2.0 clean-room/ToS compliance rules.

Follows a strict **Prove-It-First** architecture—proving **85–90% out-of-sample landing-zone capture** on unseen blind GPS tracks **before** building the 3D launch-ops map UI—combining collegiate/HPR field needs (single- & dual-stage recovery, offline desert launch sites, live ThrustCurve motors) with civil range-safety practices from public **RCC 321 / FAA Part 450** standards:

- **Wave 1 · Single- & dual-stage recovery, booster/rail physics, DEM touchdown & 6-DOF roll fix:** Add tumbling-airframe crossflow drag under drogue and unrecovered booster (closing Wave 2's `+6.08 m/s` drogue bias), canopy-class `Cd` presets + opening shock & per-section landing kinetic energy (IREC/USLI limits), independent booster main altitude, 30 m Copernicus/USGS DEM terrain touchdown (`z_ground(x, y)`), geodetic `g(h)`/Coriolis & optional high-altitude sustainer thrust gain `(P_sl − P_a)·A_exit`, effective upper-button rail departure speed (IREC §5.3), and the physical fin-strip canted-fin roll torque fix (`six_dof.rs:2937`).
- **Wave 2 (Gate 0) · Pluggable ensemble winds, RCC 321 range-safety trees & blind GPS proof (`B32+`):** Pluggable weather adapter (**Open-Meteo** HRRR 3 km / ICON-D2 / AROME / ECMWF IFS + GEFS/ENS non-commercial default + BYO commercial / **NOAA AWS S3** public-domain archive path) + optional pad handheld-anemometer blend (`0–400 m` AGL); vertically correlated `(u, v)` perturbations; extend `monte_carlo.rs` to **both single-stage and dual-stage (`simulate_staged_flight`)** producing layered **Nominal + Off-Nominal (Drogue-only / Ballistic / Booster / Stage-2 No-Light)** 2D Mahalanobis/KDE `50/85/90/99%` contours + **Variance Attribution** + `P(waiver)`/`P(keep-out hazard)`; **pass ≥ 85–90% capture on `≥ 6–10` unseen SHA-256 pre-sealed blind GPS tracks (`B32+`)** before upgrading provenance or starting Wave 3.
- **Wave 3 (Gate 1) · Offline-ready 3D launch-operations map, live motors, post-flight GPS replay & RSO readiness pack (unlocked by Gate 0):** **MapLibre GL JS** (`BSD-3-Clause`) + **USGS 3DEP / Copernicus DEM / NAIP / Sentinel-2** + **PMTiles** offline caching for zero-cell-service launch sites (Black Rock, FAR, Spaceport America), plus an optional **online-only, non-cached Google Photorealistic 3D Tiles (BYO API key)** visual toggle; dual-stage Booster + Sustainer 3D ribbons, layered Nominal/Off-Nominal contours, Keep-Out Hazards & FAA Waiver/airspace ring, **Hourly Go/No-Go Launch Window**, rail azimuth/tilt centering assist, phone Google/Apple Maps + GPX/KML walk-out handoff, native flight-computer log parsers (**Blue Raven, TeleMetrum/EasyMega, Eggtimer, RRC3, Jolly Logic**) with **actual-vs-predicted 3D GPS track replay**, **ThrustCurve.org REST API** live motors, optional **custom CSV aero-table import** (OpenVSP/CFD bridge), and 1-click **RSO / FAA Waiver / IREC DTEG / USLI Readiness Packet**.
- **Wave 4 · Built-up 1-flight drag calibration, per-regime intervals & decision-margin sensitivity:** Upgrade `CalibrationCard` from legacy to built-up drag with transonic/noise rejection and multi-flight out-of-sample validation (`>= 6` airframes); refit per-regime prediction intervals; ship Verify sensitivity tornado ranking tied to competition/safety margins.
- **Wave 5 · Maximum-accuracy `M 0.0–6.0` aero closure, `0–200 km` space-shot envelope & multi-class blind cohorts (`B35+`):** Second-order shock-expansion/Newtonian bluntness + compressible skin friction + **stagnation/recovery wall-temperature thermal warnings** (`M 3.5–6.0`) + Allen–Perkins nonlinear high-AoA body lift + `0–200 km` upper-atmosphere ceiling (covering BALLS/FAR/university Kármán-line shots peaking `M 5.0–5.5`, staying clear of ITAR `M > 6`); pre-sealed blind cohorts targeting `n >= 3` per class for **dual-stage HPR**, freeform fins (`B28+`), LPR (`B26`, TARC/NAR), steep subsonic boattails (`B25`), clusters, airbrakes, and liquid/hybrid; optional HPC 3D ARCAS anisotropic prism-layer SU2 RANS; followed by **v2.2.0 cross-platform Windows/macOS signed desktop installers & product-QA sign-off**.

### 2.3+ · Structural, parts-library, extended-staging & optimization frontier

- Airframe max-Q bending-moment & coupler structural checks; anisotropic composite (`0°/±45°`) and freeform fin flutter.
- Off-the-shelf vendor component library (LOC, Madcow, Wildman, Blue Tube, Fruity Chutes, Spherachutes, Estes, common altimeters).
- Liquid/hybrid tank CG shift & slosh; three-or-more-stage flight simulation, strap-on pods/tube fins, rail friction & tip-off torque, and complex 3D SRAD grains (`Labs`).
- Multi-variable design optimization, automated design-change feedback with undoable variant previews, and high-rate IMU empirical 6-DOF damping-ratio validation.

## Priority tracks

### Design iteration

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Named design variants** | Branch from a checkpoint and reopen both versions with their inputs and results intact. |
| Merged | **Side-by-side revision comparisons** | Show changed inputs beside changes in apogee, stability, descent and rule checks. Flag results that need a fresh run. |
| Merged | **Flight history by revision** | Link each log to the design that flew and preserve its original prediction after later edits. |
| Planned | **Sensitivity analysis** | Rank the inputs that most affect a selected result and show the range tested for each input. |
| Research | **Multi-variable optimization** | Compare feasible designs with a saved baseline and explain which constraints rule out other options. |

### Accuracy & validation

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Formula hygiene and safety bounds** | 4F BP constants + ground-test warnings, coupled BATES + static-test warning, fail-closed flutter, and 10 audited `ProvenancePill` surfaces (`provenanceAudit.test.ts`). |
| Merged | **Release-binary flight benchmarks** | Unified 2.1 WASM (`6471daa4…`) 61-flight corpus + standard-day band (Wave 1, PR #107), `B28–B31` pre-sealed blind cohorts (Wave 3, PR #110), and `evidence:sync`. |
| Merged | **Time to apogee and descent rates** | Wave 2 (PR #108) separated drogue (`+6.08 m/s`), collegiate main (`−1.51 m/s`), small single-deploy (`0.70 m/s` MAE), and 42 clean touchdowns (`1.05 m/s` MAE); `Recovery` stays `Engineering model`. |
| Planned | **Low-power and steep-boattail tests** | 2.2 Wave 5: B25 (`+19.35 %`), B26 (`−17.06 %`, launch-lug diagnosed in Wave 3), and Wave 4 24-run viscous SST SU2 screening tracked; await unseen blind cohorts (`n >= 3`) per class. |
| Next | **GPS drift and independent checks** | 2.2 Waves 2–3 ([plan](internal/2.2-frontier-plan.md)): Prove 85–90% capture on unseen blind GPS tracks (`B32+`) via pluggable HRRR/ensemble `(u, v)` winds + single/dual-stage RCC 321 nominal/off-nominal 2D contours (Gate 0) before unlocking the offline-ready 3D launch-ops map & RSO pack (Gate 1); `Monte Carlo` stays `Engineering model` until Gate 0 passes. |

### Advanced flight simulation

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Component inertia and roll damping** | 2.1 Track 1 + Wave 5 shipped component-derived dry inertia and physical Barrowman/jet/fin-strip damping; fin-strip canted roll torque fix (`six_dof.rs:2937`) scheduled in 2.2 Wave 1. |
| Merged | **CFD transonic and supersonic aero** | 2.1 Track 4 + Wave 4 cleared all 4 ARCAS CA bands (`< 15 %`), cut 19-pt CP MAE to `3.61 pp`, and completed 24 axisymmetric viscous SST SU2 runs; 3D ARCAS anisotropic prism-layer HPC runs tracked in 2.2 Wave 5. |
| Next | **Recovery and canopy dynamics** | 2.2 Wave 1 ([plan](internal/2.2-frontier-plan.md)): Add tumbling-airframe drogue & booster broadside drag, canopy-class `Cd` + opening shock / per-section kinetic energy, independent booster main alt, and 30 m DEM terrain touchdown; close `+6.08 m/s` drogue and `−1.51 m/s` collegiate main biases before Gate 0 GPS proof. |
| Research | **Three or more stages** | Evaluate extended staging separately from the existing two-stage model. Publish flight comparisons for each supported configuration. |
| Research | **High-altitude and hybrid motors** | 2.2 Wave 5: Check high-altitude atmosphere predictions against reference profiles and evaluate `M > 2.5` and hybrid/liquid propulsion against dedicated blind flight records (`B35+`). |

### Calibration & intelligence

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Prediction vs. flight summaries** | Extend the existing overlay with a phase-by-phase summary of errors and gaps in the log. |
| Merged | **Regime warnings and evidence tags** | 2.0/2.1 Wave 5 shipped contextual in-sim regime warnings and 10 audited 3-tier `ProvenancePill` surfaces (`Benchmarked`, `Engineering model`, `Labs`) verified by `provenanceAudit.test.ts`. |
| Planned | **Automated design feedback** | Preview how a suggested change affects every check. Keep the original variant and make the change undoable. |
| Planned | **Prediction interval refinement** | 2.2 Wave 4: Report how often held-out flights fall inside the interval by flight type, alongside sample size, bias and interval width. |
| Research | **Multi-flight calibration** | 2.2 Wave 4: Upgrade `CalibrationCard` to built-up drag with noise/transonic guards and validate 1-flight out-of-sample transfer across `>= 6` multi-flight airframes. |

Existing two-stage, cluster and airbrake features also need separate blind flight comparisons. Record each configuration independently so that new results apply only to the flights they cover.

## How progress is recorded

- Move completed proposals into the release history when users can reproduce the outcome. Link the release and update the [graphic](roadmap.svg) and [website](../index.html#roadmap).
- Publish the first score, exclusions and corrections together. Once a flight informs a fix, keep it for regression testing and use fresh flights for blind evaluation.
- Expand accuracy claims only for the metrics and flight types supported by new evidence. Astraea remains an engineering design tool. It cannot approve a flight.
