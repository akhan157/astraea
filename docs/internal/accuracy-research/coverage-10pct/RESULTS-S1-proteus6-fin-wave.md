# Proteus 6 fin wave drag: not the cause of the −12 % shortfall

Run under RUN-RECORD-S1-proteus6-fin-wave.md (commit `e3c9d7f`). No engine
change was made.

## Correction to the record's Astraea side (disclosed)

The record took Astraea's term from `arcas_aero --calibrated`. That
diagnostic dropped each component's calibrated design inputs, so Proteus 6's
fins (cross-section "rounded", `airfoilSection` "Hexagonal", bevels 2 in and
1 in) were evaluated as **Rounded**. That gave a fin term of 0.129 at
Mach 2.0 and 0.140 at Mach 2.8.

The flight path forwards those inputs (`astraea-engine` `models.rs`). The
tool now does the same, and the ARCAS scores are unchanged, since the ARCAS
inputs carry none of these fields. With the flight-path inputs, the fin
term is **0.0291 at Mach 2.0 and 0.0193 at Mach 2.8**. That is the
method's linear thickness wave drag with bevel factor c(1/s + 1/u) = 9.9,
which matches Ackeret theory for this section.

## Euler

Fins-on minus fins-off wall-pressure CA. D was scaled to 57.15 mm, and each
run used 1,500 iterations.

| Mach | ΔE at 4.0 mm | ΔE at 2.67 mm | Astraea (flight path) |
|---:|---:|---:|---:|
| 2.0 | −0.004 | 0.015 | 0.029 |
| 2.8 | 0.003 | 0.014 | 0.019 |

The convergence spreads were at most 1.1 %. The fins are 1.8 mm thick at
this scale, and the coarse mesh does not resolve them. ΔE changes sign
between the meshes and is not grid-converged. The fine-mesh values are
therefore a lower bound that is still rising toward linear theory.

Under the literal finding rule, Astraea's term exceeds the fine-mesh ΔE by
93 % at Mach 2.0 and 41 % at Mach 2.8, so the rule fires. The magnitude
cannot explain the shortfall, though. Even if Astraea's fin wave term were
cut to the fine-mesh Euler value, base-free CA would fall by only 0.014 and
0.005, out of about 0.57 and 0.50 (2.5 % and 1 %). That is worth well under
the 12 % apogee shortfall. **The fin wave term is cleared as the cause.**

## Where the shortfall is

- **Rail guides (protuberance) are the largest single term on Proteus 6:**
  0.209, which is 37 % of base-free CA. Qu8k's is 0.106. The method's
  supersonic coefficient is 5.625 × d × h / A_ref.
  - A diagnostic copy of the cohort without rail guides moves Proteus 6 to
    +32 % and Qu8k to +21 %, but also moves Raven to +32 % and Torrent to
    +15 %.
  - RASAero II predicts Raven at +5.9 % from the same inputs, so this
    coefficient probably matches RASAero's and is not a port error.
- **The systematic pattern across the R40 supersonic flights:** Astraea's
  apogee is lower than RASAero II's on the same inputs, and the gap grows
  with Mach:
  - Qu8k: −10.7 points
  - Proteus 6: −8.0
  - DontDebate: −7.3
  - Kinsel: −6.0
  - FMJ: −3.5
  - L500: −3.4

  On the subsonic rows the two agree within about 1 point. Astraea's
  calibrated method is meant to follow RASAero's build-up, so a
  Mach-growing supersonic difference between the two codes points to a
  discrepancy in the port, in a supersonic term not yet isolated.
- On ARCAS, the C3 reference added friction at the body-length Reynolds
  number for every surface. Using the fins' own Reynolds number raises the
  reference's fin friction by about 1.6×. That removes most of Astraea's
  apparent 8–11 % supersonic excess on ARCAS. The supersonic excess against
  CFD is therefore smaller than C3 reported, and the RASAero difference is
  the sharper lead.

## Next step this needs

The fastest route to the supersonic port discrepancy is RASAero II's own
term-by-term output (CD by Mach, with its friction, wave and protuberance
breakdown) for Proteus 6 and Qu8k from their CDX1 files. RASAero II is a
Windows program. Running it here would need Wine, which is a new dependency,
so the programme asks the owner first. Without that comparison, the
remaining candidate terms (fin friction-interference, body-transition
pressure `fin_extra`, and the rail-guide supersonic band) can be changed
only on literature grounds. A literature change to the rail-guide band
would cost Raven and Torrent more than the 2-point regression limit.

Raw data is under `~/rocketry-data/cfd-r6/P6_*` and `P6_astraea.txt` (the
pre-fix tool values). The diagnostic no-rail cohort is in
`diag-no-rails.json`.
