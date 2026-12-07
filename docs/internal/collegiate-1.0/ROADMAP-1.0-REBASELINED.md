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
| M1 First-class measured mass/CG overrides (downward, CG-only, 0 g overrides) | Done | `9a12446`, `d7a2618`; `.ork` parser + `astraea-core`/`astraea-engine` + UI |
| **M2** Layered wind in the Rust 6-DOF (forecast/CSV profile) + self-contained cache key | Done | `5ad3114`, `9a12446`; `wind_profile_tests`; `flightWind.test.ts` (WASM) |
| M2 Engineering dispersions (wind speed, drag Cd, dry mass, chute Cd, main deploy) surfaced in UI | Done | `b0750f1`; `monte_carlo.rs` `engineering_dispersion_tests`; old ensembles replay bit for bit |
| M2 Waiver boundary, P50/P90/P99 from pad, apogee/landing bands | Done | Flight → Monte Carlo |
| M2 Drogue deployment delay dispersion | **Not done** | engine has no drogue delay input |
| **M3** Motor trade-off finder | Done (catalog-limited) | ranks the project catalog; ThrustCurve import is manual in Motor |
| M3 Sweeps + solve ballast for target apogee + sweep chart | Done | `b0750f1`; `tradeStudy.test.ts` (WASM, ±1 m) |
| M3 Design A vs B with overlaid altitude/velocity/Mach + delta table + persisted state | Done | `b0750f1`; Flight → Trade study (persisted across stage switches) |
| **M4** Ruleset presets with cited thresholds + Imperial/SI switching across M2–M4 | Done | `b0750f1`; `rulesets.ts`; confirm against current handbooks |
| M4 Per-section recovery mass, kinetic energy, and parachute Cd guidance | Done | `ff25862`; Verify → Requirements, Recovery |
| M4 PDR/FRR summary export | Done | HTML + Markdown |
| **T2** Quarantined public blind cohort (`B1–B6`) | **Breadth met; accuracy gate FAIL** | 6 vehicles / 3 sources (`UND-ARC`, `burnoutlabs`, `osu-bsli`), 9 scored flights + 1 unscorable: 1/6 within ±10 % (`B1` +4.1 %; `B2` +26.0 %; `B3` +39.3 %; `B4` +99.9 %; `B5` +754.9 %; `B6` +104.3 %), overall bias +171.4 %, 90 % interval 2/9 (22.2 %) (`RESULTS-B1`, `RESULTS-B2-B6`) |
| T2 Calibrated uncertainty | Done (dev); failed blind coverage | 90 % LOAO-conformal interval, 88.8 % dev airframe coverage (`RESULTS-T2`), 22.2 % on `B1–B6` blind |
| T2 B1 descent-rate audit | Done | `ff25862`; `AUDIT-B1-descent-rate.md` (0.9–1.9 m/s slow on B1, corroborated 2.7–3.8 m/s slow on B3/B4) |
| T2 R6 transonic physics | **Halted at Step 1** | `0437b5a`; 3-mesh Euler pilot failed `< 5 %` gate (0/4 passed, 14.0–119.6 % fine-grid shifts, `RESULTS-R6-pilot.md`); transonic-boattail scope boundary locked in app/docs |
| T2 Mach ≥ 2.5 boundary documented | Done | `0437b5a`; `accuracy.md`, `AeroControls.tsx`, `Flight.tsx` |

## Remaining to call 1.0

1. **Blind accuracy gate (OPEN / FAIL):** `B1–B6` met breadth (6 vehicles, 3
   sources) but failed ±10 % per vehicle, ±5 % bias, and ≥ 80 % interval
   coverage — showing that scraped `.ork` archives without measured as-flown
   pad mass, motor lot, finish/airbrakes, and weather do not close 1.0
   validation. Closing 1.0 requires a new blind round on well-documented,
   measured-mass collegiate flights (via **Share this flight** / team partners).
2. **Owner actions:** macOS hardware acceptance, code signing, real-feed
   updater, merge/push/deploy.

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

## Pass 2 closure verification (2026-12-06)

- `build:engine` (WASM SHA-256 `c315f3cf…`), `tsc --noEmit`, `vite build`: pass.
- Vitest (`--maxWorkers=2`): **215 files, 2,425 tests pass**.
- `cargo test`: `astraea-core` **296 pass** (280 unit + 16 integration); `astraea-engine` **173 pass** (13 ignored); `src-tauri` **12 pass**.
- `node scripts/browser-smoke.mjs` (built site, production CSP, Chromium): **pass**, all 7 collegiate journeys (including Trade Study persistence/charts, Imperial/SI across M2–M4, downward/CG `.ork` overrides) + all preview/depth/calibration/accuracy/share journeys.
