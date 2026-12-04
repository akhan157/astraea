# Supersonic shortfall (Qu8k, Proteus 6): the aerodynamics match RASAero II; the coast atmosphere does not

This is a diagnostic. No engine change was made. All inputs are the
documented R40 cohort inputs; the diagnostic variants below are labelled and
never scored.

## 1. Aero coefficients: identical to RASAero II

RASAero II's native per-term output for the Proteus 6 and Qu8k CDX1 files
was recorded earlier with the original program, in
`r40-rebuild/repos/rasaerodecomped/extract/native-runs/corpus`. Astraea's
calibrated method was evaluated at the same Mach and Reynolds number.

- Every term agrees to four decimals at Mach 0.5, 1.5, 2.0, 2.5, 3.0 and
  3.5: body friction, base, fin friction, interference, fin rise, nose wave,
  fin extra and protuberance.
- So does the total CDoff, for example Proteus 6 at Mach 2.0: 0.6286 in
  both.

**The drag model is not the source of the gap.**

## 2. Thrust and mass: identical in flight

Astraea's trajectory was dumped with `run-cohort-benchmark.mjs --dump` and
compared with RASAero II's native trajectory.

- Thrust agrees within 0.5 % through both burns. Both codes apply the
  nozzle back-pressure term A_e (101,325 Pa − p) with the CDX1 nozzle exit.
- Mass agrees within 0.1 kg.

## 3. Coast drag: same CD, different air

The CD each code actually applied in coast is equal, or Astraea's is lower:

- Proteus 6: Astraea/RASAero 0.98–1.00 above Mach 1.6.
- Qu8k: 0.94–1.00 above Mach 2.

Yet Astraea's drag force is 5–18 % higher at the same time. Ambient
pressure, backed out of each code's dynamic pressure at its Mach number:

| Rocket | Height above site | Astraea | ISA at site + height | RASAero II |
|---|---:|---:|---:|---:|
| Proteus 6 | 0.25 km | 85.2 kPa | 85.1 | 85.1 |
| Proteus 6 | 4.5 km | 51.2 | 49.2 | 47.8 |
| Proteus 6 | 12.5 km | 16.9 | 14.8 | 12.5 |
| Qu8k | 8.0 km | 32.7 | 30.3 | 29.0 |
| Qu8k | 14.3 km | 13.1 | 11.2 | 9.4 |

Astraea anchors the whole air column to the documented site temperature
(26.7 °C, 19.5 K above ISA at 1.2 km) with the standard lapse rate. That
column is warm all the way up, and at 12–20 km its pressure is 14–20 %
above ISA. RASAero II's column is thinner than ISA.

**Diagnostic** (not scored): the same runs with no site temperature, i.e.
ISA anchored at the site elevation.

- Proteus 6: −12.2 % → −11.4 %.
- Qu8k: −12.2 % → −9.3 %.

The atmosphere explains part of the gap: about 1 point on Proteus 6 and
3 points on Qu8k. RASAero II's still thinner upper air, which its published
predictions use, explains more.

## What this means

- The supersonic shortfall is a flight-environment question, not an
  aerodynamic one. The calibrated method reproduces RASAero II exactly.
- The physical question is how a surface temperature anomaly extends aloft.
  Surface heating is mostly confined to the boundary layer, so carrying a
  +19.5 K anomaly to 20 km is likely too warm. But the cohort documents no
  upper-air data for these launches.
- A defensible model change would confine the site anomaly to a boundary
  layer, from a published reference profile such as MIL-HDBK-310 or the
  1976 US Standard Atmosphere, and then score it against every
  documented-temperature flight under the regression rule. That is the
  next approach on this lead. It is a change to the flight environment,
  which affects every flight that has a documented site temperature.

Data: `~/rocketry-data/cfd-r6/dump/` (Astraea trajectories), `pq-isa.json`
(diagnostic inputs), and the RASAero II native corpus noted above.
