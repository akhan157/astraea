# C3 — simulator agreement with OpenRocket 24.12 (cases frozen in SIMULATOR-CASES.md)

Reference runs: `java -cp OpenRocket-24.12.jar scripts/openrocket/OrRun.java <ork> <motor>`
(JDK 21 Temurin, headless; the runner retries the file load until OpenRocket's
background motor database is ready, otherwise it tries to open a wait dialog).
Astraea runs: `node scripts/run-simulator-agreement.mjs <SimModels> <motor-root> <openrocket-cases.txt>`.
Both sides: same `.ork` and overrides, same motor designation, sea level ISA,
no wind, 1.83 m rail at 88°. Astraea engine `1fe59f4f…`, calibrated drag on
every case.

| Case | ORK | Motor | OpenRocket m | Astraea m | Astraea/OR − 1 | ≤10 % |
|---|---|---|---:|---:|---:|---|
| S1 | MiniDX3MinDiamWAvionics | G69N | 1174.8 | 1099.4 | −6.4 % | pass |
| S2 | StandardMiniDX3WAvionics | H128W | 1430.4 | 1327.6 | −7.2 % | pass |
| S3 | Estes_Top_Shot_Avionics | E12 | 306.8 | 287.8 | −6.2 % | pass |
| S4 | ClassAdventurer | J510W | 3266.3 | 3257.9 | −0.3 % | pass |
| S5 | Estes_Emerald_Streak | C6 | 200.1 | 193.8 | −3.1 % | pass |
| S6 | DDVulcanite | HP-J270W | 1959.8 | 1881.3 | −4.0 % | pass |
| S7 | StandardVulcaniteWAvionics | H128W | 596.0 | 582.9 | −2.2 % | pass |

**7 of 7 pass.** Astraea is lower on every case (median −4.0 %). Not tuned.
Candidate contributors, to be itemised term by term before any change:
Astraea's calibrated build-up includes fin edge and base terms OpenRocket
treats differently; motor curves differ in source (OpenRocket's bundled
database vs the pinned ThrustCurve files); the Astraea override point mass
carries no inertia of its own.

**G69N cross-check.** OpenRocket predicts 1174.8 m at sea level for the G69N
case, the same overshoot Astraea shows against the 588–999 m measured
flights. Two independent simulators agreeing on the same inputs supports
the M4 diagnosis that the G69N gap is in the as-flown inputs (mass or
delivered impulse), not in either tool's aerodynamics.
