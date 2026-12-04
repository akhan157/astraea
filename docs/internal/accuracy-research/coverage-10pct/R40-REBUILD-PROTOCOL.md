# R40 published-cohort rebuild — protocol (frozen 2026-12-03, before any rebuilt flight is run)

**Why a rebuild.** The original R40 cohort (20 airframes, 22 flights;
`cohortError.generated.ts`) was built from private files in
`~/astraea-evidence` on the old i7-1165G7 laptop, which was wiped when the
owner upgraded (confirmed 2026-12-03). Its manifest (`3bd28077…`) and per-
flight inputs cannot be recovered; this is a new, independent rebuild, so its
numbers are **not** the R40 numbers and are reported as `R40-rebuild`.

**Sources (all private, never committed; homemade-only policy of 2026-10-17):**

- The 24 RASAero II example `.CDX1` files shipped with the RASAero II install,
  as preserved in the owner's private research snapshot `rasaerodecomped`
  (`extract/calibrated/User's Personal Data Folder/RASAero II/Examples/`).
- Measured apogees: the CDX1 Comments text as tabulated in that snapshot's
  `extract/PREDICTION-MEASURED.md` (explicit average or final GPS choice where
  stated), cross-checked against the public page
  `https://www.rasaero.com/comparisons-alt.htm` (SHA-256 `cc4a529c…`, unchanged
  since 2026-10-24).
- Motor curves: RASAero II's bundled `rasp.eng`, matched by designation and
  manufacturer as named in each file's Simulation (equivalent inputs).
- Conversion: the snapshot's own `cdx1Import.ts` run privately under
  `~/rocketry-data/r40-rebuild/tools`; nothing from it enters the Astraea repo.

**Rules (fixed now):**

1. Geometry: the converted components as given (nose, body, transitions,
   fins with bevels/airfoil, rail guide, surface finish, nozzle exit).
2. Mass: the file's sustainer launch weight minus the loaded motor mass from
   `rasp.eng`; dry CG from the launch CG with the motor's own CG taken at its
   mid-length, seated at the aft end less the file's overhang. Structural
   parts are given negligible mass and the dry aggregate is one internal point
   mass (the production engine uses cylindrical dry inertia regardless).
3. Launch: the file's site altitude, temperature, rod length and rod angle
   (from vertical), wind speed; no other input. ISA otherwise.
4. Multi-stage files (AeroPac) are excluded here and kept for row R8.
5. Grouping into airframes: Rabia + Rabia-ShortFinCan (one airframe, two
   configurations); Full Metal Jacket 1 + 2; CalIsp4 + CalIsp5 (ARO-414);
   every other file is its own airframe.
6. Data status **E** for every flight: the default model was chosen on the
   original cohort and all outcomes are published.
7. Metric and pass bar: METRICS §1 with Amendment 1, per airframe. Measured
   values are documented values (rule A5), so no sensor-equivalent factor is
   applied.
