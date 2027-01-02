# Astraea roadmap

[README](../README.md) · [Release history](../CHANGELOG.md) · [Flight evidence](accuracy.md)

**Stable release · 2.5.0** (matching [README](../README.md) and tag `v2.5.0`). Workstation milestones 1.1–1.5, the 2.0 validation realignment, **2.1 & 2.2 frontier physics + range-operations foundations**, **2.3 aerothermal/Max-Q structural screening, 3D/mixed grains + `.ric` import, commercial parts catalog, and A-to-Z QA hardening**, **2.4 Flightline layout, tester guide & feedback flow, Gate 0/1/2 validation plumbing, SRAD 6-DOF bridge, IndexedDB v2, and Rust/TS physics parity fixes**, and **2.5 Classic 3D flight playback, field / recovery radius drift gates, customizable apogee tolerance, and new-user usability polish** are all shipped on `main`. Ongoing prospective field validation (**Gates 0–3 Research Track**) and future engineering waves are tracked below alongside [accuracy.md](accuracy.md) and the open [product QA campaign](reviews/v1.5/product-qa-campaign.md).

![Astraea roadmap through stable 2.5.0 shipped, with Gates 0–3 scientific validation closure and 2.6+ wave next.](roadmap.svg)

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
| **2.0–2.1 · Frontier & realignment** | Formula hygiene (`bpMass` 4F BP, coupled Saint-Robert BATES, fail-closed flutter), 3-tier UI provenance pills, component inertia & physical 6-DOF damping, strip-integrated freeform fins, ARCAS transonic/CP fixes, and `2.1` Waves 1–5 validation on WASM `6471daa4…`. | All 4 ARCAS CA bands `< 15 %`, 19-pt CP `3.61 pp`, standard-day band (`86.2 %` LOAO), blind `B28` liquid+freeform pass (`−1.98 %`), NASA CEA2 `16/27` frozen-exit (`<= 0.005 %`), and phase-separated recovery/GPS/SU2 baselines in [accuracy.md](accuracy.md). |
| **2.2–2.3.0 · Tagged (`v2.3.0`)** | Unified WASM `a7f44c6e…` (drogue/booster tumbling drag, DEM terrain touchdown, effective upper-button rail exit, per-stage nozzle back-pressure, US76 `86–1000 km`), Open-Meteo upper-air winds + Silverman 2D KDE + offline-ready MapLibre 3D `RecoveryMapPanel`, native hardware flight-log parsers, `.ork`/`.rkt`/`.eng` I/O hardening, **Aero → Thermal (`M 0–6`)**, **Aero → Max-Q structures (NASA SP-8007)**, **3D/mixed grains + OpenMotor `.ric` import (`Labs`)**, **Apache-2.0 Commercial Parts Library**, report CSP/escaping, and A-to-Z QA hardening (14 audited `ProvenancePill` sites). | Pre-registered blind cohort `B32–B38` (`B32-B38-BLIND-REPORT.md`) honestly kept all 4 scientific gates on **HOLD** (zero unauthorized `Benchmarked` promotions; motor-matched novel apogee `6/6` in 90% PI, `6.70 %` median `|err|`); outcome-blind intake validator added for future cohorts. |
| **2.4.0–2.4.2 · Tagged (`v2.4.2`) · Flightline, tester guide & deep-check hardening** | Flightline alternate layout, `/guide/` walkthrough videos & visible Feedback button, place-name launch site search, IndexedDB v2 library split, Gate 0/1/2 validation plumbing, SRAD 6-DOF bridge (`Labs`), `.ork` material-mass & descent-rate fixes, OS signing CI, Rust/TS physics parity fixes, and `v2.4.2` deep-check WebGL/Desktop/UI fixes. | 61-flight living corpus re-scored directly (`−15.6 % / +13.4 %` site-temp, `−15.0 % / +14.2 %` standard-day; `85.4 % / 86.2 %` LOAO); Gate 1 held-out split and Gate 2 3-estimator benchmark confirm Gates 0–3 honestly stay on **HOLD** (`Engineering model`) pending fresh field data ([closeout](internal/2.4-validation/finalized-validation-closeout.md)). |
| **2.5.0 · Tagged (`v2.5.0`) · 3D flight playback, field drift gate & usability** | Full 3D flight playback scene in Classic (`FlightWorld` on shared WebGL renderer with camera modes, speed controls, phase-colored trajectory/ground track, event markers, flame/smoke, canopies), optional **Field / recovery radius** nominal & Monte Carlo drift gates in `Verify`, customizable apogee tolerance %, and `#17` unit/mass/recovery/motor-fit usability fixes (`#185`). | Physics and validation provenance unchanged from `v2.4.2`; field drift gates stay explicitly labelled `Engineering model` alongside existing recovery and Monte Carlo disclosures. |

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
| Apogee | Freeform fins (built-up strip integration on `2.1` WASM) | **One blind pass** | Track 3 strip-integrates `FreeformFinSet` polygons directly (`aero_model.rs` wired); `B28` passed (`−1.98%` / `−0.36%`); stays `Engineering model` pending `>= 3` blind vehicles. |
| Apogee | Mach 2.5 and above | **Outside scope** | `−15.6%` (`Proteus 6`) and `−20.3%` (`Qu8k`) on unified WASM `df9e9dce…`; `> 100 km` altitude flagged `Unsupported`. Flagged in Aero and Verify. |
| Descent rate | Main & drogue parachute (56-row audit + `B32–B38`) | **Engineering model (Gate 1 HOLD)** | 2.2 tumbling-airframe drag cut DD drogue bias `+6.08 → −0.35 m/s` (`4.79 m/s` MAE; Gate 1 held-out split `−2.59 m/s` bias / `5.17 m/s` MAE on DD drogue, `−0.84 m/s` / `2.51 m/s` on collegiate main); `B32–B38` amended DD main `0.41 m/s` MAE (`n = 4`), prereg drogue `11.58 m/s` MAE (`n = 2`). |
| Time to apogee, landing drift | Any (dev GPS + `B32–B38`) | **Engineering model (Gate 0 HOLD)** | Dev GPS (`n = 8`): `4/8` KDE 90 % hits (`938 m` median); `B32–B38` retrospective archived-forecast GPS (`n = 2`): `2/2` HIT (`198.8 m` median, LCB `44.7 % < 75 %`, sharpness `1.28× > 0.50×`). Prospective `T − 3 h` launches remain open. |
| Rail-exit speed, in-flight stability | Any | **Numerical and wind tunnel only** | Effective upper-button rail exit shipped in 2.2; no flight comparison for rail-exit speed or in-flight stability. |
| Two-stage, cluster, airbrake, liquid/hybrid | In flight | **Limited (`n < 3`)** | `B28` liquid passed (`n = 1`); `B30–B31` two-stage excluded on log audit; RocketPy `Hedy`/`Halcyon`/`Camões` checked retrospectively only. All class exclusions stay intact. |
| Transonic drag & CP | ARCAS wind tunnel (`2.1` Track 4 + Wave 4) | **CA passed; CP open at M 1.0–1.2** | All 4 ARCAS non-base CA bands `< 15%` (short transonic `13.85%`, combined `11.51%`); 19-pt CP MAE `3.61 pp`, with `M 1.0–1.2` aft excursion still open for 3D prism-layer RANS. |
| Supersonic drag | Wind tunnel & SST screening (`2.1` Wave 4) | **Partial / unvalidated > M 2.5** | 10 axisymmetric viscous SST screening cases (`M 2.5–5.0`) published; lacks base-corrected supersonic flight/tunnel validation above `M 2.5`. |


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

### 2.2 · Calibrated recovery, 3D range safety & multi-class foundations (shipped in `v2.3.0`; scientific gates on separate research track)

> **Multi-wave plan & release gate:** See [2.2 frontier plan](internal/2.2-frontier-plan.md), [v2.2.0 release gate](internal/2.2-validation/v2.2.0-release-gate.md), and [B32–B38 blind report](internal/2.2-validation/B32-B38-BLIND-REPORT.md).

Shipped on unified WASM `a7f44c6e…` with honest `Engineering model` provenance across every unbenchmarked surface (zero unauthorized `Benchmarked` promotions):

- **Recovery, terrain & upper-atmosphere physics:** Tumbling-airframe drogue & booster crossflow drag, effective upper-button rail departure speed, DEM terrain touchdown (`z_ground(x, y)`), per-stage nozzle back-pressure support, physical fin-strip canted-fin roll torque, and US76 upper atmosphere (`86–1000 km`, flagging `> 100 km` rarefied Knudsen flow `Unsupported`).
- **3D range operations & flight-log parsers:** Open-Meteo upper-air wind ingestion, Silverman (1986) variance-preserving 2D KDE contours, offline-ready MapLibre 3D terrain `RecoveryMapPanel` with conditional off-nominal hazard envelopes (`Engineering model`) and GPX/KML handoff, plus native flight-computer log & altimetry parsers (Blue Raven, TeleMetrum/TeleMega, RRC3, PerfectFlite, CATS/EuroC, Eggtimer, companion GPS) and `.ork`/`.rkt`/`.eng` I/O hardening.
- **Calibration screening & blind custody:** Chronological near-pad `padBaroAltAslM` elevation mismatch (`> 150 m`), transonic (`M >= 0.80`), and non-skippable calibrated-apogee self-checks across initial UI fit, event-constrained refit, and Apply (`unavailable` distinguished from `passed`); outcome-blind pre-registration intake validator (`scripts/blind-cohort/validate-prereg-intake.mjs`); all 4 scientific validation gates remain honestly on **HOLD** pending independent prospective evidence below.

### 2.3 · Aerothermal, Max-Q structures, 3D/mixed grains & commercial parts (shipped in `v2.3.0`)

- **Aerothermal Screening (`Aero → Thermal`, `Engineering model`):** Mach `0.0–6.0` steady-state stagnation/adiabatic-wall recovery and Sutton–Graves screening with flight peak-Mach/ISA lookup, material service limits, candidate-model refusal, stale-telemetry badges, and fail-closed refusal above `M 6.0` or on invalid overrides.
- **Max-Q Airframe Bending & NASA SP-8007 Buckling (`Aero → Max-Q structures`, `Engineering model`):** Aerodynamic normal loads, cantilever bending stress, NASA SP-8007 eq. 25 knockdown buckling stress, `< 2.0×` caution banners, and explicit unknown-material / unknown-CNα disclosures.
- **Heterogeneous Mixed-Core BATES, 3D Grains & OpenMotor `.ric` Import (`Design → Motor → Labs`):** Finocyl, Star, Moonburner, C-slot, Rod-and-Tube, End-Burner, and mixed-core/length BATES stacks (`MAX_WEB_SAMPLES = 20,000`), dependency-free `.ric` importer (2 MB pre-read cap, ideal `c*` from `(t, m, k)` tabs, visible warnings), lazy-loaded `BatesPanel`, and full multi-motor `.eng` import with atomic single-step undo.
- **Apache-2.0 Commercial Parts Library (`PartsTree`):** 30 clean-room nominal parts (Estes, LOC Precision, ARR Blue Tube 2.0, Wildman, Madcow, Fruity Chutes, SkyAngle on `projected-inflated` canopy basis aligned with `canopyPresets.ts`), searchable and insertable as a single undoable edit with verified `.astraea.json`/`.ork` round-trips.
- **A-to-Z QA & report security hardening:** Strict CSP (`default-src 'none'; style-src 'unsafe-inline'`) and complete HTML/Markdown escaping in verification reports and Flight Readiness Packets; 14 audited `ProvenancePill` sites; dual independent reviews (GPT-6.3 Astra + Claude Opus 5.5) and visual Playwright QA across breakpoints and themes.

### 2.4+ · Scientific validation closure (Gates 0–3 research track) & next feature wave

Scientific validation gates run on a dedicated research track (preserving frozen historical custody files untouched and preventing unproven accuracy promotions without blocking honestly scoped engineering releases):

#### Scientific Validation Research Track (Gates 0–3)
- **Gate 0 · Prospective GPS & KDE Landing Zones (`Next`):** Keep `supportedNominalTerminal` eligibility tied to native run validity in `monte_carlo.rs` (since 2026-12-24 a flight with only [0.3 s or less at 15–30° incidence](internal/2.4-validation/brief-incidence.md) stays valid); instrument exact committed-path rejection reasons (`phase`, `duration`, `q`, `alpha`); unify production `RecoveryMapPanel` (`eligibleEndpoints`) and benchmark estimators (with a separately labeled all-terminal diagnostic, timeouts excluded); wire `buildBoundaryLayerWindSpreads` and vector-wind spread options into workstation Monte Carlo; verify Silverman KDE covariance numerically; reconcile statistically consistent pilot criteria (`10/10` or `n = 12`, `11/12` ≥ 75% one-sided 80% Clopper–Pearson LCB) and matched `v2.1` sharpness (`<= 0.50×`) before running prospective `T − 3 h` forecast-led cohorts (`n >= 10` pilot → `n >= 20` confirmation for `Benchmarked`).
- **Gate 1 · Recovery Descent Rates (`Next`):** Wire `canopyPresets.ts` nominal vs. projected diameter controls into Recovery UI (preserving imported `.ork` diameter/`Cd` unless the user specifies a documented basis); freeze an airframe-grouped tuning vs. held-out split on the 56-row manifest before estimating any crossflow parameter; require simultaneous passage of all strata plus fresh blind hardware-event-aligned DD flights.
- **Gate 2 · 1-Flight Drag Calibration `cal-e1` (`Planned`):** Benchmark derivative, velocity-column, and velocity/energy-integral coast estimators on controlled synthetic noise + held-out airframes (estimating any shrinkage strictly on training airframes); wire built-up UI calibration only once `>= 6` multi-flight subsonic airframes pass `<= 25 %` abstention, `>= 2.0 pp` MAE improvement, and `<= 2.0 pp` worst-case regression.
- **Gate 3 · Multi-Class & High-Mach Blind Apogee (`Planned`):** Enforce outcome-blind intake screening (`validate-prereg-intake.mjs`) before sealing future cohorts (`B40+`); accumulate `>= 3` fresh qualifying vehicles per class (Freeform fins `1/3`, Two-stage HPR, Airbrakes, Steep boattails, LPR, `M > 2.5`) with zero unexplained misses before widening `validationScope.ts`.

#### Next Engineering Feature Wave (`2.4+`)
- **Monte Carlo Rejection Diagnostics & Uncertainty Attribution (`Next`):** Surface per-run rejection breakdowns and variance attribution (upper wind vs. pad wind vs. canopy `Cd` vs. motor impulse) in `Monte Carlo` and `RecoveryMapPanel`.
- **SRAD Motor → Flight Bridge (`Labs`, `Next`):** One-click load of coupled mixed-core / Finocyl / Star `.ric` motors from `BatesPanel` into the 6-DOF simulator (explicitly badged `Labs · SRAD — not static-fire validated`) plus `.eng` / `.ric` export.
- **Transient Aerothermal & `M 2.5–6.0` Aero Closure (`Planned`):** Upgrade `ThermalPanel` from steady-state peak screening to 1D lumped-capacitance transient wall-temperature integration along the ascent trajectory; implement deferred Wave 5 second-order shock-expansion / modified-Newtonian nose/fin wave-drag refinements & HPC 3D ARCAS anisotropic prism-layer SU2 RANS (`M 0.80–2.00`) gated by cross-code/blind checks.
- **Expanded Parts Library & Manufacturing Exports (`Planned`):** Add commercial centering rings, couplers, rail buttons, avionics sleds, and fin sets to `vendorParts.ts`; laser-cut fin/ring DXF/SVG nesting and printable alignment-jig STL refinements in `Build`.
- **Extended Structures, Staging & Optimization (`Research`):** Anisotropic composite (`0°/±45°`) and freeform fin flutter; liquid/hybrid tank CG shift & slosh; 3+ stage vehicles, strap-on pods/tube fins, rail friction & tip-off torque; multi-variable optimization, automated undoable design-change previews, high-rate IMU 6-DOF damping validation, and optional Google Photorealistic 3D Tiles (pending ToS/mesh-draping review).
- **Platform Trust & Human QA (`Next`):** Native macOS Developer ID signing/notarization + Windows Authenticode installer signing, native macOS Safari/WebKit & packaged desktop installer QA, and human novice / screen-reader walkthroughs ([product-qa-campaign.md](reviews/v1.5/product-qa-campaign.md)).

## Priority tracks

### Design iteration

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Named design variants and comparisons** | Branch from a checkpoint, compare inputs/results side-by-side, and link flight history by revision. |
| Merged | **Commercial parts library (30 parts)** | Search & insert 30 Apache-2.0 nominal parts (Estes, LOC, Blue Tube, Wildman, Madcow, Fruity Chutes, SkyAngle) as one undo step with `.ork` round-trip. |
| Planned | **Expanded parts and DXF/SVG nesting** | Add couplers, centering rings, rail buttons, avionics sleds, fin sets, and laser-cut DXF/SVG nesting in `Build`. |
| Planned | **Automated undoable design feedback** | Preview how a suggested change affects every check as an undoable variant. |
| Research | **Multi-variable optimization** | Compare feasible designs against a saved baseline and explain binding constraints. |

### Accuracy & validation

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **14 provenance pills and intake validator** | 14 audited `ProvenancePill` sites (`provenanceAudit.test.ts`), `B32–B38` blind audit, and outcome-blind intake validator (`validate-prereg-intake.mjs`). |
| Next | **Gate 0 prospective GPS and KDE zones** | Instrument MC rejection reasons, unify production & benchmark estimators, wire boundary-layer/vector wind spreads, and run prospective `T − 3 h` forecast cohorts (`n >= 10` pilot → `n >= 20` confirmation). |
| Next | **Gate 1 canopy basis and recovery rates** | Wire `canopyPresets.ts` nominal/projected basis controls and validate on airframe-grouped held-out splits + fresh blind hardware-event DD flights. |
| Planned | **Gate 2 multi-flight drag calibration** | Compare velocity/energy-integral coast estimators on synthetic noise + held-out airframes (`>= 6` airframes, `<= 25 %` abstention, `<= 2.0 pp` regression). |
| Planned | **Gate 3 multi-class and high-Mach blind** | Accumulate `>= 3` fresh qualifying blind vehicles per class (`Freeform`, `2-stage`, `Airbrakes`, `Steep boattail`, `LPR`, `M > 2.5`) before widening `validationScope.ts`. |

### Advanced flight simulation & structures

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Thermal (M 0–6) and Max-Q SP-8007** | Live `Aero → Thermal` and `Aero → Max-Q structures` panels (`Engineering model`) with fail-closed overrides, stale badges, and material/buckling margins. |
| Merged | **3D/mixed grains and OpenMotor .ric** | Coupled Finocyl/Star/Moonburner/C-slot/mixed-BATES regression + OpenMotor `.ric` importer and multi-motor `.eng` import. |
| Next | **SRAD motor to 6-DOF flight bridge** | Fly `.ric`/3D grain curves in 6-DOF with explicit `Labs` unvalidated-hardware disclosure + `.eng`/`.ric` export. |
| Planned | **Transient thermal and M 2.5–6.0 aero** | 1D transient wall-heating trajectory integration, deferred shock-expansion/modified-Newtonian upgrades, and HPC 3D ARCAS prism-layer SU2 RANS. |
| Research | **Extended staging, composites and slosh** | Anisotropic/freeform fin flutter, 3+ stages, pods/tube fins, rail tip-off, and liquid/hybrid tank CG shift & slosh. |

### Release trust & ecosystem

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Signed updater and strict report CSP** | `TAURI_SIGNING_PRIVATE_KEY` deterministic `latest.json` workflow, strict report CSP & HTML/Markdown escaping. |
| Merged | **A-to-Z Playwright and dual-model QA** | Functional + visual Playwright QA across breakpoints & themes, dual independent reviews (GPT-6.3 Astra + Claude Opus 5.5). |
| Next | **Monte Carlo uncertainty attribution** | Rank wind, canopy `Cd`, and impulse contributions to landing dispersion in `Monte Carlo` & `RecoveryMapPanel`. |
| Next | **OS-native code signing and human QA** | Apple Developer ID notarization, Windows Authenticode signing, native macOS Safari/WebKit & Windows installer QA, and novice/screen-reader walkthroughs. |
| Planned | **Prediction interval refinement** | Report per-class held-out coverage alongside sample size, bias, and interval width. |

Existing two-stage, cluster and airbrake features also need separate blind flight comparisons. Record each configuration independently so that new results apply only to the flights they cover.

## How progress is recorded

- Move completed proposals into the release history when users can reproduce the outcome. Link the release and update the [graphic](roadmap.svg) and [website](../index.html#roadmap).
- Publish the first score, exclusions and corrections together. Once a flight informs a fix, keep it for regression testing and use fresh flights for blind evaluation.
- Expand accuracy claims only for the metrics and flight types supported by new evidence. Astraea remains an engineering design tool. It cannot approve a flight.
