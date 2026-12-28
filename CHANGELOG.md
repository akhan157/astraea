# Changelog

User-facing changes. Detailed internal engineering notes live in `docs/internal/`.

## Unreleased

Changes on `main` since `v2.5.0`.

## 2.5.0 — 2026-12-28

> **Astraea 2.5.0 — Classic 3D flight playback scene, optional field / recovery radius drift gates, customizable apogee tolerance, and new-user usability fixes (`#185`).** Resolves `#2`, `#14`, and `#17` across Classic and Flightline while keeping Three.js lazy-loaded on the existing shared WebGL renderer. Engineering design tool — not flight approval. Read [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Added

- **Full 3D flight playback scene in Classic (`#2`, `#185`):** Built `FlightWorld` on Classic's shared WebGL renderer (zero extra WebGL contexts; Three.js stays lazy-loaded) with procedural sky and horizon fog, mown ground field, launch pad and inclined rail, range rings and North marker, phase-colored 3D trajectory trail, downwind ground track and drift vector, clickable 3D event markers, exhaust flame and drifting smoke, airframe separation on shock cords with scaled 12-gore canopies, and touchdown settling. Added **`Whole flight` / `Ride along` / `From the pad`** camera modes, **`Auto | 1× | 4× | 10×`** speed controls, **`Full flight`** enabled by default, and color-coded event tick markers directly on the flight scrubber.
- **Field / recovery radius drift gate (`#14`, `#185`):** Added an optional **Field / recovery radius** (`workspace.waiverRadiusM`, metric/imperial aware) in Classic `Mission & Weather` / `MissionInspector` and Flightline `Goal & pad`. Wired nominal drift (`drift_radius`) and Monte Carlo 90% landing-containment (`mc_landing_radius`) checks into `Verify` and `MarginSensitivityDisclosure`, combining with ruleset `driftMaxM` at the stricter threshold without double-counting and linking failures directly to `Recovery` with actionable guidance.
- **Customizable apogee tolerance (`#17`, `#185`):** Added configurable **Apogee tolerance %** (default `5%`, backward-compatible project persistence) alongside unit switcher access in the TopBar `Help` menu (`Display units`).

### Fixed

- **New-user usability, units & recovery clarity (`#17`, `#185`):**
  - Converted remaining hardcoded metric prose and tooltips to the active metric/imperial display units across `LivePreview`, `RecoveryCard`, `Recovery`, `Motor`, `Inspector`, `Shell`, and `projectIo`.
  - Updated `PartsTree` header mass synchronously during edits; computed derived bay packing density from packed chute volume (`packedChutesVolume()`) and show `NOT CHECKED` instead of a false `LOOSE` verdict when packed length is missing; clarified `Empty airframe (no motor)`, single apogee chute wording, and inline `Position from tube front` readouts; and auto-updated diameter-encoded chute names on resize.
  - Added a plain-language summary to `AeroModelProvenanceDialog`, prioritized specific warnings in `Build` export headers/reviews, cleared stale run history and target apogee (resetting `runSequence` with Undo preservation) on geometry-only `.ork`/`.rkt` import, fixed `Motor` `fitOf()` `innerMount` and unflagged-tube oversize checks, flagged `Thrust : weight < 5:1` with an amber caution badge, and added fin-span sensitivity hints near stability bounds.

## 2.4.2 — 2026-12-27

> **Astraea 2.4.2 — Deep-check bugfix release across Flightline, Classic, Desktop/Tauri, WebGL, and Engine/I/O, plus refreshed v2.4 landing page and demo walkthrough.** Supersedes unpublished tag `v2.4.1` with `#183`'s degraded-WebGL probe fix for headless Intel macOS WKWebView. Engineering design tool — not flight approval. Read [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Fixed

- **WebGL fallback probe (`#183`):** Added `isUsableWebGLContext` shader-precision checks (`getShaderPrecisionFormat` for `VERTEX_SHADER` / `FRAGMENT_SHADER` `HIGH_FLOAT`) in `canUseWebGL()` so degraded/headless GPU drivers (e.g., headless macOS Intel WKWebView with Three.js `0.188.0`) fall back cleanly to the labeled 3D-unavailable view without throwing or logging `THREE.WebGLRenderer` console errors.
- **Desktop shell & compliance (`#181`):**
  - Allowlisted Google Maps and Apple Maps walk-out links in Tauri's opener capability and caught `openExternal` rejections cleanly.
  - Added an offline-capable accessible in-app dialog for **Third-Party Notices** on desktop (keeping `<a target="_blank">` on web) and regenerated `public/third-party-notices.txt` with all 467 desktop shell crates from `src-tauri/Cargo.lock` and `@fontsource-variable/*` grouped under Bundled Fonts.
  - Routed Recovery Map GPX and KML exports through `saveProjectTo` (native Tauri Save dialog on desktop) and added offline local `.pmtiles` picking via `pmtiles.FileSource`.
- **Flightline responsive layout, routing & WebGL (`#181`):**
  - Added a `< 720px` desktop-window guard with a rocket summary and `Continue anyway` single-pane fallback; fixed drawer header (`Hide tools` / `Full width`), top-bar (`Display` / `Feedback` / `Help`), bottom telemetry dock (`Checks` / `Goal`), and `Goal & pad` `Mission name` clipping across `1280px`, `1024px`, and `768px`.
  - Wired `Ctrl+K` Command Palette routing in Flightline (`Thermal` → `Heating`, `Flight log overlay` / `Drag calibration` → `Flight logs`, `Open 3D flight playback` → 3D Flight) and updated Flight Card to reflect active layered wind profiles and single-chute `main` deploy altitudes.
  - Backed Flightline `<Stage>` with a two-slot shared `WebGLRenderer` host (`webglcontextlost`/`webglcontextrestored`) to prevent WebKit's 16-context limit leaks, cleared `camera.viewOffset` on `FromTheGround` unmount, and closed/disposed `RealGround` `ImageBitmap` and GPU terrain caches on abort, toggle-off, or unmount.
- **Classic UI, accessibility & reliability (`#181`):**
  - Disclosed sampled telemetry peak alongside `run.summary.maxMach` in `Aero → Thermal` and `Max-Q structures`; fixed Design `Motor` dock tab overlap, `StatusBar` run-status pill truncation, duplicate `"About about"` `aria-label`s, and missing icon-button `aria-label`s; eliminated per-frame Three.js geometry re-allocation in `FlightEffects`; included HTML-escaped `notes` in `buildReadinessPacketHtml`.
  - Bounded GPX XML entity expansion (`maxEntityCount: 64`, `maxTotalExpansions: 10_000`) and enforced `MAX_FLIGHT_LOG_BYTES` pre-read caps on GPX, Altimetry, and SUA imports; wrapped `OfflineSiteCacheManager` `localStorage` access in `try/catch`; cleared rejected promise caches in `getPool()` and `createIndexedDbBackend()` (plus `db.onversionchange`); and guarded non-finite Newton matrix entries in `crates/astraea-core/src/equilibrium.rs` instead of panicking.
- **Public surfaces & dependencies (`#170`, `#175`, `#177`, `#179`, `#180`):**
  - Reshot the 61 s `1080p30` v2.4 demo video (`9.3 MB`) and poster, added the Flightline showcase and v2.2–v2.4 capability cards to the landing page, fixed screenshot dimensions/alt text, updated `/guide/`, `README.md`, `SECURITY.md`, user docs, and issue templates, and upgraded Rust (`sha2 0.11.3`, `tauri 2.12.5`), npm (`react 19.3.1`, `three 0.188.0`, `motion 15.0.3`, `jsdom 31.3.0`), and pinned GitHub Actions (including `tauri-action v1.0.1` + versioned macOS `.app.tar.gz` manifest assembly).

## 2.4.1 — 2026-12-27 (unpublished)

Superseded before publication by `v2.4.2` after `#183` fixed the headless Intel macOS WKWebView `getShaderPrecisionFormat` probe.

## 2.4.0 — 2026-12-27

> **Astraea 2.4.0 — Flightline layout, first-tester walkthrough & feedback flow, Gate 0/1/2 validation plumbing, high-severity Rust/TS/physics fixes, and IndexedDB v2 + runtime/CI speedups.** Engineering design tool — not flight approval. Read [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Added

- **Flightline alternate layout (`#137`, `#138`):** Visual, card-first workstation layout available alongside the current layout (**Try Flightline** in the status bar, or `/app/?ui=flightline`), sharing the exact same project format and Rust/WASM simulation engine.
- **How-to guide & Feedback flow (`#138`):** Added `/guide/` with captioned walkthrough videos for both layouts, first-flight steps, a plain-language glossary, and tester tasks, plus a visible **Feedback** button that opens the prefilled GitHub feedback form or copies notes locally (nothing is auto-sent).
- **Place-name launch site search & expanded motors (`#138`):** Search launch sites by town/place name with unified launch elevation across weather, map, and flight; expanded built-in K–M catalog motors and `"C6-5"` style lookup.
- **2.4 Validation plumbing & SRAD 6-DOF bridge (`#132`):** Gate 0 Monte Carlo rejection diagnostics, vector-wind spreads, and unified `eligibleEndpoints` KDE; Gate 1 canopy nominal/projected converter & airframe-grouped split evaluator; Gate 2 coast-estimator benchmark; SRAD 6-DOF bridge (`Labs`); and desktop OS signing CI scaffolding.
- **Repository maintenance automations (`#169`):** Grouped weekly Dependabot updates (`npm`, `cargo`, `github-actions`), PR dependency review + scheduled `pnpm audit` / `cargo audit`, offline internal doc-link verification, and CI release-preflight checks.

### Fixed

- **Physics & oracle parity (`#135`, `#155`, `#162`):**
  - Elliptical fin CP/CG/axial variance, exact solid/hollow nosecone volumes & centroids (Ogive, Von Kármán, Elliptical), boattail flare pressure drag (`0.0` when `aft >= fore`), delayed upper-stage coast drag, and continuous PowerLaw subsonic drag for `n <= 0.10`.
  - Nozzle geometry validation now includes external `isMotorMount: true` body tubes; double-wedge delta-fin default bevel & `fin_bevel` clamp; follower-tube trailing fin anchor & consecutive expansion/reducer ordering; staged ignition-lockout landing mass/KE; and `.ork` material-mass preservation & descent-rate landing verdicts.
- **Importers, recovery & first-tester usability (`#138`, `#156`):**
  - RockSim `.rkt` `<Xb>`/`<LocationMode>` round-trip, recovery sled cross-bore check (`Math.hypot`) & pre-tube chute reporting, strict GPX `<ele/>`/lat/lon parsing, SRAD timestamp monotonicity, fail-closed fin flutter on invalid atmosphere, and OpenRocket empty stage-delay parsing.
  - Ordinary wind no longer marks runs `"unknown"`; blank rockets have no invented target apogee; `"cal"` and Monte Carlo rings are explained in plain words; freeform fins get a flutter check; resizing a tube keeps its wall; shear-pin over-strength refuses an ejection charge; saved projects fly cleanly when reopened; and Monte Carlo results stay in view after runs.

### Performance & Reliability

- **Runtime & storage (`#141`, `#142`, `#148`–`#151`, `#160`):** Split IndexedDB project library into v2 `summaries` + `slots` stores (atomic migration, zero payload reads on listing), eliminated full-workstation re-renders during playback, skipped idle wait on pad-locked flights, stopped calibrated-drag pass 1 at apogee, hoisted 6-DOF per-flight invariants, code-split `Verify` + `.ork`/`.rkt` parsers, and bounded 2D KDE splats to 6-sigma support.
- **CI & local tooling (`#139`, `#140`, `#143`, `#145`–`#147`, `#152`, `#153`, `#157`–`#159`, `#161`, `#163`–`#168`):** Cut full CI from ~28m50s to ~4m30s (and `Website` deploy from ~14m15s to ~4m45s), parallelized local `pnpm test:browser` (`2.6x`) and `product-qa.mjs` (`2.7x`), added two-tier docs-only PR path filtering, and eliminated 396 redundant 6-DOF runs in `monteCarlo.test.ts` (`pnpm test` `3.0x` faster).

## 2.3.0 — 2026-12-19

> **Astraea 2.3.0 — 2.1/2.2 frontier physics & range-operations workstation, I/O & report security hardening, aerothermal & Max-Q structural screening, 3D/mixed grain ballistics + `.ric` import, and commercial parts library.** Ships the unified WASM engine (`a7f44c6e…`) with recovery/terrain/weather/calibration hardening, Phase 1/2 I/O and blind-validation (`B32–B38`) records, PR #128's 2.3 engineering panels and parts catalog, and PR #130's A-to-Z QA & P0 release-blocker fixes. All new analytical/exploratory surfaces carry honest `Engineering model` or `Labs` provenance pills; no unvalidated `Benchmarked` claims were added. Built-in desktop updates are cryptographically signed; OS-native installer code-signing (macOS Developer ID / Windows Authenticode) and native macOS/Windows installer QA remain separate release-host checks. Engineering design tool — not flight approval. Read [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Added

- **Aerothermal Screening (`Aero → Thermal`, `Engineering model`):** Mounted Mach `0.0–6.0` steady-state stagnation/adiabatic-wall recovery temperature and Sutton–Graves stagnation heat-flux screening (`thermalScreening.ts`) with automatic flight peak-Mach/ISA lookup, interactive Mach/altitude overrides, material service-limit margin table, high-thermal warnings (`M ≥ 3.5`), candidate-model refusal, persistent stale-telemetry badges, explicit fallback disclosures, and fail-closed refusal on invalid overrides or `M > 6.0`.
- **Max-Q Airframe Bending & NASA SP-8007 Buckling Screening (`Aero → Max-Q structures`, `Engineering model`):** Computes aerodynamic normal loads, axial cantilever bending moments, hollow-cylinder bending stress, NASA SP-8007 eq. 25 thin-shell buckling knockdown stress, and per-tube governing safety factors (`< 2.0×` caution banner), failing closed when stability is unavailable or overrides are invalid and disclosing unknown materials, omitted unknown-CNα components, and stale telemetry.
- **Heterogeneous Mixed-Core BATES, 3D Grains & OpenMotor `.ric` Import (`Design → Motor → Labs`):** Extended `grainRegression.ts` with `Finocyl`, `Star`, `Moonburner`, `C-slot`, `Rod-and-Tube`, `End-Burner`, and heterogeneous mixed-core/mixed-length BATES stacks (`simulateCoupledGrainStack`, capped at `MAX_WEB_SAMPLES = 20,000`), paired with a fail-closed dependency-free OpenMotor `.ric` importer (`ricParser.ts`, 2 MB pre-read cap, ideal `c*` derivation from `(t, m, k)` propellant tabs, visible parser warnings) and lazy-loaded `BatesPanel` with locked manual controls while an imported `.ric` is active (preserving `Labs` provenance and SRAD static-test warnings).
- **Apache-2.0 Commercial Parts Library (`PartsTree`):** Curated clean-room nominal catalog (`vendorParts.ts`, 30 parts spanning Estes LPR, LOC Precision kraft, Always Ready Rocketry Blue Tube 2.0, Wildman/Madcow filament-wound fiberglass tubes & 5:1 Von Kármán nose cones, Fruity Chutes, and SkyAngle parachutes, with Fruity Chutes / SkyAngle parachutes explicitly declared on `projected-inflated` diameter basis aligned with `canopyPresets.ts`), searchable and insertable as a single undoable step with verified `.astraea.json` / `.ork` round-trips.
- **2.1 & 2.2 Frontier Physics, Recovery Map & Flight-Log Foundations (`Engineering model`):**
  - Component-level inertia & physical 6-DOF fin-strip damping/roll torque, strip-integrated freeform fins, ARCAS transonic/CP fixes, and US76 upper atmosphere (`86–1000 km`).
  - Tumbling-airframe drogue crossflow drag, effective upper-button rail departure speed, DEM terrain touchdown (`z_ground(x, y)`), and per-stage nozzle back-pressure support.
  - Open-Meteo upper-air wind ingestion, Silverman (1986) variance-preserving 2D KDE iso-probability contours, and offline-ready MapLibre 3D terrain recovery map (`RecoveryMapPanel`) with conditional off-nominal hazard layers (`Engineering model`) and GPX/KML handoff.
  - Native flight-computer log & altimetry parsers (Blue Raven, Altus Metrum TeleMetrum/TeleMega, MissileWorks RRC3, PerfectFlite, CATS/EuroC, Eggtimer, and companion GPS tracks) with honest MSL/AGL/unknown datum provenance and fail-closed touchdown detection.
  - Outcome-blind pre-registration intake validator (`scripts/blind-cohort/validate-prereg-intake.mjs`) for future blind cohorts.

### Fixed

- **Drag calibration screening (`CalibrationCard`, `dragFit.ts`):** Enforced chronological near-pad `padBaroAltAslM` elevation mismatch (`> 150 m`), transonic (`M ≥ 0.80`), and non-skippable calibrated-apogee self-checks consistently across initial UI fit, event-constrained refit, and Apply (explicitly distinguishing `unavailable` evidence from `passed` checks; UI calibration remains legacy-drag gated while built-up `cal-e1` remains evaluated in benchmark scripts).
- **Multi-motor RASP `.eng` import:** Wired `parseRaspEngAll` across workstation motor import paths with shared collision-free key planning and atomic single-step undo so multi-motor `.eng` archives import all motors instead of silently keeping only the first.
- **OpenRocket `.ork` & RockSim `.rkt` interoperability:** Retained parachute `<deployaltitude>` / `<deployevent>` through `.ork` import, `.astraea.json` serialization, and `.ork` export round-trips (eliminating silent `250 m` fallback); hardened streaming gzip bounds, nested override auditing, phantom mass handling, native `<thickness>filled</thickness>` export, and STEP/STL ogive CAD geometry.
- **Report security & visual QA polish:** Added strict CSP (`default-src 'none'; style-src 'unsafe-inline'`) and complete HTML/Markdown escaping across verification reports and Flight Readiness Packets; fixed `719 px` inspector-button clipping, overlapping `Stability Margin(t)` reference labels, truncated Build export card titles, and Aero 7-tab dock spacing.
- **Blind validation & provenance hygiene (`B28–B38`):** Published pre-registered blind validation audits (`B28–B31` and `B32–B38`) with zero unauthorized `Benchmarked` promotions; pinned all 14 production `<ProvenancePill>` call sites in `provenanceAudit.test.ts`.

## 2.0.0 — 2026-12-15

> **Astraea 2.0.0 — validation realignment, workstation overhaul & 60-second walkthrough.** Fixes baseline safety/physics formulas (4F black-powder charge sizing, booster/staged landing gating), unifies the Mach validation ceiling (`≤ M 1.79` blind / `≤ M 2.50` dev) and secondary solver contracts across every tool, adds 3-tier provenance pills (`Benchmarked`, `Engineering model`, `Labs`) and part-sizing guardrails, and ships all 1.1–1.5 workstation, project history, evidence, team review, and reliability milestones. Engineering design tool — not flight approval. Read [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Added

- **3-tier provenance badges & Step 0 Validation Feasibility Map:** Quiet `Benchmarked`, `Engineering model`, and `Labs` pills across Aero, Flight, Verify, Recovery, Calibration, Monte Carlo, and BATES, paired with concise progressive disclosures and `docs/internal/validation-feasibility-map.md`.
- **Part-sizing geometry sanity & scale-aware slider bounds:** Pure physical-fit checks (motor OD/length vs. mount, fin root vs. tube, wall thickness), inline proportions warnings in the airframe inspector, and a live `Part sizing & geometry` check in Verify.
- **Workstation milestones (1.1–1.5):** Guided examples, practice lessons, searchable help center, three workspace detail levels (`Essentials`, `Engineering`, `Research`), project dashboard, named variants, experiment notes, revision comparisons, complete archives, flight evidence inventory, checkpoint-tied team review with printable handoffs, keyboard navigation, WebGL crash recovery, and separate diagnostics download. See the [workstation guide](docs/workstation-guide.md).
- **60-second walkthrough video:** Hosted on the landing page (`#demo`) and linked from `README.md` (`public/landing/astraea-demo.mp4`, 1080p60 with WebP poster and `preload="none"`).

### Fixed

- **4F black-powder ejection charge sizing (`bpMass`):** Replaced air's gas constant (`287 J/(kg·K)` at `2000 K`) with standard empirical 4F black-powder constants (`R = 119.2 J/(kg·K)`, `T = 1837 K`, +20% margin) with ground-test reminders and derived-bay full-tube volume disclosures (~1.47 g instead of ~0.56 g on a 4" × 12" bay with 4× 4-40 shear pins).
- **Failed / timed-out flight & booster landing gating:** Routed landing speed and status consistently through `landingAvailability()` across Verify, PDR/FRR exports, separated boosters (`terminated`), and staged sections, failing closed when any required landing speed is missing.
- **Single Mach validation ceiling & domain-gated apogee bands:** Standardized on `M 1.79` blind flight validation and `M 2.50` development empirical scope everywhere (removing conflicting `3.11` and `3.44` references), and withheld the 61-flight conformal apogee interval whenever `validity !== 'PASS'`, `!enveloped`, staging/airbrakes/clusters are active, or `maxMach > 2.50`.
- **Unified solver contracts & Verify verdicts:** Aligned `LivePreview`, `TradeStudy`/`solveForApogee`, `CopilotAdvisories`, `RunSummary`, `Verify`, Monte Carlo waiver denominators (`X of N requested` + excluded counts), Drag Calibration (including wind-profile applicability key and multi-stage guard), `Aero` legacy-fallback alerts, and fin-flutter gating (no silent plywood fallback on unknown materials; `unknown` on freeform fins).
- **Geometry-only BATES panel (`Labs`):** Restricted `BatesPanel` to analytic `K_n` / burn-area geometry for 2.0, removing the unphysical constant-burn-rate `Pc` readout until pressure-coupled Saint-Robert ballistics (`r = a·Pc^n`) lands in 2.1.
- **Reliability, exports & privacy:** Unified top-bar Save, stale-run freshness indicators, background-worker recovery snapshots, reload-safe browser saves with same-name library confirmation, cross-tab stale rejection, repaired STEP face planes and OpenRocket round trips, distinct `.zip` filenames for evidence bundles, and flight-sharing consent resets.

### Corrected

- **Blind-cohort accuracy claim (`B15–B27`):** Claims on the website, README, workstation, and `docs/accuracy.md` are generated from one audited record (`src/evidence/records/collegiate-b15-b27.v1.json`): 9 vehicles selected after post-unseal audits were within ±10% (mean error +2.41% to +2.51%); 9 of 10 counting the `B25` DM3 miss. The original frozen scorers failed `B15–B22` and `B23–B26`; `B27` was predicted on a frozen test build, not the 1.0.0 release binary. Not a prospective pass rate.
- **Provenance copy accuracy:** Clarified airframe-weighted leave-one-airframe-out coverage (`88.8%`) vs. individual-flight coverage (`70.5%`), removed the outdated `"Identical ≤ M 0.80"` Classic vs. RANS claim, included `drogueDelaySigmaS` in exported Monte Carlo reports, and fixed drift tooltips when layered winds are active.

## 1.0.0 — 2026-12-11

> **Astraea 1.0.0 — stable collegiate & high-power rocketry release.** Removes
> the beta banner, ships the subsonic steep-boattail separation-drag physics fix
> and four real-world OpenRocket / RASP import fixes uncovered during blind
> validation, and publishes the complete SHA-256 pre-sealed blind validation
> record (`B15–B27`, Mach 0.29–1.79: 9/9 clean composite-motor collegiate/HPR
> flights within ±8.8%, +2.45% mean bias, 100% inside the 90% prediction
> interval, including 6/6 transonic/supersonic flights through Mach 1.79 within
> ±7.6%). Engineering design tool — not flight approval. Read
> [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.
>
> **Correction:** the `B15–B27` figures in this entry were wrong; see
> Unreleased (1.0.1) above and [docs/accuracy.md](docs/accuracy.md).

### Added

- **Steep-boattail subsonic separation drag (`RansMatrixA`):** Added textbook
  Barrowman/Niskanen (§3.4.3 Eq. 3.64–3.65) separated-flow subsonic boattail
  pressure drag for steep reducers (`L/ΔD < 3`, gated strictly to the default
  `RansMatrixA` model so `Classic / LegacyOracle` parity remains bit-identical).
- **Complete blind validation record (`B15–B27`, Mach 0.29–1.79):** Published
  SHA-256 pre-sealed blind cohorts `B15–B22` (independently audited by Claude
  Opus 5.5 and GPT-6.2-Sol), `B23–B26` (Mach 0.93–1.79 boattail flights), and
  `B27` (`BYU FAR` Mach 1.59 automated blind verification on the fixed `v1.0.0`
  engine, −6.51% error), with full disclosure of every anomaly and exclusion.

### Changed

- **Promoted to stable 1.0.0:** Removed the top Beta warning banner from the
  workstation shell and updated the landing page, `Model & evidence status`
  panel, exported flight bundles, and documentation to Astraea 1.0.0. Full
  honest accuracy numbers and `"not flight approval"` scope remain visible in
  `Build → Model & evidence status` and `docs/accuracy.md`.

### Fixed

- **OpenRocket `.ork` interoperability (from blind cohort real files):**
  - Accept uncompressed plain-XML `.ork` files directly without requiring ZIP
    re-packing (`B16`, `B24`).
  - Default zero `<aftshoulderthickness>0.0</aftshoulderthickness>` (`B20`) and
    zero `<bodytube><thickness>0.0</thickness>` (`B25`) to positive wall
    thickness while preserving outer diameter.
  - Compute wetted-area-weighted surface roughness across mixed OpenRocket
    finishes instead of part-count mode, preventing small polished parts from
    erasing an unfinished airframe tube (`B25`).
- **RASP `.eng` parser:** Skip bare leading non-numeric column header lines
  (e.g. `Time Thrust`) in thrust-curve files (`B18`).

## 0.16.1 — 2026-12-11

> **Astraea 2.0 workstation UI/UX beta release, not 1.0.** Identical engine and
> workstation build to `0.16.0`; updates the remaining `README.md` beta-version
> label so desktop release preflight and signed desktop packaging succeed
> cleanly. Read [docs/accuracy.md](docs/accuracy.md) before relying on a
> prediction.

### Fixed

- **Release preflight metadata:** Updated the `README.md` top callout beta label
  from `0.15 beta` to `0.16 beta` and cut `v0.16.1` for the signed Windows,
  macOS, and Linux desktop installers (all `0.16.0` Astraea 2.0 UI re-haul,
  staged 3D flight/parachute animation, and student-trial P1 fixes are included).

## 0.16.0 — 2026-12-11

> **Astraea 2.0 workstation UI/UX beta release, not 1.0.** Ships the
> 5-workspace Astraea 2.0 workstation re-haul (`Design`, `Aero`, `Flight`,
> `Verify`, `Build`), staged 3D parachute deployment and thrust-plume flight
> playback, and all 7 P1 usability and engineering-consistency fixes surfaced by
> the student new-user & known-rocket accuracy trial. Core 6-DOF physics and
> calibrated drag remain identical to `0.15.0`. Read
> [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Added

- **Astraea 2.0 5-workspace workstation UI/UX re-haul:** Consolidated the
  workstation into 5 focused workspaces (`Design`, `Aero`, `Flight`, `Verify`,
  `Build`) with 100% exposure of all `v0.12–v0.15` capabilities (moving-CG
  hybrid/liquid motor mass tables, inline Flight launch-site editor, 3-column
  PDR/FRR Build gallery, refreshed dark/light themes, and refreshed landing page
  screenshots).
- **Staged 3D flight playback & parachute deployment animation:**
  - Deterministic multi-phase parachute deployment from recorded run events:
    ejection-charge ring, riser & 12-shroud line stretch, scalloped 12-gore
    ripstop canopy blossom with elastic overshoot, distinct Main (coral-orange /
    white) vs Drogue (amber-gold / slate) palettes, apex spill-hole vent collar,
    gentle breathing & damped pendulum sway, and smooth drogue → main handoff.
  - Smooth 280 ms camera ease on parachute deployment, shortest-arc quaternion
    SLERP telemetry interpolation, thrust-driven nozzle exhaust plume, playback
    speed selector (`0.5× / 1× / 2× / 4×`), live flight-phase badge, and
    `Burnout` / `Drogue` / `Main` quick-jump buttons.
- **Custom-rocket authoring improvements:** Inline part renaming in the
  Inspector header, automatic default-name updates when switching nosecone
  profile or internal part kind, and `"Holds the motor"` (`isMotorMount`)
  support on `Inner tube` motor mounts (taking precedence over outer body tubes
  in `Mount fit`).

### Fixed

- **Aero `RANS-calibrated | Classic` live sweep & transonic `Peak CD`:**
  Aero's Mach charts, KPIs, and 5-row `Aerodynamic inputs` table now query the
  calibrated built-up drag sweep by default (falling back cleanly to legacy on
  unsupported shapes) so toggling `RANS-calibrated` ↔ `Classic` updates Aero
  live; `Peak CD` now scans the transonic/supersonic band instead of reporting
  the `M 0.00` low-Re friction spike.
- **Launch-site temperature validation & Flight layout:** Inline `[-60, 60] °C`
  (`-76 to 140 °F`) pad-temperature validation in `SiteEditor`, unique `useId()`
  form IDs, compact sidebar layout fitting cleanly inside `1440 px` viewports,
  inline untruncated Flight run-error banner, and truncated `ConfidenceSummary`
  pills preventing Flight header overlap into the right sidebar.
- **Verify scorecard consistency & guidance:** Deduplicated overlapping ruleset
  and safety-screen tiles, updated the verdict when safety screens are
  `Unknown` (invalid/out-of-envelope flights), fixed `Fin flutter` unknown
  advice, and replaced the dead-end `"Open the run manifest in Flight"` hint
  with actionable guidance pointing to `Build → Trace JSON`.
- **Polish:** Deduplicated `MachChart` Y-axis ticks on tight ranges (`CNα(M)`)
  and replaced `"under-packed — chute sloshes in bay"` with `"EMPTY · no
  parachute placed in this bay"` when a bay holds zero parachutes.

## 0.15.0 — 2026-12-10

> **Astraea 1.1 beta release, not 1.0.** Upgrades the default transonic and
> supersonic boattail drag model to **Astraea 1.1 RANS-calibrated**, fixes
> OpenRocket rail-button frontal-area parsing, hardens real-world collegiate
> `.ork`/`.rse` imports, and resolves all verified P0/P1 findings from
> independent multi-model physics and UI audits. Subsonic `M ≤ 0.80` drag is
> bit-for-bit unchanged; existing transonic/supersonic projects may see
> different apogee predictions under the new default and can opt back into
> **Classic Rogers/RASAero parity** at any time under `Aero → Aerodynamic inputs`.
> Flight-validated empirical accuracy remains bounded to the recorded corpus
> (`M ≤ 3.11`; collegiate 1.0 scope ends at `Mach 2.5`). Read
> [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Changed

- **Default transonic & boattail model upgraded to Astraea 1.1 RANS-calibrated.**
  The built-up aero default now uses a component-decomposed C¹ transonic S-curve
  (`Mach 0.80–1.05`) and juncture-aware Ackeret supersonic boattail wave-drag
  model (`Mach ≥ 1.05`) trained on 58 local SU2 8.5.0 wall-resolved axisymmetric
  RANS runs plus `NACA RM A57I09` wind-tunnel data — cutting `NACA RM A57I09`
  forebody drag RMSE by `−62.7%` and conical `8°` boattail RMSE by `−75.6%`.
  Subsonic drag for `M ≤ 0.80` is **bit-for-bit unchanged** relative to `0.14.0`.
  To reproduce prior transonic/supersonic numbers for an existing project, switch
  **Transonic & boattail model** back to **Classic Rogers/RASAero parity** under
  `Aero → Aerodynamic inputs` (saved in `.astraea.json` as
  `vehicle.transonicBoattailModel: "classic_oracle"`).
- **OpenRocket `<railbutton>` total-height & stepped frontal-area fix (changes imported rail-guide drag).**
  OpenRocket `<railbutton>` `<height>` is now interpreted as total rail-button
  height with stepped frontal area `od·(base + flange) + id·neck` instead of
  double-counting base/flange thicknesses. Designs re-imported from `.ork` with
  rail buttons will have lower, physically accurate rail-guide drag compared with
  `0.14.0` (e.g., cutting `B14` Wildhorn apogee error from `−21.1%` to `−7.1%`).
  Also normalizes OpenRocket `<finish>` tokens (`finishpolished`, `mirror`,
  `regularpaint`) to Astraea's calibrated roughness presets.

### Fixed

- **Collegiate `.ork` / `.rse` import & calibrated-adapter hardening.**
  - Accepts explicit zero-mass (`0.0 kg`) overrides on mass components,
    parachutes, internal annular parts, and shock cords/streamers while keeping
    total-mass `> 0` and negative-mass fail-closed guards.
  - Resolves multiple altitude- or apogee-deployed OpenRocket parachutes by
    assigning the largest effective drag area as primary main/drogue while
    preserving secondary chutes for mass (and promoting a higher-altitude chute
    when no apogee chute exists) with explicit import disclosure.
  - Collapses `<parallelstage>` side assemblies into a mass-and-CG-preserving
    mass component scaled by `instancecount` (with explicit fail-closed refusal
    of unsupported strap-on motor mounts), and evaluates closed rear cones
    (`aftDiameter == 0`) with the exact Barrowman `L/3` CP limit across Rust and
    TypeScript.
  - Closes unclosed OpenRocket freeform fin outlines vertically to `y = 0` with
    disclosure, omits small 1–2 element protuberance shrouds from calibrated fin
    drag, and absorbs sub-cm / flat interior step transitions into the adjacent
    body run while preserving downstream diameter and manifest disclosure so
    collegiate designs stay on calibrated drag instead of falling back to legacy
    tables.
  - Resolves duplicate interior `.rse`/`.eng` thrust-curve timestamps by
    collapsing identical rows and nudging distinct-value duplicates within the
    open interval to the next sample while rejecting genuinely decreasing
    timestamps.
- **Independent multi-model audit hardening (GPT-6.2-Sol + Claude Opus 5.5).**
  - **6-DOF & staging:** Adaptive/implicit quadratic-drag separated booster
    descent; committed-event staging eliminating post-touchdown `NaN` values and
    isolating upper-stage ignition tilt-lockout on 3-stage stacks; geometric→geopotential
    altitude conversion for the 7-layer US76 fallback atmosphere; contiguous
    staging validation and single-stage removal on 3+ stages.
  - **Geometry & calibrated aero:** Overflow-free `SecantOgive` cone limit as
    `k → ∞`; degenerate zero-length / flat transition guards; curved boattail
    routing (keeping non-conical boattails off the conical Ackeret law);
    upstream-only reducer shielding; booster-only reference area during lower-stage
    flight; trailing fin station calculation fix.
  - **Staleness tracking:** Changing `Transonic & boattail model` now marks
    committed Flight, Recovery, Verify, and Build results stale (`diff.ts`) and
    displays human-readable model labels in `What changed since the last run`.

## 0.14.0 — 2026-12-10

> **Astraea 1.1 beta release, not 1.0.** Extends nosecone geometry, Mach 6.0
> drag/sweep ceilings, 86 km US76 fallback atmosphere, native two-stage
> authoring, multi-fin/canard downwash, ignition tilt-lockout, and jettisoned
> booster trajectories. Flight-validated empirical accuracy remains bounded to
> the recorded corpus (`M ≤ 3.11`; collegiate 1.0 scope ends at `Mach 2.5`;
> transonic `Mach 0.9–1.2` designs with large fins near a boattail carry a
> known 13–15 % high-apogee bias). Read [docs/accuracy.md](docs/accuracy.md)
> before relying on a prediction.

### Added

- **Extended supersonic nosecone profiles (`LV-Haack`, `Power Law`, `Secant Ogive`).**
  Full end-to-end support for `LV-Haack` (Haack `C = 1/3`), `Power Law` (with
  exponent `n ∈ [0, 1]`), and exact rationalized circular-arc `Secant Ogive`
  (with ogive radius ratio `k ≥ 1.0`) across Rust core/calibrated/engine,
  Barrowman CP, mass/wetted-area/CG integration, 3D viewport, STEP/RKT/ORK/JSON
  round-trip, and conditional Inspector controls.
- **Mach 6.0 aerodynamic ceiling & 86 km 7-layer US76 fallback atmosphere.**
  Extended built-up drag tables (37 exact 1/6-Mach stations) and Aero Mach-sweep
  charts/CSV exports (61 stations, `0.0–6.0`) to Mach 6.0 while preserving
  bit-for-bit `M ≤ 4.0` nodes and stating the honest `M ≤ 3.11` empirical
  validation scope inline; unified the 7-layer US Standard Atmosphere 1976
  (`0–86 km`) fallback across calibrated aero and 6-DOF (preserving measured
  sounding / site-anchored precedence and bit-for-bit `0–11 km` behavior).
- **Native two-stage authoring & multi-stage 6-DOF physics.**
  One-click `Add booster stage (2-stage)` and `Forward canards (fin set)` in the
  Parts tree, `S2`/`S1` stage badges, dedicated `Two-stage staging` Inspector
  controls (part stage assignment, sustainer motor, separation & ignition
  delays, and `Remove booster stage`), per-stage burnout/telemetry slicing with
  calibrated drag per stage configuration, and multi-fin / canard NACA Report
  1307 downwash interference in subsonic and supersonic normal-force models.
- **Upper-stage ignition tilt-lockout & jettisoned booster trajectory.**
  Optional zenith tilt lockout threshold (`maxIgnitionTiltDeg`, `0–90°`) with
  explicit `Ignition lockout` flight events and status banners, plus
  post-separation 3-DOF jettisoned booster propagation (ballistic/tumble or
  booster parachute recovery), a `Jettisoned booster landing` summary card, and
  a toggleable dashed booster altitude curve on `Flight → Timeline`.

### Fixed

- **Deterministic release updater manifest assembly (`.github/workflows/release.yml`).**
  Added a post-matrix `finalize-manifest` job (`scripts/assemble-latest-json.mjs`)
  that downloads all 7 signed `.sig` assets, verifies every signature against
  `src-tauri/tauri.conf.json`'s minisign public key ID (`D20343727B047CFA`), and
  atomically uploads a complete 11-platform `latest.json` — eliminating the
  parallel `tauri-action` upload race seen in `v0.13.0`.
- **Two-stage working-session autosave and tilt-lockout JSON persistence.**
  Stopped requesting unsupported `momentArmHistory` on staged flights so
  working-session autosave, Browser Library saves, and `.astraea.json` exports
  succeed cleanly after 2-stage runs, and validated/preserved
  `maxIgnitionTiltDeg` across project JSON round-trips.

## 0.13.0 — 2026-12-09

> **Beta release, not 1.0.** A second, strictly blind cohort (`B7–B14`: 8 new
> collegiate vehicles across 6 universities, 13 flights, Mach 0.28–1.44) is now
> on record alongside `B1–B6`. Every clean nominal measured-mass subsonic
> flight landed within −3.3 % to +5.4 %, overall audited vehicle-weighted bias
> was +2.80 %, and subsonic (`M < 0.80`) 90 % interval coverage was 7/8
> (87.5 %). The full-cohort 1.0 blind gate remains open (5/8 vehicles within
> ±10 %, 10/13 inside the 90 % interval across transonic/supersonic boattail
> cases). Read [docs/accuracy.md](docs/accuracy.md) before relying on a
> prediction.

### Added

- **Aero Mach-sweep charts and CSV export (Aero → Aerodynamic inputs).**
  Interactive full-sweep `CD(Mach)` (power-off vs. power-on) and `CP(Mach)`
  plots with synchronized hover readout, Mach 1 marker, and 1-click CSV
  aero-table export.
- **Chart-first Flight telemetry workbench (Flight → Timeline).** Synchronized
  hover crosshair and readout, toggleable Accel (G), Dynamic pressure (kPa) and
  AoA (°) channels, non-overlapping event strip, 1-click DTEG flight CSV & SVG
  exports, and a Hide/Show 3D pose toggle for full-height telemetry analysis.
- **Light / Launch-Field theme and WCAG AA contrast.** High-contrast paper/slate
  Light theme for direct launch-field sunlight and white-page PDR/FRR reports
  (persisted across reloads via the StatusBar toggle and Command Palette), plus
  lifted dark-mode secondary label contrast (`≥ 5.2:1`).
- **Multi-project Browser Library and offline PWA.** Save, switch, and delete
  up to 20 named project snapshots in IndexedDB from `Project` and the start
  screen, plus a CSP-compliant service worker and standalone web manifest so the
  web app runs 100 % offline at launch fields after one visit.
- **Drogue deployment delay dispersion (`drogueDelaySigmaS`)** in Rust 6-DOF,
  Monte Carlo, and `Flight → Monte Carlo` (bit-for-bit identical replay when
  omitted or `0`).
- **Hierarchical Parts tree and import/preset ergonomics.** Attached fins,
  parachutes, mass items, and internal parts visually nest under their host
  body tube; Verify Altimetry gains a CSV/GPX drag-and-drop zone; Air brakes
  gains a 1-click example table preset.

### Changed

- **OpenRocket fin root fillets accepted with disclosure.** `.ork` files with
  `<filletradius> > 0` now import cleanly while disclosing omitted fillet
  mass/drag in the import report (nonzero `<cant>` remains fail-closed).
- **Competition-named examples say they are practice references.** The
  *NASA Student Launch (practice)* and *Spaceport America (practice)* examples
  are tagged as practice references in the start screen and Mission, and Verify
  explains, while the design is still a copy of one, that it is not tuned to the
  NASA Student Launch or IREC ruleset and why Verify opens on Generic safety
  screens ([#25](https://github.com/akhan157/astraea/issues/25)).
- **Faster cold web startup (−48 % initial JS).** Lazy-loaded Three.js and
  non-initial stages drop the main entry chunk from 1,074 kB to 246 kB, and
  Motor tools visually separate commercial COTS tools from experimental SRAD
  tools.

### Security

- Hardened `.ork` archive extraction with a 64 MiB streaming decompression cap,
  bounded XML entity expansion across `.ork`/`.rkt`/`.rse` parsers, null-proto
  XML object handling, STEP ISO 10303-21 string escaping, blueprint grid / fin
  count / altimetry CSV / ThrustCurve payload bounds, HSTS/COOP/CORP/`form-action 'none'`
  headers, and bumped `serde_json` (`1.0.157`), `url` (`2.5.9`), `rustix`
  (`1.1.6`), and `cookie` (`0.18.3`).
- Scoped `release.yml` and `website.yml` to tag/branch-restricted GitHub
  Environments (`release`, `production-web`) and verified all 11 platform URLs
  and minisign key IDs in `update-feed.yml`.

## 0.12.0 — 2026-12-07

> **Preview release, not 1.0.** The public blind test of the default model is
> now on record and the 1.0 accuracy gate is **not** met: across 6 collegiate
> vehicles from 3 sources, 1 of 6 landed within ±10 % (B1 +4.1 %) and 2 of 9
> scored flights fell inside the 90 % interval. Read
> [docs/accuracy.md](docs/accuracy.md) before relying on a prediction.

### Added

- **Trade studies (Flight → Trade study).** Parameter sweeps with overlay
  charts, a target-apogee solver, a motor finder and an A-vs-B comparison. The
  study is kept while you move between stages; it is not saved in the project
  file, so reloading the app clears it.
- **Competition rulesets (Verify → Requirements).** NASA Student Launch and
  Spaceport America Cup checks, per-section recovery landing energy, and a
  PDR/FRR summary.
- **Staged rockets.** Serial two-stage vehicles import from OpenRocket, save in
  the project file and fly in Flight.
- **Air brakes, hybrid and liquid motors, motor clusters.** Scheduled or
  apogee-targeting drag brakes; motors with mass tables and a moving CG
  (including RockSim `.rse` files); symmetric clusters of identical motors.
- **Measured mass and CG overrides** as first-class inputs, imported from
  OpenRocket overrides.
- **Layered upper-air wind** in the 6-DOF and engineering dispersions (motor,
  mass, Cd, wind) in Monte Carlo.
- **Calibrated apogee interval.** Flight results show a 90 % apogee range from
  leave-one-airframe-out calibration, with the blind result stated beside it.
- **Recovery guidance.** Effective parachute Cd and landing-energy guidance in
  Verify and Recovery, after the blind test showed descent rates
  under-predicted.

### Changed

- **OpenRocket import is close to drop-in:** internal structure, parts inside
  nose cones and transitions, automatic radii, ring bores, parachute mass,
  bottom-seated fins, fin tabs, launch lugs and rail buttons, surface finish,
  and motor matching.
- **One default aero model in the UI.** Research model toggles are behind an
  opt-in palette setting.
- Imperial and SI units across the trade study, rulesets and Monte Carlo.
- **Expand the Flight panel.** The button at the right of the Flight tabs gives
  the panel the full stage height, for reading a trade study or Monte Carlo
  setup whole; press it again to restore.

### Fixed

- Verify no longer marks an over-stable margin (above 3 cal) as a **fail** in
  Requirements while the stability check calls the same margin **Caution**. It
  is a caution in both: safe to fly, worth a look.
- Small and short windows: the stage rail scrolls, the Flight tabs scroll
  sideways, and on phone-width windows the top bar and status bar keep every
  control (Project, Search, Run, Copilot, Inspector, units) reachable.
- The Flight header keeps the first finding's status and **Go to** button on
  screen at 1280 px; the motor catalog shows full designations instead of
  cutting them off.

### Known limits

- Transonic flight on boattailed rockets reads 13–15 % high; this is a stated
  scope boundary, not fixed in this release.
- macOS hardware acceptance, code signing and a real-feed updater run on every
  platform are still open.

Projects saved by 0.10 and 0.11 open unchanged.

## 0.11.1 — 2026-11-17

> **Updating from 0.10.x? Save first.** Before you click **Install and restart**,
> save your project (**Project → Save project file…** or **Save to this
> browser**). 0.10.x does not keep unsaved edits across the restart. From 0.11.0
> on, unsaved work is restored automatically after an update.

### Added

- **Report a problem.** Project menu → **Report a problem…** opens a GitHub bug
  report with the app version and platform filled in. Nothing else is sent; you
  choose what to attach.
- **Update download progress.** While an update downloads, the banner shows
  how far it has got.
- **Save reminder and "What's new"** on the update offer, linking to the
  release notes.

### Changed

- In the desktop app, links such as **How accurate is it?** and the downloads
  page open in your web browser.

No change to the flight model or results: the engine is the same as 0.11.0,
so its accuracy statement still applies (apogee error averaged 5.6 % across 20
published rockets; development data, blind test pending).

## 0.11.0 — 2026-11-16

### Accuracy

- **Built-up axial drag is the default flight model.** On the 20 published
  rockets it was tested against, apogee error averages 5.6 % (18 of 20 within
  ±10 %). This is development data, not a blind result and not a limit; the app
  states that where it shows the figure.
- **Typical-error line.** Flight results show the typical apogee error for the
  flight regime, or withhold it with the stated reason.
- **Shapes the model cannot represent fly legacy drag**, with the reason shown.
  Legacy drag has no blind test on those shapes; in one development comparison
  it predicted about 26 % low on a small rocket with freeform fins.

### Fixed

- A nozzle exit wider than the aft body is refused with a clear error instead of
  a wrong result.
- Extreme or invalid wind no longer traps the engine; the drag ladder falls back
  and says so.
- A motor longer than its mount, and a zero-impulse thrust curve, are refused
  with an error instead of trapping the engine.
- Drag coefficients are rescaled to the solver's reference area, and pressure
  thrust applies only while the motor is thrusting.

### Changed

- Projects with an active legacy-fitted drag calibration stay on legacy drag.
- Flights take about 1.7× longer per case (≈134 ms vs ≈80 ms on the reference
  machine). Accuracy was prioritised over speed.

## 0.10.1 — 2026-11-08

Security update for the desktop app. No changes to the engine or results.

### Security

- **Desktop updater:** the update unpacker's `zip` library moved from 4.6.1 to
  9.4.2 (via `tauri-plugin-updater` 2.14.1), fixing seven advisories about
  archive extraction. Updates were already signature-checked.
- **TLS certificates:** `rustls-webpki` 0.103.16 and `webpki-root-certs` 1.0.11
  stop trusting certificate authorities that browsers have distrusted.
- **Build tooling:** Vite 8.3.6, Vitest 5.1.0 and jsdom 30.1.3; these never
  shipped to users. CI actions are pinned to exact commits.

## 0.10.0 — 2026-11-08 (pre-release)

### Added

- **3D viewport look.** Each part now draws in the colour already stored in the
  design, with a material finish that follows its material — clearcoat for
  fibreglass, carbon and printed plastics, metal for aluminium, matte for
  cardboard and wood — so imported designs without colours still show their part
  boundaries. Thin dark rings mark where hull sections join (`RocketComponent.color`
  wins over the material tone; a selected part keeps the accent and the rest
  dims, and hover never dims anything). The camera auto-frames the whole rocket,
  fins included, at about 80% of the canvas's limiting dimension, refits when the
  length or the canvas size changes without resetting the orbit you set, and
  keeps your zoom. A viewcube sits in the bottom-right corner and still
  re-orients the view when a face is clicked. In Flight the upright,
  attitude-posed rocket is fitted into the canvas area the toolbar, pose readout,
  scrubber and viewcube leave free, so no pose — on the rail, at apogee or at any
  scrubber position — runs under the chrome. Lighting is a hemisphere fill, a key
  light, a cool rim light and a radial glow over the grid, tone-mapped with ACES;
  the floor is clean, with no cast shadow. The Flight pose gets the same
  materials and lighting.
- **Live part sizing.** Dimension rows in the part inspector now have a slider
  alongside the number field. Dragging stages the edit immediately, so mass,
  stability and the built-up aero table update while you drag. The slider range
  follows the current value, mass rows step in grams, the inner diameter cannot
  exceed the outer diameter, and a fin/load/parachute offset is capped by its
  parent tube. A tube's length is also bounded below by the last part attached
  to it, and an existing design that already overflows shows a plain warning
  (on the tube or the part) instead of being rewritten. The 3D view keeps the
  last solved shape while the next stability result lands, so it no longer
  blanks mid-drag, and the CG/CP markers stay on that same shape until the next
  result arrives. Pressing the slider track keeps the window fixed from the
  value before the press instead of jumping to a recomputed range. Typed values,
  the unit-aware scrub, arrow nudges and revert still work.
- **Design inputs carried end-to-end.** Surface finish, forced turbulent flow,
  nozzle exit diameter, body-tube rail guide/lug/launch shoe, and fin airfoil
  section, bevels and leading-edge radius can be set in the editor, saved with
  the project, and are used by the built-up aero model. A fin cross-section of
  "airfoil" maps to Subsonic NACA unless an explicit section is chosen. This
  closes the input-plumbing defect the matched-state diagnostic found; the
  flight path remains held. The Student Launch sample's constant-diameter
  transition is now a body tube with the same geometry and mass, so the beta
  model supports the template.
- **Workstation design pass.** The beta notice is one line, with the full
  statement a click away. Long caveats (launch rail, recovery timing, sharing,
  model status) collapse to a summary with *More*; Build shows short engine
  hashes and a trace summary, with the full hashes and JSON one click away. On
  windows narrower than 1280 px the inspector becomes a drawer, below 1024 px
  so does the parts tree, and phones get a desktop-size notice. Timeline event
  labels no longer overlap: apogee, burnout, main and touchdown are labelled
  first and the rest become ticks with tooltips. The flight readout no longer
  covers the controls, and angle of attack shows "—" while on the rail. Part
  names show in full on hover, the flight-model choice looks like a control,
  and the guided tour no longer covers the mass budget. The examples now aim
  for what they can reach: NASA Student Launch targets 550 m as a practice
  flight (it had shown −61 % against 1,371 m), and the Estes Alpha III park
  flyer targets 300 m (the C6 flies about 1,000 ft). The landing-page
  screenshots were recaptured from this build.

### Changed

- **Screenshots refreshed.** The README and landing-page images were recaptured
  from this build, so they show the collapsed inspector on Airframe and Aero and
  the current 3D look. The capture script measures each stage's workspace and
  dock from the DOM instead of cropping a fixed rectangle, and the README
  live-sizing image now shows a fin-span drag.
- **Flight stage at 1280×800.** The dock under the flight canvas now opens at a
  height that scales with the window — about 38%, floored by what the Monte
  Carlo controls need and capped at 400 px, with a height you drag still winning
  — so the fitted rocket is about 173 px tall on a 1280×800 window instead of
  44 px, and larger than before at 1600×1000. On short windows the flight-model
  chooser and the whole-design readiness line share one row, and the pose readout
  sits in the canvas's bottom band beside the scrubber, so the canvas loses one
  band instead of two. Nothing is removed: every control, value and warning stays
  reachable and keeps its accessible name.
- **Inspector and Aero table, second polish pass.** The inspector now
  auto-collapses when it would only show “Select a part in the tree or the 3D
  view” and opens as soon as a part is selected from the tree, the 3D view, a
  table row, the palette, the tour or a readiness link. A manual open while
  empty stays open, a manual close with content stays closed until the next
  selection, `]` and the toggle keep working, and the drawer still never opens
  over the canvas. The width change takes about 160 ms and is instant with
  reduced motion. Escape first discards staged airframe edits, then clears the
  selection when nothing is staged and no overlay is open. At 1280 the
  mass-budget header stays on one line, the palette shows “Search” with its key
  hint, and the Motor tool tabs no longer wrap. Aero lists body tubes,
  parachutes, mass items and engine-reported zero-CNα parts as dimmed secondary
  rows under “Not lifting surfaces”, with dashes instead of invented zeros, one
  footnote, and the same hover-to-find and click-to-select behaviour.
- **Console polish pass.** Native checkboxes, ranges, selects and disclosure
  triangles now use the console kit while keeping their native roles, names and
  keyboard behaviour. The Aero breakdown stops printing an empty
  “0 parts carry no lift ()” sentence and explains that body tubes and
  parachutes are not lifting surfaces in the subsonic rollup instead of
  presenting their CNα/CP as missing. An unset launch site reads “Not set ·
  sea level standard day assumed” rather than “0 m”, and the compact site form
  uses the inspector’s field/button pattern. Flight’s inspector shows the rail,
  site/wind and main-deploy settings as a read-only summary with an *Edit in
  Mission* action. At 1280×800 the header buttons no longer wrap, the stage
  subtitle stays readable, and mass-budget part names are no longer cut off;
  gate and result reasons wrap instead of truncating. The landing page takes
  its beta version from `package.json` and its screenshots were recaptured.
- **Landing speed uses the cited Tripoli Level 1 limit.** The recovery
  landing-speed gate now checks touchdown speed against the Tripoli Level 1
  certification limit of 35 ft/s (10.67 m/s), with the primary source
  (https://www.tripoli.org/Level1) in the gate reason. The unsourced 20 J
  landing-energy pass/fail gate is gone: whole-vehicle landing energy remains a
  readout, noted as a lumped estimate with no standard threshold.
- **Spaceport America is a practice example.** The bundled example now targets
  5,100 m, which its M1820 motor reaches at the site, instead of claiming
  30,000 ft. The example grid notes that the bundled motor catalog is a small
  certified set and that other motors can be imported from .eng or .rse files.

## 0.9.0 — unreleased

Planned first public release, as a **beta**; not published, superseded by 0.10.0. Apogee was tested blind on one small
subsonic rocket, where predictions ran 6–10 % high; other vehicles and
supersonic flight are not independently validated. Nothing here is flight
approval; see [how accurate it is](docs/accuracy.md). 1.0 requires the accuracy
target and desktop acceptance gates to be met.

### Added

- **Built-up aerodynamic model (beta, panels only).** The Aero panel can
  optionally show a hybrid aerodynamics model built from the researched method:
  the build-up supplies the stability and aero coefficients, while Astraea's own
  total drag is kept over Mach 0.80–1.20 (component breakdown withheld inside
  that band). It is off by default, labelled *hybrid*, and recorded with the
  project and each case. Flight and Monte Carlo still use the legacy model and
  refuse to run while the beta is selected. The method reproduces the reference
  engine's coefficients on its corpus; the hybrid has **not** been validated
  against real flights, and no accuracy claim is made. A provenance page lists
  the published, derived, engine-observed and unvalidated terms and constants.
  Older projects open unchanged. Designs do not yet record surface finish,
  forced turbulent flow, fin bevels or leading-edge radius, or rail guides, lugs
  and launch shoe, so the beta evaluates a smooth, guide-free vehicle and reads
  drag low (8–41 % on nine test designs); the panel and provenance page say so.
- **Third-party notices.** The website footer and the Model & evidence status
  panel now link to a bundled notice file with the full licence texts for the
  fonts, JavaScript libraries and engine crates that ship with the app, plus the
  rights evidence that is still unresolved. It is generated from the installed
  packages and checked for drift; no network access is involved.
- **Share this flight.** In Verify, after importing a flight log, enter the
  rocket's measured liftoff mass and a few launch details and export one
  `.zip` with the log (byte for byte), your project, the motor curve and a
  README on how to send it. Nothing is uploaded. Your imported log is now kept
  when you move between stages (it is not saved in the project file).
- **Calibrate drag to your own flight.** In Verify, import a flight log, fit
  your airframe's drag to its coast phase, and apply the scale to the
  project. Flights, Monte Carlo and the live preview then use it, results
  read *Calibrated* (fitted to one flight, not a validation of the model),
  and it is saved with the project and listed in export traces. Remove it
  to return to the model's own drag.
- **Freeform fin sets.** Supported outlines, given as a list of points, now
  import from OpenRocket (`.ork`), fly, and export to `.ork`, STL, STEP and
  SVG instead of being refused. Mass, stability and drag follow the outline
  (OpenRocket's published Barrowman method). Edit the points as a table in the
  inspector. Fin flutter is not computed for freeform fins. OpenRocket fin
  positions given from the bottom or middle of the tube are now read
  correctly. Project files are now version 1.5.0; older files open unchanged.
- **Experimental candidate flight model (opt-in).** Flight can now be run with
  an explicitly declared candidate model instead of the supported legacy one:
  you state the prescribed CA0, the declarations the adapter requires and the
  curve grid, and the engine runs one bounded request whose query and static
  curves come from the same prepared state. It is experimental and unqualified
  by design: results read *Experimental · unqualified*, the observed-prefix
  maximum is never called a predicted apogee, landing values appear only for a
  real touchdown, and preview, Barrowman stability, copilot flight checks,
  calibration, moment-arm history, KML export, ensembles and cross-model deltas
  are refused rather than filled from the legacy model. Candidate cases save,
  reopen and reload their inputs, keeping the exact dispatched request and the
  executed engine identity. An optional E1 environment profile can be imported
  for the run: it replaces the atmosphere and wind field, is validated and shown
  with its source, datum and validity window, and is archived with the case.
  Project files are now schema 1.12.0; older files open unchanged.
- **Development flight diagnostics.** An opt-in benchmark compares declared
  flight data with the production engine, preserves timing errors, and separates
  ascent/coast/descent where measured boundaries exist. It now includes conditional
  Top Shot and Adventurer reconstructions alongside Cosmic Cargo and Mini DX3.
  See [Contributing](CONTRIBUTING.md) for the command and source requirements.

### Changed

- The beta accuracy statement is now scoped explicitly to the original legacy
  model. The blind-test result (6–10 % high apogee on one small subsonic rocket)
  is unchanged, but the app, landing page and accuracy page now state that this
  evidence does not cover the experimental candidate model.
- Verify's evidence panel is now "Flight evidence" in the app's own style.
  The recovery bay and charge sizing live only in Recovery.
- Desktop release drafts are marked as GitHub prereleases, not stable releases.
- Flight integration now stops adaptive steps at tabulated thrust-curve knots
  and reports localized events at the midpoint of a tighter time bracket.
  New trajectories and engine checksums change; historical runs retain their
  recorded values, and fits tied to another engine checksum remain inactive.
  This is a numerical correction, not a new flight-accuracy claim.

- **More realistic drag for fins.** Fin leading and trailing edges now add
  drag at all speeds (published Barrowman/OpenRocket method). Predicted
  apogees drop slightly for rockets with thick or square-edged fins (Estes
  Alpha III example: 311 → 299 m).

### Fixed

- The desktop app no longer writes a download diagnostic file to the shared temp
  directory. That file recorded export URLs and full destination paths in a
  predictable, world-readable location without an opt-in or size limit, and it
  followed a pre-existing symbolic link. Export downloads still work, including
  the second and later downloads in one session; nothing about the file is logged.
- Drag calibrations now stay tied to the design, motor, launch conditions and
  recorded engine they were fitted against. Changed inputs retain the fit as
  inactive history instead of silently applying its scale; restoring the inputs
  can reactivate it. Unknown or different recorded engines refuse calibrated
  runs, including previews, and saved inputs match the actual dispatched scale.
  Legacy fits remain explicitly unverified; no flight-accuracy claim is added.

- Geometry stability now withholds CP, margin and verdict when the total
  normal-force slope is unsupported or ill-conditioned, rather than using the
  engine's stand-in CP. The copilot reports these quantities as Unknown; the
  aerodynamic-input preview keeps drag visible without presenting that CP.

- Export traces retain the run's recorded event timeline and terminal state.
  The Flight-track export now needs a recorded nominal touchdown and refuses a
  timeout, an abnormal landing or missing terminal evidence, instead of calling
  a final trajectory sample a landing.

- Peak dynamic pressure is now described by what the recorded samples actually
  support. The stated limits are evidenced by synthetic analytic cases: sampling
  and decimation can miss the true peak by an unlimited amount, and rounding can
  make the displayed value exceed it. Neither a magnitude nor a timing error
  bound is claimed.

- Recovery readouts and export traces now come from one output dictionary, so
  the same run reports the same value, unit and confidence everywhere. Export
  traces carry the engine value and its qualification instead of their own
  rounded copy, and descent time is labelled by the clock that actually recorded
  it rather than promoted to a stronger level.

- Saved flight cases retain the run's own bounded display samples, so Saved runs
  can plot a historical trajectory again. Files from before this stay explicit
  that the samples were never retained; they are not rebuilt from the current
  engine.
- Saved flight cases now keep the same versioned output dictionary as the export
  trace: values, units, confidence, unavailable reasons, the native off-nominal
  flag and sampled peak context. Comparisons of two such runs use the selected
  units, the live small-delta suppression and both-record landing availability;
  older summary-only runs stay labelled historical rather than upgraded with
  current defaults. Project files are now schema 1.11.0; older files open
  unchanged.
- Project files can now be saved and reopened up to 64 MB, enough for several
  full flights with retained telemetry. The previous 8 MB limit still protects
  imported OpenRocket, RockSim and motor files. A project over the file limit is
  refused before anything is written, and nothing is lost: the design stays
  open and the browser copy remains a separate, quota-bound option.

- Saved runs retain dispatched inputs and effective motor curves, with explicit
  reload/re-run and protected historical motor/weather references.
- Run and calibration provenance identifies the actual compiled WASM bytes;
  missing legacy checksums remain unknown. Project files migrate to schema 1.6.

- Bounded flight telemetry retains its recorded pressure maximum. Conflicting
  required timestamps or an insufficient cap fail explicitly instead of silently
  losing required samples; continuous-time Max-Q remains unqualified.

- Flight loads preserve signed transition normal-force contributions and their
  moments; undefined normal-force stations fail before use.
- New drag adjustments require source-attributed eligibility review. An explicit
  event-qualified refit excludes contaminated smoothing neighborhoods and stores
  selection provenance; legacy adjustments remain labeled unverified.

- Undo/redo restores imported, replaced and edited motors, including the data
  used by simulations and saved files.
- Switching projects isolates completed runs and late simulation responses.
  Delayed saves and imports cannot overwrite newer document intent or mark
  later edits saved.
- RockSim import preserves tube/transition order. Unsupported mass/CG
  overrides are refused instead of silently discarded; export previews use
  the same refusal rules.
- Drag fitting identifies its vertical-coast assumptions, feature proxies and
  sample support. Its labels distinguish an applied fit from verified accuracy.
- Project files reopen under every name Save suggests (`.astraea.json`,
  `.astraea`, `.json`).
- Projects keep their mission name, target apogee and launch site.
- The save message shows the file that was actually written.
- Exports that include a trace file are saved as `.zip`, not under the
  payload's extension.
- Monte Carlo controls fit on a 1280×800 screen.
- The desktop window fits smaller displays.
- Keyboard shortcuts show Ctrl on Windows and Linux (⌘ on macOS).
- Confidence no longer labels mixed measured/computed mass totals or
  calculated centers of gravity as Measured.
- Export traces distinguish a current run from a passing flight check. A failed
  requirement no longer makes matching inputs look stale or suggests rerunning
  unchanged inputs to clear the failure.
- Weather forecasts use the nearest hour to the selected UTC launch time, show
  that hour, and keep saved wind profiles intact if a new request fails.

## 1.0.0 — 2026-10-18 (unpublished release candidate)

Never published: this release candidate was superseded by 0.9.0, which was planned to ship
the same features as a beta.

- Browser and desktop apps (Windows, macOS, Linux) on one Rust/WebAssembly
  engine.
- Airframe design with live stability, drag and flutter checks.
- Motor library with ThrustCurve.org search, custom motors and grain
  ballistics.
- 6-DOF flight, weather forecasts, dual-deployment recovery and Monte Carlo
  dispersion.
- Altimeter and GPS log import for comparing predictions with real flights.
- OpenRocket, RockSim, motor, STEP, STL, drawing and KML file support.
- Signed in-app updates for the desktop app (signature verification exercised only with a local fixture key; no production signing key or public feed was established).
