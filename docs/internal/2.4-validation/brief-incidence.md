# Brief high-angle moments and run validity

- **Date:** 2026-12-24
- **Rule:** `BRIEF_INCIDENCE_LIMIT_S` in `crates/astraea-core/src/six_dof.rs`
- **Issue:** [#5](https://github.com/akhan157/astraea/issues/5)

## What changed

A run used to be `UNKNOWN` if the airflow angle passed 15° at any committed
instant while aerodynamics mattered. Ordinary wind does that for a few
hundredths of a second as a rocket leaves the rail, so most flights in 5–6 m/s
wind were `UNKNOWN`. The Estes Alpha example was `UNKNOWN` with no wind, from
0.02 s near apogee.

A run is now `PASS` when its **only** excursion is 15–30° airframe incidence
lasting **0.3 s or less in total**. It is still reported in
`offNominalExcursion` and `envelopeExcursion`. Above 30°, longer than 0.3 s, or
from any other cause (Mach, altitude, canopy, tail-first flight), the run stays
`UNKNOWN`. No force, trajectory or numeric result changed.

## Evidence

Two test builds made the side force above 15° 50 % weaker and 50 % stronger.
Each run was compared with the normal build: three bundled examples, 0–12 m/s
surface wind, 0.7–6 m rails at 84–88°.

| Largest change inside the rule | Weaker | Stronger |
| --- | ---: | ---: |
| Apogee | +4.0 % | −2.9 % |
| Drift | +9.8 % | −6.8 % |
| Peak speed | −0.6 % | +0.4 % |
| Descent rate | 0.0 % | 0.0 % |

The runs outside the rule reached 6.1 % in apogee and 11.5 % in drift.

## Limits

- This is a sensitivity check on the model, not flight evidence. It covers side
  force only: the centre of pressure and drag were not varied above 15°.
- Three example rockets do not represent every design.
- It widens which Monte Carlo runs enter the landing area
  (`supported-nominal-terminal`). Gate 0's prospective landing-zone pilot had
  not started, so no scored result used the old or new rule. Earlier development
  results keep the strict rule they were scored under.
