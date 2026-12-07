# Baseline at branch base `0e6962a` (2026-12-03)

Engine: production WASM rebuilt from the base (`pnpm build:engine`,
2,078,075 B). Toolchain: Node 24, pnpm 12.14.0, Rust stable (throwaway
install under /tmp/astraea-tool). Raw output: `~/rocketry-data/baseline-reports/`.

## Development flight benchmark (`pnpm benchmark:flight`, data root `~/rocketry-data/bench-root`)

| Case | Status | Measured apogee | Simulated | Signed error | Aero path |
|---|---|---:|---:|---:|---|
| Mini DX3 Modified G69N 2017-06-30 #1 | D | 854.5 m | 1146.9 m | **+34.2 %** | calibrated build-up |
| Cosmic Cargo 2986 | D | 291.7 m | 363.5 m | **+24.6 %** | calibrated build-up |
| Top Shot E12 2017-12-14 #1 | D | 309.0 m | 301.4 m | −2.5 % | legacy (freeform fins refused) |
| Adventurer J510W 2021-04-17 | D | 3197.3 m | 3040.4 m | −4.9 % | legacy (freeform fins refused) |
| Emerald Streak (10 flights, BL1 frozen, SC1 non-blind) | E | 201–534 m | — | median **−26.3 %** | legacy (freeform fins refused) |

Timing errors: G69N +1.29 s, Cosmic Cargo +0.52 s, Top Shot −0.69 s,
Adventurer −1.35 s.

## Diagnosis recorded before any method change (G69N, development data)

Accelerometer-integrated apogee 832 m vs barometric 839 m (flight 1), so the
axial channel is usable. Burnout velocity 180 m/s measured vs 216 m/s model;
burn-phase specific force 13.6–14.2 g measured vs 15.5 g model. Coast drag
deceleration ≈ model ×1.2 at equal speed. Most of the +34 % is a delivered
impulse-to-mass shortfall the data cannot attribute to mass or motor. Pad
accelerometer readings across the 11 flights range 0.86–1.06 g, so per-flight
accelerometer velocities are not reliable without a baro cross-check. The 11
measured apogees span 738–970 m (one at 589 m), ≈8 % scatter on identical
inputs.

## RocketPy round 2 (`pnpm validate:round2`, current engine, nominal)

Bella Lui 466.3 m · Andromeda 4151.4 m · Astra 3572.3 m · Cavour 3152.2 m ·
EREBUS-11 2966.3 m · GENESIS 3161.3 m · Lince 3913.6 m · Prometheus 4091.0 m ·
Juno III 2921.4 m · Valkyrie 2317.1 m. (Frozen Oct-2026 predictions at
`31dd544` differ; they are the blind set.) Exit 0.

## ARCAS (`pnpm benchmark:arcas`) — exit 1 (known red gate)

| Band | Body | CA MAE | CP MAE | CP bias |
|---|---|---:|---:|---:|
| Subsonic | short | 11.2 % | 4.3 pp | +4.3 |
| Subsonic | long | 4.9 % | 2.9 pp | +2.9 |
| Transonic | short | **15.7 %** (fails 15 %) | 4.8 pp | −0.3 |
| Transonic | long | 13.8 % | 4.3 pp | +3.5 |
| Supersonic | short | not validated | **5.6 pp** | +3.8 |
| Supersonic | long | not validated | **7.4 pp** | +6.6 |

Against METRICS §2: subsonic CA short 11.2 % fails the 10 % bar; transonic
CA short fails 15 %; supersonic CP fails 5 pp on both bodies.

## Typecheck and unit tests

`pnpm exec tsc --noEmit`: exit 0. `pnpm test`: exit 0, 206 files, 2,356 tests passed.
