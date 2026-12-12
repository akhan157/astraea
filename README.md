<p align="center">
  <img src="docs/screenshots/aero-inputs.webp" alt="Astraea Aero workspace showing the 3D rocket, built-up aero inputs, and fin airfoil controls">
</p>

<h1 align="center">Astraea</h1>

<p align="center">
  <strong>An open-source rocket engineering workstation.</strong><br>
  Design the airframe, fly it in 6-DOF, measure the dispersion, and compare the
  prediction with a real flight — in one browser or desktop app.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <a href="CHANGELOG.md"><img alt="Release: v1.0.0" src="https://img.shields.io/badge/status-v1.0.0-brightgreen"></a>
  <img alt="Engine: Rust + WebAssembly" src="https://img.shields.io/badge/engine-Rust%20%2B%20WebAssembly-5c4ee5">
  <img alt="UI: React + TypeScript" src="https://img.shields.io/badge/UI-React%20%2B%20TypeScript-3178c6">
</p>

<p align="center">
  <a href="https://astraea-5e2.pages.dev/app/"><strong>Open in your browser</strong></a> ·
  <a href="https://astraea-5e2.pages.dev/">Website</a> ·
  <a href="https://github.com/akhan157/astraea/releases/tag/v1.0.0">Desktop downloads</a>
</p>

Astraea is a high-power rocketry workstation with one computational engine for
the browser and the desktop. It covers the whole loop: parametric airframe
design, mass and stability, motor selection, 6-DOF flight, recovery, Monte Carlo
dispersion, and evidence from real flight logs.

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

## Roadmap

[![Astraea roadmap through stable 1.0, followed by design iteration, accuracy and validation, advanced flight simulation, and calibration and intelligence.](docs/roadmap.svg)](docs/roadmap.md)

[Explore the roadmap](docs/roadmap.md) · [Release history](CHANGELOG.md) · [Flight evidence](docs/accuracy.md)

## Screenshots

| Design | Aero |
|---|---|
| ![Airframe design with live stability and mass budget](docs/screenshots/design.webp) | ![Built-up aero inputs and fin airfoil controls](docs/screenshots/aero-inputs.webp) |
| **Flight** | **Verify** |
| ![6-DOF flight timeline with altitude, airspeed, Mach and angle of attack](docs/screenshots/flight.webp) | ![Verification gates including the Tripoli Level 1 landing limit](docs/screenshots/verify.webp) |

**Live sizing.** Drag a dimension slider and the preview follows while you move:
mass, balance, stability, and the built-up aero coefficients update before the
edit is committed. The 3D view keeps the last solved shape on screen while the
next result lands, so the rocket does not disappear mid-drag.

![Dragging the fin-span slider while the 3D view and numbers update](docs/screenshots/live-sizing.webp)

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

**Browser app**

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
[v1.0.0 release](https://github.com/akhan157/astraea/releases/tag/v1.0.0).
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

The browser app and desktop app use the same Rust engine and the same project
format. A `.astraea.json` project opens in either one.

## Project status

- **1.0.0 stable.** The web app is live at
  [astraea-5e2.pages.dev](https://astraea-5e2.pages.dev/); desktop installers
  for Windows, macOS, and Linux are on the
  [v1.0.0 release](https://github.com/akhan157/astraea/releases/tag/v1.0.0). Engineering design tool — not flight approval.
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

The [public roadmap](docs/roadmap.md) tracks milestones. Detailed acceptance
records live under `docs/internal/`.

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
