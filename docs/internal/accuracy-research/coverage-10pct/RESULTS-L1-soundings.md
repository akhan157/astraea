# Results L1: launch-day soundings as documented inputs

Run record: [RUN-RECORD-L1-soundings](RUN-RECORD-L1-soundings.md), frozen
in `1154699` before the first scored run. Engine: the opt-in `atmosphereTable`
option from that commit.

## Verdict

- **Method accepted:** the held-out gate passes.
- **Targets fail:** Qu8k reads −12.2 % and Proteus 6 reads −13.3 %.
- **The atmosphere is ruled out as the cause of the supersonic shortfall:**
  with the measured launch-day column, both flights still fall 12–13 % short.

## Scored run (`cohort-L1.json`, results `~/rocketry-data/soundings/results-L1.json`)

| Flight | Role | Measured m | Baseline m | Error | With sounding m | Error | Change in \|error\| |
|---|---|---:|---:|---:|---:|---:|---:|
| DontDebateThisN5800MinDia | held out | 17243 | 17646 | +2.33 % | 17362 | +0.69 % | −1.64 |
| Full Metal Jacket1 | held out | 11577 | 11417 | −1.38 % | 11331 | −2.12 % | +0.74 |
| Qu8k | target | 37026 | 32495 | −12.24 % | 32519 | −12.17 % | −0.07 |
| Proteus6 | target | 25928 | 22760 | −12.22 % | 22475 | −13.32 % | +1.10 |

- **Gate:** neither held-out flight worsens by more than 2 points. **Pass.**
- **Targets:** both remain above 10 %. **Fail.**
- **Regression:** the other 19 R40 flights are bit-identical. Every other
  benchmark is unaffected, because without a table every path is unchanged.
  The cohort mean |error| stays 5.8 % with 20 of 23 flights within 10 %.
  Proteus 6's 1.1-point increase is inside the 2-point rule.

## Sensitivity checks (unscored)

| Variant | Qu8k | Proteus 6 |
|---|---:|---:|
| Frozen rule (time-weighted Reno) | −12.2 % | −13.3 % |
| Reno 12Z only | −12.5 % | −13.4 % |
| Reno 00Z only | −11.9 % | −13.3 % |
| Elko (72582), time-weighted | −12.5 % | −13.4 % |
| Isothermal above the sounding top | −12.2 % | −13.3 % |

The spread is under 1 point. Neither the station nor the timing, nor the
column above the sounding top, changes the conclusion.

## Why the pressure comparison misled

- **Pressure:** above 15 km the measured column sits close to ISA, at 17–26 %
  less pressure than the site-anchored column.
- **Temperature:** the measured troposphere is colder than the anchored lapse,
  which runs from a warm +19.5 K site anomaly. At 9 km the soundings read about
  233 K against the anchored column's 247 K.
- **Density:** density goes as p/T. So at 5–12 km the measured air is as
  dense as, or denser than, the anchored column. That is where these Mach
  3 coasts lose most of their energy.
- **Earlier diagnostic:** the ISA diagnostic in RESULTS-S2 helped Qu8k only
  because ISA is thinner than the real launch-day air at those heights.

## What this means

- **Proteus 6 and Qu8k gap:** with measured air, Astraea and RASAero II's
  aero still put both rockets 12–13 % short. RASAero II's published
  predictions come closer only because its built-in atmosphere is thinner than
  the measured air, which RESULTS-S2 shows.
- **Lead 2 (boundary-layer-confined site anomaly):** it models what the
  soundings measure. For these two flights it cannot do better than the
  measurement itself, so it cannot close them. It is moved behind lead 3. For
  the remaining low-altitude failures (Adventurer E/U, Thunder & Lightning),
  apogees of 0.2–1.1 km leave no room for an upper-air effect.
- **Where the gap must be:** the shortfall lies in the vehicle model, not the
  environment. The supersonic axial force is the obvious place to look:
  RESULTS-C3-su2-supersonic-ca already found Astraea's supersonic CA on
  ARCAS 8–11 % above SU2 Euler plus friction. Measurement uncertainty is the
  other possibility. Both flights' apogees come from integrated accelerometer
  data.
