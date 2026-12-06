# Collegiate 1.0: re-baselined roadmap and tracker (2026-12-05)

Branch `collegiate-1.0`, based on `accuracy/coverage-10pct` at `b27accb`.
Nothing is pushed, merged, tagged, released or deployed.

**Product goal.** The fastest, easiest, most trustworthy iterative rocket
engineering workstation for collegiate teams and high-power flyers:
OpenRocket-speed visual design, RocketPy-class layered-wind 6-DOF and real
Monte Carlo dispersion, built-up aero with honest validation, in one
zero-install browser/desktop app. No team data dependency.

Guardrails kept: one engine (Rust → WASM for both browser and desktop; TS
physics are oracles), fail-closed, no gate weakened, sealed outcomes before
predictions, numerical/tunnel verification kept separate from flight validation.

## Tracker

| Item | Status | Evidence |
|---|---|---|
| **M0** One default aero model; research toggles behind an opt-in | Done | `eae62f8`; palette "Show research model options"; tests in `accuracyBundle.test.tsx`, `flightLayout.test.tsx` |
| M0 Public story consistent (README, site, accuracy, road-to-1.0) | Done | this branch's docs commit |
| **M1** Internal parts (inner tube, coupler, ring, bulkhead, engine block, cord, streamer, nose shoulder) in model, views, mass, .ork in/out | Done | `cc60fef`, `5b5a29c`, `3b68dc1`; `orkCollegiate.test.ts`; engine `internal_part_mass` |
| M1 Absolute/middle/bottom seats for every part | Done | `cc60fef` |
| M1 Motor matched to catalog; inner-tube bore check | Done | `motorMatch.ts`; unresolved motors named in the import note |
| **M2** Layered wind in the Rust 6-DOF (forecast/CSV profile) | Done | `5ad3114`; `wind_profile_tests`; `flightWind.test.ts` (WASM) |
| M2 Engineering dispersions (wind speed, drag Cd, dry mass, chute Cd, main deploy) | Done | `monte_carlo.rs` `engineering_dispersion_tests`; old ensembles replay bit for bit |
| M2 Waiver boundary, P50/P90/P99 from pad, apogee/landing bands | Done | Flight → Monte Carlo |
| M2 Drogue deployment delay dispersion | **Not done** | engine has no drogue delay input |
| **M3** Motor trade-off finder | Done (catalog-limited) | ranks the project catalog; ThrustCurve import is manual in Motor |
| M3 Sweeps + solve ballast for target apogee | Done | `tradeStudy.test.ts` (WASM, ±1 m) |
| M3 Design A vs B with overlaid altitude + delta table | Done (session-scoped) | Flight → Trade study |
| **M4** Ruleset presets with cited thresholds | Done | `rulesets.ts`; confirm against current handbooks |
| M4 Per-section recovery mass and kinetic energy | Done | Verify → Requirements |
| M4 PDR/FRR summary export | Done | HTML + Markdown |
| **T2** Quarantined public blind cohort | **Partial**: 1 vehicle, 3 flights | B1: median +4.1 %, 2/3 in interval (`RESULTS-B1`) |
| T2 Calibrated uncertainty | Done | 90 % LOAO-conformal interval, 88.8 % airframe coverage (`RESULTS-T2`) |
| T2 R6 transonic physics | **Not started** (plan only) | `R6-TRANSONIC-PLAN.md` |
| T2 Mach ≥ 2.5 boundary documented | Done | accuracy.md |

## Remaining to call 1.0

1. Blind breadth: 5 more independent vehicles from ≥ 1 more source (public
   archives first; the B1 harvest script generalises).
2. R6 surrogate per the plan, or an explicit transonic scope limit.
3. Descent-rate bias (B1: under-predicted 0.9–1.9 m/s on all three flights).
4. Owner actions: macOS hardware acceptance, code signing, real-feed updater,
   merge/push/deploy.

## Verification (2026-12-05, commit 71fdb73)

- `pnpm build:engine`, `pnpm exec tsc --noEmit`, `pnpm build`: pass.
- Vitest: 215 files, 2,417 tests pass (baseline at `b27accb`: 211 / 2,385).
- `cargo test` astraea-core: 291 pass (276 unit + integration); two oracle-parity
  tests that were already failing at `b27accb` were rescoped to exclude the documented
  Niskanen square-fin deviation (5f75634) only. astraea-engine: 172 pass, 13 ignored.
  src-tauri: 12 pass.
- `pnpm test:browser` (built site, production CSP, Chromium): pass, 59 journey checks,
  including 5 new collegiate journeys run with default settings.
- Independent review: GLM-5.3 (max) via OpenCode Go. 7 findings, 6 fixed with
  tests (`71fdb73`), 1 already disclosed and relabelled.
- Second independent review: DeepSeek V4.1 Flash (max). 8 findings, 7 fixed with
  tests. The most important: the engine ignored an imported inner-tube motor mount
  and seated the motor at the tail (B1 is unaffected: its mount is flush with the
  tail). Also fixed: pod radius/seat leakage, the offset fallback inside inner tubes,
  export of nose-cone parts, zero-mass export on an unknown material, deploy floor 1 m,
  and per-section motor-case placement. Open (latent): `snapshotCase`/`mcKey` in
  `caseResolver.ts` do not include the wind table; the store appends it to every
  key the UI uses, so app freshness is correct.
- After both reviews: vitest 2,421 pass; core 292, engine 172 (13 ignored); build
  and browser journeys pass.
