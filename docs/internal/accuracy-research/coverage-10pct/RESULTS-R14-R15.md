# R14 (two-stage supersonic) and R15 (hybrid + air brakes)

**R14 — not demonstrated.** Three cases were recorded before their first run
(SIMULATOR-CASES S11–S13); in OpenRocket none reaches the frozen Mach 1.5
precondition (S11 M 1.05 at 55 mm / 2.44 kg; S12 M 1.31 at 55 mm / 1.69 kg;
S13 M 1.37 at 41 mm). As recorded with S13, R14 is reported as not
demonstrated rather than searched further. Its parts pass separately: R7
(supersonic, −3.4 % vs OpenRocket) and R8 (staging, +3.3 %).

**R15 — pass.** Defiance hybrid (R11 inputs) with the Camoes brake table as a
pure increment (level-0 row subtracted, Camoes reference area) under the
apogee controller (`run-coverage-rows.mjs`):

| Check | Result |
|---|---|
| Reachable apogee range (full-open after burnout … closed) | 9540.2–10132.7 m |
| Controller reaches the mid-range target 9836 m (≤2 %) | 9882.4 m, +0.47 % |
| Hybrid mass loss with brakes = loaded propellant (≤0.5 %) | 19.533 kg |
| F0 | energy residual 0.00 %, reproduced, touchdown |
| Manifest names the air-brake controller and drag model | pass |
