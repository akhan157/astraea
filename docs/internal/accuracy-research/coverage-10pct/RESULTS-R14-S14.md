# R14: two-stage supersonic, case S14 (2026-12-04)

The case is S14 (SIMULATOR-CASES Addendum 7). It was recorded before its first
OpenRocket run.

- File: `~/rocketry-data/or-cases/two-stage-supersonic-s14.ork`, SHA-256 `15088ec0…`.
- OpenRocket output: `r14-s14-openrocket.txt`.

## Result

| | OpenRocket 24.12 | Astraea |
|---|---|---|
| Peak Mach | 2.05 | 1.73 |
| Apogee | 2770.0 m | 2285.6 m (−17.5 %) |
| Separation / sustainer ignition | 1.293 s | 1.29 s |
| Sustainer burnout | 3.345 s | 3.34 s |

**Both tools meet the precondition, but the apogee agreement fails. R14 fails.**

## Term by term

These come from `OR_EVENTS=1 OrRun.java` and `SAMPLES=1 screen-staged.mjs`.

- **Thrust and mass agree at every sample:** 1.687 / 1.692 kg at launch, 0.688 kg after burnout. Stage events agree to the millisecond.
- **Subsonic drag agrees:** CD on the 41 mm reference is about 1.05 in OpenRocket and 1.07–1.09 in Astraea.
- **Supersonic drag does not.** At M 1.6–2.0, CD is 0.99–1.05 in OpenRocket and 1.74–1.80 in Astraea. That alone explains the apogee gap.

Astraea's breakdown for the sustainer (calibrated method) at M 1.7:

- body friction 0.23, nose wave 0.04, body base 0.16;
- fins:
  - `fin_friction_pressure_sup` 0.31;
  - interference 0.14;
  - **`fin_interference_sup` 0.73**;
  - fin base 0.19.

The fins are 3 mm thick with square edges, and the leading edge is swept 40.6°.

**Independent estimate of the blunt leading edge.** Use the Rayleigh pitot
stagnation pressure at the edge-normal Mach number (1.29), giving Cp = 1.44
on the normal dynamic pressure. Scale it by cos²Λ, and note that the axial
projected area is t × span × 4. That gives **ΔCD ≈ 0.53**.

The method's fin pressure terms come to about 1.06, roughly twice that
estimate. The trailing-edge base, at 0.19, is plausible.

This is the same direction as two other observations:

- the ARCAS SU2 comparison, where Astraea is +10 % high and the excess sits in the supersonic fin terms (RESULTS-C3-su2-supersonic-ca);
- the R40 flights at Mach 3.4 (Qu8k, Proteus 6), which fly 12 % low.

No change was made. The next step would be SU2 Euler on the S14 sustainer at
M 1.7 and 2.0, under its own frozen record, as an independent reference for
blunt-fin pressure drag. Only then would a revised supersonic fin
leading-edge term be considered, and it would have to pass the flight
regression rule.
