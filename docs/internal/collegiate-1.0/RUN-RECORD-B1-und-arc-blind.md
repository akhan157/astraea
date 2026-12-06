# Run record B1: UND-ARC 2023 full-scale flights, blind (frozen 2026-12-05)

Written and committed **before** any prediction for these flights was run and
before any outcome file was opened. The outcome files are sealed (mode 0400)
and identified only by the SHA-256 values in `B1-SEALED-MANIFEST.json`.

## Exposure statement

- Source: public `UND-ARC/RocketModels-2023` (MIT), pinned commit `922c084f`.
- Earlier exposure (data-path audit 2026-10-25): root README, license and tree
  filenames/sizes only. This session: tree filenames/sizes again; design .ork
  files read for geometry, motor designations and part tags with the stored
  `<simulations>` block stripped before reading. No flight value, trace,
  report, plot, team simulation export (OpenRocket CSVs, `*_Plots.csv`,
  Matlab files) or FRR document was opened.
- Custody is **automated self-custody** (`scripts/blind-cohort/harvest-und-arc.mjs`),
  not an independent human custodian as the 2026-10-25 audit recommends. The
  result is therefore "retrospectively blinded, self-custodied", which is
  weaker than the audit's custodian protocol, and is reported as such.
- The model (engine source, aero, WASM) is frozen at the commit that adds the
  predictions. No model change may be made in response to these outcomes;
  after scoring they become development data.

## Cases and design linkage (decided from filenames only)

| Case | Outcome folder | Primary design | Sensitivity design |
|---|---|---|---|
| B1-FRR | `Full Scale/2023_3_5_FRR` (2023-03-05) | `NASA_Rocket_FRR_L1420_Nose_Shift.ork` | `NASA_Rocket_V3_L1420.ork` |
| B1-FS2 | `Full Scale 2; 4-2-2023` (2023-04-02) | `NASA_Rocket_V3_L1420.ork` | `NASA_Rocket_V4_L1420.ork` |
| B1-NSL | `Full Scale/NSLI Launch` (competition launch) | `NASA_Rocket_V3_L1420.ork` | `NASA_Rocket_V4_L1420.ork` |

Reason: the FRR design is named for the FRR flight; the team's own simulation
export filenames tie V3 to "Competition Week". V4's role is unknown, so it is
sensitivity only. All three are one airframe family (one vehicle for the 1.0
breadth count), flown three times.

## Inputs (fixed)

- Import: Astraea's .ork importer at the frozen commit (internal parts,
  overrides and seats as the importer reads them). Any import refusal is
  recorded as a failure, not repaired by hand.
- Motor: AeroTech L1420R, RASP curve from ThrustCurve.org (record id and
  SHA-256 stored in the predictions file).
- Launch: rail 3.66 m (12 ft), elevation 85°, azimuth 0°, surface wind 3 m/s
  (sensitivity 0 and 6 m/s), fin cant 0, main deployment altitude from the
  design's main parachute (the importer's default when absent).
- Site: NSL at 183 m ASL (Huntsville-area field); FRR and FS2 at 254 m ASL
  (Grand Forks area, the team's home region; actual site unknown). Site
  temperature not set (ISA column). Default model: built-up drag.

## Measurement definitions (fixed)

- Apogee: maximum of the altitude column of the **Primary** CSV, converted to
  metres using the unit stated in its header (PerfectFlite default ft AGL).
  The Secondary CSV is a cross-check; a disagreement > 3 % is reported and
  Primary is still scored.
- Time to apogee: time of that maximum in the file's own time column
  (launch-detect zero), ± one sample period.
- Main descent rate: mean descent speed between 120 m and 30 m AGL on the way
  down, from a least-squares line through the Primary altitude samples.
- If a file lacks a needed column or the flight is anomalous (no clean apogee),
  the case is reported unavailable with the reason; it is never dropped silently.

## Scoring (fixed)

- Signed apogee error = predicted ÷ measured − 1, per flight; per-vehicle
  median. 1.0 target: |median| ≤ 10 %.
- Interval: whether the measured apogee lies inside the calibrated 90 %
  interval `[pred/(1+q95), pred/(1+q05)]` from `predictionInterval.generated.ts`
  at the frozen commit (the app would withhold it because site temperature is
  unset; it is reported here as an offline check).
- Time to apogee and main descent rate: signed differences reported; no pass bar.
- Rail-exit speed and stability margin: no measurement exists in these files;
  reported as numerically/wind-tunnel verified only.

## Amendment 1 (2026-12-05, before any prediction was recorded or any outcome opened)

The first prediction attempt refused every design: the importer did not accept
internal parts placed inside a **nose cone** (these designs put the nose
shoulder coupler, a bulkhead and a payload mass under the nose cone, which
OpenRocket allows). The refusal is recorded here as a finding of the frozen
importer. Because no outcome has been opened and no prediction was recorded,
the importer is fixed generally (internal parts under nose cones and
transitions are seated from their own parent, like parts in a body tube) and
the predictions are then run once. The fix is covered by a unit test on a
self-authored file, not tuned on these designs. No other input changes.

## Amendment 2 (2026-12-05, before any prediction was recorded or any outcome opened)

A dry run of the prediction script (output not committed and not treated as a
prediction) and an input-only inspection of the imported V3 design showed
general importer defects, all of which would corrupt any OpenRocket import:

1. `<radius>auto</radius>` on body tubes and `auto` nose/transition radii were
   read as a 25 mm default radius (a 157 mm airframe imported as 50 mm).
   OpenRocket's rule: an automatic radius takes the adjacent component's.
2. Internal parts with an automatic outer radius inherited that wrong bore, and
   centering rings listed before their inner tube got no bore.
3. Parachute mass ignored the canopy's surface density and lines (fixed 20 g).

They are fixed generally, each with a unit test on self-authored files. The
dry-run numbers are discarded; the predictions are then run once and
committed. Still no outcome file has been opened.
