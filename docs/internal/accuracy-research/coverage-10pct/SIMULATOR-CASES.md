# Criterion 3 — simulator-agreement cases (frozen 2026-12-03, before any OpenRocket run)

Reference: OpenRocket 24.12 (`OpenRocket-24.12.jar`, SHA-256
`4959b72f52f5f607941e9722abbb7b7f0c4a38ebbbf84204a329db9f31c4f897`), run
headless with JDK 21 (Temurin) through `scripts/openrocket/OrRun.java`.
RASAero II is Windows-only and is not used.

**Equivalent inputs for every case.** The same `.ork` file for both tools
(Astraea through its normal importer, M2/M3); the same stage mass and CG
(the file's own overrides, which Astraea now imports); the motor the file
names, using OpenRocket's own database curve on the OpenRocket side and the
same designation's ThrustCurve curve on the Astraea side; launch from sea
level, ISA atmosphere, zero wind, 1.83 m rail at 88° elevation; Astraea
apogee reported as geometric AGL (no sensor correction). Pass:
|Astraea / OpenRocket − 1| ≤ 10 % (METRICS §3). Disagreements are explained
term by term; neither tool is tuned.

| Case | ORK | Motor | Rows covered |
|---|---|---|---|
| S1 | MiniDX3MinDiamWAvionics | AeroTech G69N | R1 |
| S2 | StandardMiniDX3WAvionics | AeroTech H128W | R1 |
| S3 | Estes_Top_Shot_Avionics | Estes E12 | R2 |
| S4 | ClassAdventurer | AeroTech J510W | R2, R6, R16 |
| S5 | Estes_Emerald_Streak | Estes C6 | R2, R5 |
| S6 | DDVulcanite | AeroTech HP-J270W | R2, R5 |
| S7 | StandardVulcaniteWAvionics | AeroTech H128W | R2 |

Supersonic (R7, R14) and two-stage (R8) cases need ORKs not in this set;
they are added in a later frozen list before their first run.

## Addendum (2026-12-04, recorded after its first run)

The case and its inputs were chosen before any comparison, but this entry was
written after the runs, so S8 is not a pre-registered case. Its first
OpenRocket run also exposed an exporter defect (no deploy event) that made the
files unequal; the result reported is the run after that fix.

| Case | File | Motor | Rows |
|---|---|---|---|
| S8 | `dx3-ballast.ork`: StandardMiniDX3WAvionics + 0.45 kg nose ballast, written by Astraea's ORK exporter (`scripts/diagnostics/make-supersonic-case.mjs`) | AeroTech J570W | R7 (supersonic) |

## Addendum 2 (2026-12-04, recorded BEFORE its first run)

| Case | File | Motor | Rows |
|---|---|---|---|
| S9 | `dx3-boattail.ork`: StandardMiniDX3WAvionics + a 50 mm conical boattail (41 → 30 mm) behind the fin tube, written by Astraea's ORK exporter (`make-supersonic-case.mjs --boattail`) | AeroTech H128W | R4 |

Same frozen conditions as S1–S7; pass |Astraea/OpenRocket − 1| ≤ 10 %.

## Addendum 3 (2026-12-04, recorded BEFORE its first run)

| Case | File | Motors | Rows |
|---|---|---|---|
| S10 | `two-stage.ork` (hand-written): 55 mm sustainer (ogive nose, 0.8 m body, 3 fins, apogee chute; stage override 0.9 kg at 0.45 m) + 0.35 m booster (4 fins; stage override 0.35 kg at 0.17 m from its front); booster separates at its burnout, sustainer ignites at booster burnout | booster AeroTech H128W, sustainer AeroTech G138T | R8 |

Same frozen conditions; pass |Astraea/OpenRocket − 1| ≤ 10 % on apogee.

## Addendum 4 (2026-12-04, recorded BEFORE its first run)

| Case | File | Motors | Rows |
|---|---|---|---|
| S11 | `two-stage-supersonic.ork`: S10 with a 0.5 m booster (override 0.45 kg at 0.25 m), booster AeroTech J570W, sustainer AeroTech H128W igniting at booster burnout | J570W → H128W | R14 |

Pass: both tools exceed Mach 1.5 and |Astraea/OpenRocket − 1| ≤ 10 % on apogee.

S11 outcome (first run, OpenRocket): max Mach 1.05, so it misses its own
supersonic precondition and does not count for R14 (apogee 2350.65 m).

## Addendum 5 (2026-12-04, recorded BEFORE its first run)

| Case | File | Motors | Rows |
|---|---|---|---|
| S12 | `two-stage-supersonic-light.ork`: S11 with stage overrides sustainer 0.35 kg at 0.45 m, booster 0.25 kg at 0.25 m | J570W → H128W | R14 |

Pass: both tools exceed Mach 1.5 and |Astraea/OpenRocket − 1| ≤ 10 % on apogee.

S12 outcome (first run, OpenRocket): max Mach 1.31, peak AoA 70° (marginal
stability); misses the supersonic precondition, does not count for R14.

## Addendum 6 (2026-12-04, recorded BEFORE its first run)

| Case | File | Motors | Rows |
|---|---|---|---|
| S13 | `two-stage-supersonic-41mm.ork`: S12 with every radius 0.0205 m (41 mm airframe, as the single-stage supersonic S8) | J570W → H128W | R14 |

Pass: both tools exceed Mach 1.5 and |Astraea/OpenRocket − 1| ≤ 10 % on apogee.
If S13 also misses Mach 1.5, R14 is reported as not demonstrated.

S13 outcome (first run, OpenRocket): max Mach 1.37, apogee 2339.93 m. It
misses the supersonic precondition; per the rule above **R14 is reported as
not demonstrated**. No further R14 case was designed.

## Addendum 7 (2026-12-04, recorded BEFORE its first OpenRocket run)

S11–S13 put the larger motor in the booster, where it lifts the whole stack.
S14 reverses the order, so the J570W fires in the sustainer, which is already
moving. The case was screened in Astraea only, never in OpenRocket, for its
Mach 1.5 precondition (`scripts/diagnostics/screen-staged.mjs`): 1.73 in
still air. That screen tests the precondition and is not part of the score.

| Case | File | Motors | Rows |
|---|---|---|---|
| S14 | `two-stage-supersonic-s14.ork` (`make-s14.py` applied to S13): S13 with the motors swapped (sustainer AeroTech J570W, booster AeroTech H128W) and four sustainer fins instead of three. All other dimensions and the stage overrides are unchanged (sustainer 0.35 kg at 0.45 m; booster 0.5 m, 0.25 kg at 0.25 m) | H128W → J570W | R14 |

Pass: both tools exceed Mach 1.5, and |Astraea/OpenRocket − 1| ≤ 10 % on
apogee. If S14 misses the precondition in OpenRocket, R14 remains not
demonstrated.

S14 outcome (first run): **OpenRocket reached Mach 2.05**, so the precondition
is met in both tools (Astraea 1.73). **Apogee: Astraea 2285.6 m against
OpenRocket 2770.0 m, −17.5 %, FAIL.** See RESULTS-R14-S14.md.
