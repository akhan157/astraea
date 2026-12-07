# C3-ARCAS — the flight drag model (calibrated method) against ARCAS

`benchmark:arcas` scores the legacy TS aero model, which no longer flies by
default. This record scores the **calibrated method** — the model every
supported flight uses — against NASA TN D-4013/4014 at the tunnel Reynolds
number (9.8×10⁶ per m; altitude bisected so the method's body Reynolds number
matches), α = 0, base-free CA (component base drag removed; interpolated in
the transonic blend, which has no breakdown) and CP in % body length.
`node scripts/score-arcas-calibrated.mjs` (needs `cargo build --example arcas_aero`).
Tolerances are METRICS §2.

```
ARCAS-short  CA subsonic     n=2 MAE 20.8 % (bar 10) FAIL   M0.6:0.253/0.315 M0.8:0.259/0.332
ARCAS-short  CA transonic    n=4 MAE 41.5 % (bar 15) FAIL   M0.9:0.262/0.42 M0.95:0.296/0.585 M1:0.351/0.689 M1.2:0.428/0.61
ARCAS-short  CP subsonic     n=2 MAE 3.5 pp (bar 5) PASS   M0.6:76.519/75 M0.8:76.519/71
ARCAS-short  CP transonic    n=4 MAE 3.9 pp (bar 5) PASS   M0.9:76.519/72 M0.95:77.736/76.5 M1:78.953/83.5 M1.2:80.339/85.5
ARCAS-short  CP supersonic   n=5 MAE 2.1 pp (bar 5) PASS   M1.5:79.520/78.5 M1.8:77.382/75.5 M2.3:73.642/72 M2.96:69.127/67 M3.96:63.929/60
ARCAS-long   CA subsonic     n=2 MAE 12.9 % (bar 10) FAIL   M0.6:0.314/0.355 M0.8:0.320/0.372
ARCAS-long   CA transonic    n=3 MAE 32.3 % (bar 15) FAIL   M0.9:0.323/0.457 M1:0.402/0.729 M1.2:0.480/0.622
ARCAS-long   CP subsonic     n=1 MAE 1.6 pp (bar 5) PASS   M0.8:77.133/75.5
ARCAS-long   CP transonic    n=3 MAE 3.3 pp (bar 5) PASS   M0.9:77.133/76 M1:79.660/71.5 M1.2:80.882/81.5
ARCAS-long   CP supersonic   n=4 MAE 2.2 pp (bar 5) PASS   M1.8:77.566/77 M2.3:73.575/71.5 M2.96:68.712/66 M3.96:62.978/59.5
```

**CP passes in every band on both bodies**, including supersonic (2.1 and
2.2 pp; the legacy model's supersonic CP misses at 5.6 and 7.4 pp).
**CA fails**: the method under-predicts base-free axial force subsonic
(−13 to −21 %) and transonic (−32 to −42 %). One known input gap: the ARCAS
test articles carried fin anchors that RASAero's own ARCAS comparison
represents as equivalent rail-guide geometry; Astraea's ARCAS model has no
protuberances. Their dimensions would have to come from the NASA reports
(RASAero's file is vendor data and stays out of the repo). Not tuned.
Supersonic CA has no comparable tunnel data; the SU2 CFD comparison
(METRICS §2) is still to be run.

**Defects found while making ARCAS fly the calibrated method (fixed):**

1. *Fins listed after a boattail were refused* by the calibrated adapter
   ("does not follow a body tube"), so such vehicles — ARCAS and the shipped
   Spaceport America template — silently flew legacy drag. A fin set left over
   after the tail parts now attaches to the fuselage when that tube has no fin
   set and there is no fin can (identical to listing it straight after the
   tube; test `fins_listed_after_the_boattail_attach_to_the_fuselage`).
2. *A double-wedge section without bevels* gave the method an unbounded
   wedge angle: ARCAS CD 5.5 at M 1.2. Absent bevels now default to the
   symmetric double wedge (half the root chord), and the run manifest and the
   support surface name the assumption (test
   `double_wedge_without_bevels_defaults_to_half_chord_and_says_so`).

**Product effect.** The Spaceport America template now flies the calibrated
method: 4806 m at M 1.40 instead of 5090 m at M 1.57 on legacy drag (−5.6 %),
site 1400 m, rail 5.2 m, Cesaroni M1820. No DOFPro benchmark flight moved; the
R40-rebuild cohort is unchanged (5.8 % vs RASAero 5.4 %); all suites pass.
