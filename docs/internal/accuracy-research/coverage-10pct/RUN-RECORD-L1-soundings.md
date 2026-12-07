# Run record L1: measured upper-air soundings as documented flight inputs

Frozen before the first scored run. Lead 1 of the goal opened after `db2a866`.

## Question

Qu8k and Proteus 6 both read −12.2 %. RESULTS-S2 showed that the drag, thrust and mass
match RASAero II exactly. The difference is the coast atmosphere: the
site-anchored column carries the +19.5 K site anomaly to 20 km and beyond.
Does the measured atmosphere on the launch day, used as a documented input,
close the gap?

**Prior knowledge, declared:** the ISA diagnostic in RESULTS-S2 has already
been run. It gave Qu8k −9.3 % and Proteus 6 −11.4 %. A pre-scoring check of
the Reno soundings, comparing pressure only, puts the measured column within 1–4 % of ISA
above 15 km and 2–6 % denser than ISA at 9–15 km. So this run is not blind
to its likely direction. That is why the held-out flights below decide
acceptance.

## Engine change (product, opt-in)

A new flight option, `atmosphereTable`, takes
`[[z m ASL, p Pa, T K], ...]` knots.

- **Interpolation:** between knots, T is linear and ln p is linear in altitude.
- **Derived quantities:** density is p/(RT), and the speed of sound is √(γRT).
- **Above the top knot:** the column continues isothermal and hydrostatic.
- **Validation (fail-closed):** at least 2 knots, altitudes strictly
  increasing, p and T positive, and the first knot at or below the pad.
- **Scope:** when present, the table replaces the anchored lapse (or ISA) for
  flight density, speed of sound and nozzle back-pressure.
- **Absent:** every path is bit-identical. Any flight without a table is
  unchanged, which covers the DOFPro and blind-U programmes and every other
  R40 flight.
- **Calibrated drag:** the table's Reynolds number keeps using the method's
  site atmosphere. This is a declared limitation, a friction-only
  second-order effect.

## Input rule

Station: Reno NV, WMO 72489, the nearest radiosonde to Black Rock (about
170 km). Data: University of Wyoming archive, TEXT:LIST, fetched 2026-12-04.

Use the most specific documented date:

| Documented date | Soundings used |
|---|---|
| Exact day and time | Time-interpolate the 12Z (same day) and 00Z (next day) soundings to the launch time |
| Exact day, no time | As above at 19 UTC (local noon PDT) |
| Event days only | Equal mean over the event days, each day treated as "exact day, no time" |
| Month only | Equal mean of every sounding in that month |
| None | No table; site-anchored column unchanged |

The table is built by `scripts/soundings/build_table.py`, with the rule in
its docstring:

1. **Geometric heights:** geopotential heights are converted to geometric.
2. **Combining soundings:** they are merged on a 250 m grid, using a weighted
   mean of T and ln p.
3. **Pad layer:** this runs from the pad to the first sounding level. T is
   interpolated linearly between the documented site temperature and the
   sounding. p is hydrostatic.
4. **Above the sounding top, to 50 km:** the 1976 US Standard Atmosphere
   lapse rates are continued from the measured top temperature, with
   hydrostatic p.

## Flights

| Flight | Role | Documented date (source) | Soundings |
|---|---|---|---|
| Qu8k | target | 2011-09-30 11:08 PDT, BALLS 20 (press reports of the flight) | 72489 2011-09-30 12Z w 0.489, 2011-10-01 00Z w 0.511 |
| Proteus6 | target | 2008-09-27, BALLS 17, time not documented (Loki Research release) | 72489 2008-09-27 12Z w 5/12, 2008-09-28 00Z w 7/12 |
| DontDebateThisN5800MinDia | held out | BALLS 21, 20–22 Sep 2012, day not documented (rimworld BALLS history; forum thread) | 72489, 3 event days at 19 UTC, equal weight |
| Full Metal Jacket1 | held out | "BALLS 005", taken as FireBALLS 5, August 1995 (rimworld BALLS history), month only | every 72489 sounding in August 1995, equal weight |
| Full Metal Jacket2, Kinsel A-601, L500Roc | excluded | event, date or site not found in public sources | none |

## Pass criteria

1. **Held-out acceptance gate:** on each held-out flight, |error| with the
   table must be no more than 2 points worse than without it. If either fails,
   the method is rejected, and no target result counts.
2. **Target:** if the gate passes, each target airframe (single-flight
   airframes in R40) passes when |error| ≤ 10 %.
3. **Regression:** every other flight in every benchmark is bit-identical to
   the `db2a866` baseline. A flight without a table is unchanged by
   construction, and the full benchmark reruns confirm it.

## Sensitivity checks

These are reported but not scored:

- 12Z only and 00Z only;
- Elko NV (72582) in place of Reno for Qu8k and Proteus 6;
- isothermal continuation above the sounding top instead of the 1976 lapse
  rates.

## Commands

```
python3 -I scripts/soundings/build_table.py <site m> <site °C> <out.json> <file:weight> ...
node scripts/run-cohort-benchmark.mjs ~/rocketry-data/r40-rebuild/cohort-L1.json --out ~/rocketry-data/soundings/results-L1.json
```

`cohort-L1.json` is `cohort.json` with `atmosphereTable` added to the four
flights above. Nothing else changes.
