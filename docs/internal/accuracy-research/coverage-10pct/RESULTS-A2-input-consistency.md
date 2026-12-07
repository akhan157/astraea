# Amendment 2 applied: input-consistency screen results

Rule: AMENDMENT-2-input-consistency.md (commit `3b49958`). Script:
`node scripts/input-consistency-screen.mjs <dofpro-mirror> <motor-root>`.
The engine is unchanged at `5f75634` numerics.

## Implementation notes (disclosed)

- **Onset.** The rule says t0 is "the first sample at which the
  bias-corrected reading reaches 1.5 g". On the MS5-family logs, a single
  noisy sample on the pad crosses that level and put the window on the pad
  (measured ≈ 1.0 g). The script therefore takes the first sample whose
  following 20 samples have a median of at least 1.5 g. This applies to
  every flight. Compared with the literal single-sample rule, five Raven
  flights moved:
  - Top Shot 1: 0.746 → 0.784.
  - Top Shot 2: 0.841 → 0.843.
  - Emerald C6-5-2: 0.938 → 0.906.
  - Emerald C6-5-3: 0.876 → 0.871.
  - Emerald C6-7-1: 1.000 → 0.843.

  One firing decision changed: Emerald C6-7-1 now fires. No cell's
  classification changed, since Emerald goes from 2 of 10 to 3 of 10
  firing.
- **Channel on the MS5-family logs.** The +y axis of the ICM accelerometer
  (±16 g) is used, unless it reaches 15.5 g within 0.7 s of onset. In that
  case the LIS high-range +y axis is used. Every MS5-family flight reached
  that limit, so all of them used the noisier LIS axis.

## (a) Log test, every accelerometer flight

r is measured specific force divided by documented T/(m g₀) over
t0 + 0.1 … 0.6 s. The test fires when |r − 1| > 0.10.

| Flight | Status | r | Fires |
|---|---|---:|---|
| G69N 30JUN2017 1–6 | D, E | 0.897, 0.887, 0.879, 0.893, 0.916, 0.936 | 4 of 6 |
| G69N 22OCT2018 1–5 | E | 0.838, 0.844, 0.814, 0.806, 0.798 | 5 of 5 |
| Mini DX3 Std G77R, G79W, H128W | E | 0.709, 1.027, 0.834 | 2 of 3 |
| Top Shot E12 1–6, E9 7 | D, E | 0.784, 0.843, 0.856, 0.905, 0.892, 0.863, 1.079 | 5 of 7 |
| Adventurer J510W | D | 1.152 | yes |
| Adventurer J530 | E | 0.963 | no |
| Emerald C6-5 1–3, C6-7 1–3, D13W, QC6-5 1–3 | E | 0.994, 0.906, 0.871, 0.843, 0.934, 0.967, 0.963, 0.868, 0.931, 0.995 | 3 of 10 |
| Adventurer U J825R, J570W, J530 | U | 0.981, 0.866, 0.948 | 1 of 3 |
| Vulcanite U G78G, J270W, H128W | U | 0.843, 1.263, 0.868 | 3 of 3 |
| Mini DX3 Std U G138T | U | 0.953 | no (apogee ineligible, A3) |

The burn force matches the documented inputs to within 10 % on fewer than
half of these flights. The documented DOFPro masses and motor curves are
looser than the 10 % target, and this holds well beyond G69N.

## (b) Independent-simulator test, R40 cohort

RASAero II's published error exceeds 10 % only on Thunder & Lightning
(+11.5 %). Every other R40 row is within ±9.6 %. That includes Qu8k
(−1.5 %) and Proteus 6 (−4.2 %), so their Astraea misses stay counted.

## Criterion 2 after the screen

**Counted cells** (bar: Amendment 1):

| Cell | n | MAPE % | Bar % | Result |
|---|---:|---:|---:|---|
| Emerald Streak, E | 10 | 9.1 | 10.0 | PASS |
| Adventurer, E (J530) | 1 | 15.0 | 10.0 | **FAIL** |
| Adventurer, U | 3 | 13.5 | 10.0 | **FAIL** |
| R40 cohort, 19 airframes | 22 | — | 10.0 | 17 PASS; **Qu8k and Proteus 6 FAIL (−12.2 %)** |

**Input-inconsistent cells** (reported, not counted):

| Cell | Flagged by | MAPE % |
|---|---|---:|
| Mini DX3 Modified G69N, D | log test, 1 of 1 | 31.9 |
| Mini DX3 Modified G69N, E | log test, 8 of 10 | 35.1 |
| Mini DX3 Standard, E | log test, 2 of 3 | 6.3 |
| Top Shot, D | log test, 1 of 1 | 4.2 |
| Top Shot, E (eligible 5) | log test, 4 of 5 | 4.2 |
| Adventurer, D (J510W) | log test, 1 of 1 | 2.4 |
| Vulcanite, U | log test, 3 of 3 | 6.2 |
| Thunder & Lightning, R40 | simulator test | 11.3 |

Every remaining failure is a physics gap that the programme has already
located:

- The Adventurer, at a peak Mach of about 1.05, flies high because the model
  is missing the transonic fin–body interference drag (RESULTS-R6-transonic-euler).
- Qu8k (Mach 3.4) and Proteus 6 (Mach 2.8) fly low. Against Euler plus
  friction, the model's supersonic axial force is 8–17 % high: ARCAS
  8–11 % (RESULTS-C3-su2-supersonic-ca), and S14 14–17 %
  (RESULTS-R14-S14-CFD).
