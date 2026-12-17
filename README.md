<h1 align="center">Astraea</h1>

<p align="center">
  <strong>An open-source rocket engineering workstation.</strong><br>
  Compare designs, review flight data and keep the evidence behind each decision in one project.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <a href="CHANGELOG.md"><img alt="Stable release" src="https://img.shields.io/badge/status-v2.0.0-brightgreen"></a>
  <a href="docs/reviews/v1.5/product-qa-campaign.md"><img alt="1.5 development milestone, QA in progress" src="https://img.shields.io/badge/1.5-QA%20in%20progress-287e99"></a>
  <img alt="Engine: Rust + WebAssembly" src="https://img.shields.io/badge/engine-Rust%20%2B%20WebAssembly-5c4ee5">
  <img alt="UI: React + TypeScript" src="https://img.shields.io/badge/UI-React%20%2B%20TypeScript-3178c6">
</p>

<p align="center">
  <a href="https://astraea-5e2.pages.dev/app/"><strong>Open in your browser</strong></a> ·
  <a href="https://astraea-5e2.pages.dev/#demo">Watch 60 s demo</a> ·
  <a href="https://astraea-5e2.pages.dev/">Website</a> ·
  <a href="https://github.com/akhan157/astraea/releases/tag/v2.0.0">Desktop downloads</a>
</p>

[First five minutes](docs/workstation-guide.md) · [Roadmap](docs/roadmap.md) · [Flight evidence and limits](docs/accuracy.md) · [Changelog](CHANGELOG.md)

![Astraea Design workspace with the project tree, 3D view, stability card and mass budget](docs/screenshots/design.webp)

## 60-second walkthrough

[![Watch the 60-second Astraea walkthrough (Design, 6-DOF Fly, Monte Carlo Landings, Check, Build)](public/landing/astraea-demo-poster.webp)](https://astraea-5e2.pages.dev/#demo)

[Watch on the website](https://astraea-5e2.pages.dev/#demo) · [Direct MP4 (1080p60, 18.8 MB)](https://astraea-5e2.pages.dev/landing/astraea-demo.mp4)

## What’s on main

**The [v2.0.0 release](https://github.com/akhan157/astraea/releases/tag/v2.0.0) is the latest desktop download.** It ships the workstation milestones below plus the 2.0 validation realignment; 2.1 frontier physics and Waves 1–5 end-to-end validation records (unified 2.1 WASM corpus & standard-day band, phase-specific recovery/GPS audits, `B28–B31` blind cohorts, Phase 4b viscous SST SU2 screening, and `16/27` NASA CEA2 frozen-exit cross-checks) are documented in [docs/accuracy.md](docs/accuracy.md) and the [roadmap](docs/roadmap.md).

| Milestone | What you can try on `main` |
| --- | --- |
| **1.1 · Getting started** | Follow a guided example in Essentials. Switch to Engineering or Research without losing the project or its history. |
| **1.2 · Project history** | Save a checkpoint, branch a variant and compare revisions. Move the project and its history together in a complete archive. |
| **1.3 · Evidence** | Look up [recorded flight comparisons](docs/flight-validation/coverage.md) by measurement and engine build. See where observations are missing or disputed. |
| **1.4 · Team review** | Request changes on a specific checkpoint, resolve comments and export a printable handoff. Teams exchange files manually. |
| **1.5 · Reliability and access** | Navigate by keyboard, recover interrupted work and keep the mass budget and stability card visible during edits. |

**Opening a project on another device?** Use compatible builds. Older versions can refuse files containing newer notes or team records. The [save format guide](docs/workstation-guide.md#choose-a-save-format) explains what travels with each copy. Complete archives can contain names, discussion, raw logs and location data.

## Inside the workstation

| Design | Aero |
|---|---|
| ![Design inspector during a slider drag with the mass budget visible](docs/screenshots/live-sizing.webp) | ![Aero workspace with the component inspector and aerodynamic inputs](docs/screenshots/aero-inputs.webp) |
| **Flight** | **Verify** |
| ![Flight playback and timeline](docs/screenshots/flight.webp) | ![Verification scorecard with check results and a caution](docs/screenshots/verify.webp) |

## What it does

- **Design** — edit the airframe in 3D with live mass, balance, and stability.
  Every dimension also has a slider: dragging stages the edit and updates the
  numbers as you move. Parts, materials, wall thickness, fin planforms, and
  measured masses are first class inputs; the 3D view is derived from the part
  tree.
- **Aero** — Barrowman stability and a built-up drag method with explicit inputs
  for surface finish, forced turbulence, nozzle exit, rail guides, lugs, launch
  shoes, fin airfoil sections, bevels, and leading-edge radius.
- **Propulsion** — pick a certified motor, import an `.eng` or `.rse` thrust
  curve, or explore chamber, nozzle, grain, and propellant design panels.
- **Flight** — run 6-DOF ascent and recovery with the surface wind or a
  layered upper-air wind profile (Open-Meteo forecast or your own table);
  Monte Carlo dispersion over wind direction and speed, rail angle, impulse,
  drag Cd, dry mass, parachute Cd and main-deploy altitude, with P10/P50/P90
  apogee and landing speed and containment against your waiver radius.
- **Trade studies** — rank catalog motors against target apogee, rail-exit
  speed and margin; sweep ballast, fin span or deploy altitude; solve ballast
  for a target apogee; compare Design A and B side by side.
- **Verify** — pick NASA Student Launch, IREC 10k/30k, Tripoli L1–L3 or your
  own ruleset (cited thresholds), check per-section landing energy, and export
  a PDR/FRR verification summary; plus stability, flutter, envelope and run
  validity checks with the way to fix each failure.
- **Evidence** — import a flight log, compare it with the prediction, fit drag to
  this rocket's own flight, and export a flight bundle with inputs and provenance.
- **Share** — save `.astraea.json` projects; import OpenRocket designs with
  their internal structure (inner tubes, couplers, centering rings, bulkheads,
  shock cords, nose shoulders) and assigned motor, or RockSim designs; export
  STEP, STL, drawings, CSV, KML, and a flight bundle.

The app is intentionally evidence-first: unsupported imports and model terms are
refused or shown as unknown rather than silently defaulted, and every gate keeps
its threshold, status, and reason in the exported trace.

## Quick start

New to Astraea? The [workstation guide](docs/workstation-guide.md) covers your first session, backups, team review, keyboard navigation and recovery.

**Build the browser app locally**

```sh
git clone https://github.com/akhan157/astraea.git
cd astraea
rustup target add wasm32-unknown-unknown   # the engine is built as WebAssembly
pnpm install --frozen-lockfile
pnpm dev                                    # landing page at http://localhost:5173
```

Open `http://localhost:5173/app/` for the workstation. Use Node.js 24, the pnpm
version pinned in `package.json`, and stable Rust.

**Desktop app**

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for
your OS, then:

```sh
pnpm tauri dev       # development desktop shell
pnpm tauri build     # MSI/NSIS on Windows, bundles on macOS/Linux
```

Prebuilt installers for Windows, macOS and Linux are on the
[v2.0.0 release](https://github.com/akhan157/astraea/releases/tag/v2.0.0).
Installers are not OS code-signed yet; built-in app updates are cryptographically signed.

**Checks**

```sh
pnpm exec tsc --noEmit
pnpm test                                   # engine + Vitest
cargo test --manifest-path crates/astraea-core/Cargo.toml
cargo test --manifest-path crates/astraea-engine/Cargo.toml --locked
pnpm build && pnpm test:browser             # production build + real WASM flight
```

On memory-constrained machines run checks sequentially, cap Rust with
`CARGO_BUILD_JOBS=2`, and cap Vitest with `--maxWorkers=2`. Details are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Architecture

```text
React + TypeScript console (src/console)
        │
        ├── browser  ──► WebAssembly boundary (crates/astraea-engine)
        └── desktop  ──► Tauri IPC ──► astraea-engine
                                           │
                                           ▼
                              astraea-core (Rust)
                              stability · aero · 6-DOF · dispersion
```

- [`crates/astraea-core`](crates/astraea-core) — the single runtime compute path:
  geometry, mass, Barrowman stability, calibrated aero, 6-DOF flight, recovery,
  Monte Carlo, and qualification.
- [`crates/astraea-engine`](crates/astraea-engine) — serialization, commands, and
  the WASM boundary shared by the web and desktop apps.
- [`src/console`](src/console) — the workstation UI: stage rail, part tree,
  workspace, inspector, charts, gates, and evidence panels.
- [`src-tauri`](src-tauri) — the desktop shell; native file dialogs and packaging.
- `src/aero`, `src/sim`, `src/dynamics` — TypeScript oracles used by tests; the
  app never routes a prediction through them.

Browser and desktop builds of the same version share the Rust engine and the `.astraea.json` format. See [project file compatibility](docs/roadmap.md#project-file-compatibility) before moving files between versions.

## Roadmap

[![Stable 1.0, 1.5 in product QA and planned work in design iteration, evidence and simulation](docs/roadmap.svg)](docs/roadmap.md)

The [full roadmap](docs/roadmap.md) distinguishes published releases, work merged into `main` and research. The [QA campaign](docs/reviews/v1.5/product-qa-campaign.md) records reproduced defects, retests and remaining coverage gaps.

## Evidence and release status

<!-- evidence:claim:start (generated from src/evidence/records/collegiate-b15-b27.v1.json; run pnpm evidence:sync, do not edit by hand) -->
> **Astraea 1.0.** Default model: apogee error averaged 5.6% across 20 published
> rockets (18 of 20 within 10%) with site temperature set and the nozzle exit
> set where the design has one, 5.9% (16 of 20) with them blank (development
> data). Blind cohorts B15–B27 (13 vehicles, subset chosen after post-unseal
> audits): 9 selected composite-motor collegiate/HPR vehicles were within ±10%
> on audited readings (mean error +2.41% to +2.51% depending on the B20 and B22
> reading; 9 of 9 inside the 90% interval), including 6 of 6 at Mach 0.93–1.79
> within ±7.6%. Counting the B25 DM3 miss (+27.7% blind, +19.0% after the 1.0
> fix), 9 of 10 were within ±10%. B17 and B21 have disputed comparability and
> B26 (low-power, −17.3%) is out of scope. The original frozen scorers failed
> B15–B22 and B23–B26 and passed B27; predictions used three engine builds, none
> the 1.0.0 release binary. Not a prospective pass rate. Shapes it cannot model
> use legacy drag, which lacks a clean blind comparison on those shapes.
> Engineering design tool — not flight approval. See the [accuracy
> record](docs/accuracy.md) for tested cases and known limits before using any
> number operationally.
<!-- evidence:claim:end -->

- **Desktop platforms.** Windows (MSI/NSIS), macOS (Apple Silicon and Intel `.dmg`),
  and Linux (AppImage, `.deb`, `.rpm`) ship with signed in-app updates via Tauri;
  the browser app runs the identical Rust/WASM engine with zero installation.
- **One default aero model.** Flights use the RANS-calibrated built-up drag
  method at every Mach number with Barrowman stability (CP), plus an optional
  Classic Rogers/RASAero parity toggle. A shape the method cannot model (for
  example unsupported freeform geometry) flies on slender-body drag tables and
  the run says so. Older research models remain available via the command
  palette (**Show research model options**); normal use never needs them.
<!-- evidence:blind-summary:start (generated from src/evidence/records/collegiate-b15-b27.v1.json; run pnpm evidence:sync, do not edit by hand) -->
- **Uncertainty & blind validation.** Each in-range run shows a calibrated 90 %
  apogee interval built from 61 measured flights (split-conformal −12.2 % /
  +15.0 %). Blind cohorts B15–B27 (13 vehicles, subset chosen after post-unseal
  audits): 9 selected composite-motor collegiate/HPR vehicles were within ±10% on
  audited readings (mean error +2.41% to +2.51% depending on the B20 and B22
  reading; 9 of 9 inside the 90% interval), including 6 of 6 at Mach 0.93–1.79
  within ±7.6%. Counting the B25 DM3 miss (+27.7% blind, +19.0% after the 1.0
  fix), 9 of 10 were within ±10%. B17 and B21 have disputed comparability and B26
  (low-power, −17.3%) is out of scope. The original frozen scorers failed B15–B22
  and B23–B26 and passed B27; predictions used three engine builds, none the 1.0.0
  release binary. Not a prospective pass rate. Above Mach 2.5 predictions run
  about 12 % low and are outside the validated range.
<!-- evidence:blind-summary:end -->
- **Rulesets** cite their source documents; confirm the thresholds against
  your own year's handbook.
- **No vendor software, binaries, or sample flight data are shipped.** Development
  flight diagnostics stay outside the repository and are opt-in.

## Contributing

Correctness and honest evidence come before features. Physics changes need a
cited method or an independent comparison, and fail-closed behavior is the
default. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the one-engine rule,
and the review checklist.

- [Report a bug or simulation difference](https://github.com/akhan157/astraea/issues)
- [Security policy](SECURITY.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Changelog](CHANGELOG.md)
- [Accuracy and validation](docs/accuracy.md)

## License

Apache-2.0. See [LICENSE](LICENSE).
