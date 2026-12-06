# Audit: B1 Main Descent-Rate Bias (2026-12-05)

## Finding
In `RESULTS-B1-und-arc-blind.md`, Astraea under-predicted main parachute descent speed on all three UND-ARC 2023 flights by 0.88–1.88 m/s (15–32% slower → ~44% landing kinetic energy under-prediction).

## Root-Cause Audit

| Flight | Design `.ork` | Main chute in `.ork` | OpenRocket `groundhitvelocity` | Astraea `mainDescentMps` | Measured (Primary / Secondary) | Implied flight $C_d$ (on flat $\frac{\pi}{4}D^2$) |
|---|---|---|---:|---:|---:|---:|
| B1-FRR | `NASA_Rocket_FRR_L1420_Nose_Shift.ork` | D = 3.658 m (12 ft), $C_d = 0.80$ | 5.14 m/s | 5.28 m/s | 6.76 / 6.76 m/s | 0.49 |
| B1-FS2 | `NASA_Rocket_V3_L1420.ork` | D = 4.572 m (15 ft), $C_d = 1.00$ | 3.97 m/s | 4.07 m/s | 4.95 / 4.92 m/s | 0.68 |
| B1-NSL | `NASA_Rocket_V3_L1420.ork` (primary) | D = 4.572 m (15 ft), $C_d = 1.00$ | 3.97 m/s | 4.05 m/s | 5.94 / 5.85 m/s | 0.47 |
| *(ref)* | `NASA_Rocket_V4_L1420.ork` (downward override, unblocked in Pass 2) | D = 3.658 m (12 ft), $C_d = \text{auto} \to 0.80$ | 5.42 m/s | — | 5.94 m/s (NSL) | 0.67 |

1. **No importer or physics bug:** `orkParser.ts` reads `diameter` and `cd` verbatim (defaulting `auto` to `0.80`, matching OpenRocket), and `live_canopy` in `crates/astraea-core/src/six_dof.rs` evaluates $D = \frac{1}{2}\rho v^2 C_d (\frac{\pi}{4} D^2)$ identically to OpenRocket. Astraea matches OpenRocket's own embedded `<flightdata groundhitvelocity>` within `0.10–0.14 m/s` (2.5%; Astraea is slightly *faster* because it does not sum drogue drag after main opens).
2. **Real-world canopy $C_d$ vs. nominal `.ork` $C_d$:** Both OpenRocket and Astraea under-predict descent rate on B1 because the entered nominal canopy $C_d$ (`0.80–1.00` on flat circular area) does not include canopy porosity, spill holes, shroud-line constriction, or pendulum swing, and commercial vendors frequently publish $C_d$ referenced to projected rather than flat diameter. Additionally, B1-NSL was linked to V3 (`15 ft, Cd 1.0`) because V4 (`12 ft, Cd 0.80`, downward stage mass override) could not be imported before Pass 2.

## Product Action Taken
- **No silent $C_d$ fudge factor** in `six_dof.rs` (preserves exact physical definition and OpenRocket parity).
- **Explicit parachute $C_d$ & landing-energy safety guidance** added to:
  - `Verify → Requirements` (`src/console/stages/RulesetPanel.tsx`), warning teams near NASA SL 75 ft·lbf or Tripoli 35 ft/s gates about the 15–30% real-flight descent-rate gap (~40% kinetic energy) and recommending conservative $C_d$ or Monte Carlo parachute $C_d$ σ.
  - `Recovery` (`src/console/stages/Recovery.tsx`), stating the flat-diameter area convention $\frac{\pi}{4}D^2$ and typical real-flight effective $C_d \approx 0.60\text{–}0.80$.
