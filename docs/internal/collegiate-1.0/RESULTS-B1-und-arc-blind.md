# Results B1: UND-ARC 2023 full-scale flights, blind (scored 2026-12-05)

Run record: [RUN-RECORD-B1-und-arc-blind.md](RUN-RECORD-B1-und-arc-blind.md)
(frozen `52a73dd`, Amendments 1–2 `754645c`, `b495e33` before any prediction).
Predictions committed in `e7eeaa2` (engine SHA-256 `20e5c1e9…`) before the
sealed files were opened; scoring script committed before unsealing. Raw
scores: [B1-SCORES.json](B1-SCORES.json). Every sealed file's SHA-256 matched
the manifest at scoring.

## Apogee

| Flight | Design (primary) | Predicted | Measured (Primary altimeter) | Error | In calibrated 90 % interval |
|---|---|---|---|---|---|
| B1-FRR (2023-03-05) | FRR Nose Shift | 2,141 m | 2,226 m | **−3.8 %** | yes |
| B1-FS2 (2023-04-02) | V3 | 1,879 m | 1,805 m | **+4.1 %** | yes |
| B1-NSL (competition) | V3 | 1,875 m | 1,575 m | **+19.1 %** | **no** |

- Primary/Secondary altimeters agree within 0.9 %.
- **Vehicle median +4.1 %: within the 1.0 per-vehicle bar (±10 %).** One
  vehicle, one source: this does not by itself meet the 1.0 breadth target
  (6 vehicles, 2 sources).
- Interval coverage 2 of 3. The NSL flight misses high by 19 %. Wind
  sensitivity (0 / 6 m/s) moves it to +22.9 % / +13.0 %, so the declared 3 m/s
  wind is not the whole explanation. The competition flight may have carried
  a heavier as-flown payload or used a configuration other than V3 (the
  linkage was decided from filenames, and V4, which differs, could not be
  imported because its stage mass override is lighter than its parts).
  Not investigated against the log: doing so now would be tuning.
- Sensitivity design for FRR (V3) is −15.6 %: the design linkage matters.

## Other outputs

| Flight | Time to apogee, predicted − measured | Main descent, predicted − measured |
|---|---|---|
| B1-FRR | −1.23 s | −1.49 m/s (6.76 measured) |
| B1-FS2 | −0.14 s | −0.88 m/s (4.95 measured) |
| B1-NSL | +0.48 s | −1.88 m/s (5.94 measured) |

Main descent is under-predicted on every flight (Astraea's descent is 15–32 %
slower). Likely causes: OpenRocket's main Cd of the design file applied
without canopy porosity/swing, and per-section separation not modelled in the
descent (the whole stack descends as one body). Rail-exit speed and stability
margin: no measurement in these files; numerically/wind-tunnel verified only.

## What the blind run found in the product (fixed before predictions)

The attempt exposed four general .ork import defects that would have
corrupted any team's import, all fixed with unit tests before the predictions
were recorded: parts inside nose cones refused; `auto` radii read as 25 mm
(a 157 mm airframe imported as 50 mm); ring bores before their inner tube;
parachute mass ignoring canopy material. This is the most valuable outcome of
B1 for collegiate users.

## Status

After scoring, B1 is development data. No model change was made in response.
Custody was automated self-custody, not the independent custodian of the
2026-10-25 audit; the result is "retrospectively blinded, self-custodied".
