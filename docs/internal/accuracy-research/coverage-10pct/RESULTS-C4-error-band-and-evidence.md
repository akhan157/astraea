# Criterion 4: expected-error band and per-run evidence (2026-12-04)

## Error band

`scripts/generate-error-band.mjs` rebuilds `src/console/data/cohortError.generated.ts`
from measured flights only: the R40 rebuild (`results-dw.json`), the DOFPro
programme benchmark (`programme-dw.json`) and the blind U flights
(`PREDICTIONS-FROZEN.json` scored against `OUTCOMES-UNTOUCHED.json`).

| Regime | Airframes | Flights | Mean abs error |
|---|---|---|---|
| Subsonic | 13 | 39 | 8.13 % |
| Transonic | 9 | 15 | 6.26 % |
| Supersonic | 6 | 7 | 7.23 % |

The cohort reaches Mach 3.44 and 32.5 km.

Leave-one-airframe-out coverage: each flight is checked against a band built
without its own airframe.

- 34 of 61 flights (56 %) fall inside the band. By regime: subsonic 22/39, transonic 8/15, supersonic 4/7.
- Mean band width is ±7.2 %.

This band reads as a typical error. It is **not** a 90 % interval, and the app
does not describe it as one.

## Per-run evidence line

The Flight inspector shows `src/console/data/evidenceLine.ts` under the
axial-drag line. It reads the run's own manifest and lists:

- the coverage checks for the features the run used: built-up drag, converted fins, staging, air brakes, a tank motor (the new `motorMass` manifest entry) and supersonic flight;
- known gaps: legacy drag, an assumed double-wedge section, and transonic axial force against ARCAS;
- outputs no qualified flight has measured: rail-exit speed, descent rates and drift.
