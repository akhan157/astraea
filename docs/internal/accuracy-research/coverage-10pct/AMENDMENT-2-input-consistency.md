# Amendment 2: input-consistency screen (owner decision, 2026-12-04)

**Trigger.** The stop condition in ACCEPTANCE-REPORT (2026-12-04) fired. G69N
and Thunder & Lightning cannot pass on their documented inputs. The owner
chose to search for better input data first (option 1) and, if none was
found, to revise the criterion (option 2).

**Option 1 result: no data found.**

- G69N: ThrustCurve holds only the 2007 NAR certification test
  (136.7 N·s, 201 g, two data files from the same test). It has no
  independent static fire. The DOFPro page gives "344.71 g with avionics,
  but no motor" and no weighed liftoff mass.
- Thunder & Lightning: the only source is the RASAero II comparison table
  (3,577 ft measured; RASAero II predicts 3,989 ft, +11.52 %) and its
  CDX1 file. The PML kit of that name is a two-stage rocket, and the
  as-flown configuration and weighed liftoff mass are not published.

**Rule, added to METRICS §1. Fixed before any of the screen's quantities
were computed. The G69N burn-force mismatch was already known; see below.**

A flight is **input-inconsistent** if either test fires.

**(a) Log test.** This applies to logs with an axial accelerometer.

1. Pad bias: b = mean of the axial reading over the 0.2 s before t0,
   minus 1 g.
2. t0 is the first sample at which the bias-corrected reading reaches
   1.5 g.
3. The window W runs from t0 + 0.1 s to t0 + 0.6 s. Its end is clipped to
   the documented motor burn time minus 0.05 s.
4. The flight's ratio is r = mean of the bias-corrected reading over W,
   divided by the mean of T(τ) / (m(τ) g₀) over W.
   - τ is the time since t0, and T is the as-flown motor curve used by the
     benchmark.
   - m(τ) is the documented liftoff mass (airframe mass plus loaded motor
     mass), minus the propellant burned so far. Propellant is assumed to
     burn in proportion to the impulse delivered.
5. The test fires if |r − 1| > 0.10.

Drag is ignored, since it is small in the first 0.6 s at these speeds. The
test uses only the log and the documented inputs, never an Astraea flight
prediction.

**(b) Independent-simulator test.** This applies when the flight's source
publishes an independent simulator's apogee computed from the same
documented inputs; in this benchmark, that is RASAero II on the R40 rows.
The test fires if that prediction misses the measured apogee by more than
10 %. That is the programme's own accuracy target, so two independent
models missing it together means the flight cannot test a model at that
level.

**Treatment.**

- An airframe × status cell is input-inconsistent when more than half of
  its eligible flights are.
- Those cells keep their reported errors under a separate heading and are
  left out of criterion 2's pass/fail.
- The regression rule (no flight worse by more than 2 points) still applies
  to them.
- Nothing else in METRICS changes, Amendment 1 included.

**Disclosure.** Several values were known before this rule was written:

- the G69N burn-force shortfall (13.0–13.6 g measured, 15.5 g modelled;
  RESULTS-M4);
- the published RASAero II errors in the R40 cohort;
- Astraea's current errors on every flight.

The 10 % threshold is the programme target, not a value chosen to sort
known cases. The screen's result for every accelerometer flight is computed
after this commit and published in full in RESULTS-A2-input-consistency.md.
