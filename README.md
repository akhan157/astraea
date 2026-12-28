<h1 align="center">Astraea</h1>

<p align="center">
  <strong>An open-source rocket engineering workstation.</strong><br>
  Compare designs, review flight data and keep the evidence behind each decision in one project.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <a href="CHANGELOG.md"><img alt="Stable release: v2.5.0" src="https://img.shields.io/badge/release-v2.5.0-brightgreen"></a>
  <img alt="Engine: Rust + WebAssembly" src="https://img.shields.io/badge/engine-Rust%20%2B%20WebAssembly-5c4ee5">
  <img alt="UI: React + TypeScript" src="https://img.shields.io/badge/UI-React%20%2B%20TypeScript-3178c6">
</p>

<p align="center">
  <a href="https://astraea-5e2.pages.dev/app/"><strong>Open in your browser</strong></a> ·
  <a href="https://astraea-5e2.pages.dev/app/?ui=flightline">Try Flightline</a> ·
  <a href="https://astraea-5e2.pages.dev/#demo">Watch 60 s demo</a> ·
  <a href="https://astraea-5e2.pages.dev/">Website</a> ·
  <a href="https://github.com/akhan157/astraea/releases/tag/v2.5.0">Desktop downloads</a>
</p>

[How to use it (video and guide)](https://astraea-5e2.pages.dev/guide/) · [First five minutes](docs/workstation-guide.md) · [Roadmap](docs/roadmap.md) · [Flight evidence and limits](docs/accuracy.md) · [Send feedback](https://github.com/akhan157/astraea/issues/new?template=feedback.yml) · [Changelog](CHANGELOG.md)

![Astraea Design workspace with the project tree, 3D view, stability card and mass budget](docs/screenshots/design.webp)

## 60-second walkthrough

[![Watch the 60-second Astraea walkthrough (Design, 6-DOF Fly, Monte Carlo & 3D Terrain Landings, Check & Build, Flightline)](public/landing/astraea-demo-poster.webp)](https://astraea-5e2.pages.dev/#demo)

[Watch on the website](https://astraea-5e2.pages.dev/#demo) · [Direct MP4 (1080p30, 9.3 MB)](https://astraea-5e2.pages.dev/landing/astraea-demo.mp4)

## What’s on main

**[Open Astraea in your browser](https://astraea-5e2.pages.dev/app/)** for the newest version. The [v2.5.0 release](https://github.com/akhan157/astraea/releases/tag/v2.5.0) is the latest desktop download. What has and has not been validated is in [docs/accuracy.md](docs/accuracy.md); what comes next is in the [roadmap](docs/roadmap.md).

| Milestone | What you can try on `main` |
| --- | --- |
| **1.1 · Getting started** | Follow a guided example in Essentials. Switch to Engineering or Research without losing the project or its history. |
| **1.2 · Project history** | Save a checkpoint, branch a variant and compare revisions. Move the project and its history together in a complete archive. |
| **1.3 · Evidence** | Look up [recorded flight comparisons](docs/flight-validation/coverage.md) by measurement and engine build. See where observations are missing or disputed. |
| **1.4 · Team review** | Request changes on a specific checkpoint, resolve comments and export a printable handoff. Teams exchange files manually. |
| **1.5 · Reliability and access** | Navigate by keyboard, recover interrupted work and keep the mass budget and stability card visible during edits. |
| **2.0–2.1 · Frontier physics & provenance** | 3-tier UI provenance pills (`Benchmarked` / `Engineering model` / `Labs`), component inertia & physical 6-DOF fin-strip damping, strip-integrated freeform fins, ARCAS transonic/CP fixes, and NASA CEA2 frozen-exit verification. |
| **2.2 · Range ops & recovery map** | Tumbling drogue & booster drag, DEM terrain touchdown, effective upper-button rail exit, US76 `86–1000 km`, Open-Meteo upper-air winds, Silverman 2D KDE contours, offline-ready 3D terrain `RecoveryMapPanel`, and native flight-computer log parsers. |
| **2.3 · Thermal, structures, grains & parts** | `Aero → Thermal` (`M 0–6`), `Aero → Max-Q structures` (NASA SP-8007), 3D/mixed grains & OpenMotor `.ric` import (`Labs`), 30-part Apache-2.0 Commercial Parts Library, and CSP-hardened reports. |
| **2.4 · Flightline, tester guide & hardening** | Alternate **Flightline** layout (`Try Flightline` / `/app/?ui=flightline`), `/guide/` walkthrough videos, visible **Feedback** button, place-name launch site search, IndexedDB v2 library split, Gate 0/1/2 validation plumbing, and Rust/TS physics parity fixes. |
| **2.5 · 3D flight playback, drift gate & usability** | Full 3D flight playback scene in Classic (`Whole flight` / `Ride along` / `From the pad` cameras, trajectory/ground-track/event markers, exhaust, canopies), optional **Field / recovery radius** nominal & Monte Carlo drift gates, customizable apogee tolerance, and new-user unit/mass/recovery usability polish. |

**Opening a project on another device?** Use compatible builds. Older versions can refuse files containing newer notes or team records. The [save format guide](docs/workstation-guide.md#choose-a-save-format) explains what travels with each copy. Complete archives can contain names, discussion, raw logs and location data.

## Inside the workstation

| Design | Aero |
|---|---|
| ![Design inspector during a slider drag with the mass budget visible](docs/screenshots/live-sizing.webp) | ![Aero workspace with the component inspector and aerodynamic inputs](docs/screenshots/aero-inputs.webp) |
| **Flight** | **Verify** |
| ![Flight playback and timeline](docs/screenshots/flight.webp) | ![Verification scorecard with check results and a caution](docs/screenshots/verify.webp) |

## What it does

- **Two layouts & guided onboarding** — switch anytime between the Classic
  workstation (`/app/`) and the **Flightline** layout
  ([`/app/?ui=flightline`](https://astraea-5e2.pages.dev/app/?ui=flightline))
  without losing edits or runs; watch side-by-side walkthroughs in the
  [interactive guide](https://astraea-5e2.pages.dev/guide/) and share notes via
  the in-app **Feedback** button.
- **Design** — edit the airframe in 3D with live mass, balance, and stability,
  or insert from the 30-part Apache-2.0 Commercial Parts Library (Estes, LOC,
  Blue Tube 2.0, Wildman, Madcow, Fruity Chutes, SkyAngle). Every dimension has
  a live slider; parts, materials, wall thickness, fin planforms, and measured
  masses are first-class inputs.
- **Aero, Thermal & Structures** — Barrowman stability, RANS-calibrated built-up
  drag (with strip-integrated freeform fins and Classic parity toggle),
  `Aero → Thermal` (`M 0–6` stagnation/recovery heating), and
  `Aero → Max-Q structures` (bending & NASA SP-8007 thin-shell buckling).
- **Propulsion** — pick a certified motor, import single or multi-motor `.eng` /
  `.rse` thrust curves, or explore chamber, nozzle, propellant chemistry, 3D /
  mixed-core grains, and OpenMotor `.ric` import in `Labs`.
- **Flight & 3D Recovery Map** — set your launch site via place-name search, run
  6-DOF ascent and recovery with surface wind or layered Open-Meteo upper-air
  wind profiles, DEM terrain touchdown, and Monte Carlo dispersion with
  Silverman 2D KDE iso-probability contours, offline-ready 3D terrain
  `RecoveryMapPanel`, keep-out/waiver polygons, and GPX/KML walk-out handoff.
- **Trade studies** — rank catalog motors against target apogee, rail-exit
  speed and margin; sweep ballast, fin span or deploy altitude; solve ballast
  for a target apogee; compare Design A and B side by side.
- **Verify** — pick NASA Student Launch, IREC 10k/30k, Tripoli L1–L3 or your
  own ruleset (cited thresholds), check per-section landing energy, and export
  CSP-hardened PDR/FRR verification summaries and Flight Readiness Packets.
- **Evidence** — import native flight-computer logs (Blue Raven, TeleMetrum /
  TeleMega, RRC3, PerfectFlite, CATS, Eggtimer, GPS tracks), compare phase by
  phase against predictions, and inspect honest `Benchmarked` /
  `Engineering model` / `Labs` provenance pills.
- **Share** — save `.astraea.json` projects and portable archives; import
  OpenRocket (`.ork`, retaining internal parts, overrides, deploy altitudes, and
  motor) or RockSim (`.rkt`); export STEP, STL, drawings, CSV, GPX, KML, and
  flight bundles.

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
[v2.5.0 release](https://github.com/akhan157/astraea/releases/tag/v2.5.0).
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

[![Astraea roadmap through stable 2.5.0 shipped, with Gates 0–3 scientific validation closure and 2.6+ wave next](docs/roadmap.svg)](docs/roadmap.md)

The [full roadmap](docs/roadmap.md) distinguishes published releases, work merged into `main` and research. The [QA campaign](docs/reviews/v1.5/product-qa-campaign.md) records reproduced defects, retests and remaining coverage gaps.

## Evidence and release status

<!-- evidence:claim:start (generated from src/evidence/records/collegiate-b15-b27.v1.json; run pnpm evidence:sync, do not edit by hand) -->
> **How accurate is it?** On 61 measured flights of 26 rockets used to develop
> it, predicted apogee was off by 7–10% on average, depending on speed. The 90%
> range shown with a result is optimistic: tested on rockets it had not seen, it
> held 85% of flights averaged by rocket and 70% counted flight by flight. In
> blind tests, where the prediction came first, 9 of 10 comparable flights up to
> Mach 1.79 were within ±10%. Those flights were chosen after an audit; the
> original automatic scoring failed 2 of 3 groups. In the newest blind group, 2
> of 5 flights fell inside the 90% range as registered. Recovery, landing areas
> and speeds above Mach 2.5 are not validated. Engineering design tool, not
> flight approval. See the [accuracy record](docs/accuracy.md) for every test,
> miss and dispute.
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
- **Uncertainty.** Results inside the tested range show a 90 % apogee range built from measured flights. The
  [accuracy record](docs/accuracy.md) lists every blind test, miss and dispute.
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

- [Share feedback](https://github.com/akhan157/astraea/issues/new?template=feedback.yml)
- [Report a bug or simulation difference](https://github.com/akhan157/astraea/issues)
- [Security policy](SECURITY.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Changelog](CHANGELOG.md)
- [Accuracy and validation](docs/accuracy.md)

## License

Apache-2.0. See [LICENSE](LICENSE).
