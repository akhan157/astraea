# R40 rebuild — published-cohort result (protocol: R40-REBUILD-PROTOCOL.md)

Rebuilt privately from the RASAero II example CDX1 files, measured apogees
from their Comments (= the public comparisons page) and RASAero's bundled
motor curves; none of those files is in this repo. Flown with
`node scripts/run-cohort-benchmark.mjs ~/rocketry-data/r40-rebuild/cohort.json`,
production engine `d7f88b33…`, calibrated drag on every flight. Data status E
(the default model was chosen on the original cohort).

**Reproduction check.** The rebuild gives Qu8k 32,495.7 m and Proteus 6
22,760.0 m, the values the lost R40 cohort recorded
(`E1-engine-robustness/RESULT.md`, `S1-space-shot-drag/RESULT.md`), so the
rebuilt inputs reproduce the lost ones on those two airframes.

**Harness choices (input handling, not model changes):** structural parts
are massless with a nominal 0.05 mm wall (CDX1 records no wall); the dry
aggregate is one point mass (rule 2); a RASP curve whose first point is a
nonzero thrust at t = 0 has it moved to 1 ms (RASP implies a (0, 0) start;
L500, L730; impulse change < 0.1 %).

**Product change found by the rebuild (row R4/R5).** Motor retention counted
only the flagged mount tube, so a long motor seated in a short aft fin can
and running forward through the body tube was refused. The 50 % rule now
measures the contiguous chain ahead of the mount that the motor can pass
through (body tubes by bore, transitions by narrower end less twice the
wall). TS `retainedLength` (`src/dynamics/loads.ts`) and Rust
`prepare_flight_vehicle` are kept identical; tests: TS `loads.repair.test.ts`,
Rust `motor_retention_spans_the_contiguous_chain_ahead_of_the_mount`. No
DOFPro flight moved.

## Result

| Flight | Airframe | Motor | Measured m | Astraea m | Error % | RASAero error % | Mach | Drag | Notes |
|---|---|---|---:|---:|---:|---:|---:|---|---|
| Blister | blister | K1075GG | 2751 | 2516 | -8.6 | -8.0 | 0.84 | calibrated |  |
| Byrum | byrum | J570W | 1747 | 1602 | -8.3 | -7.9 | 0.72 | calibrated |  |
| CalIsp1 | calisp1 | I205 | 1208 | 1179 | -2.4 | -2.2 | 0.64 | calibrated |  |
| CalIsp2 | calisp2 | I205 | 1170 | 1200 | 2.6 | 2.9 | 0.67 | calibrated |  |
| CalIsp3 | calisp3 | I205 | 1131 | 1179 | 4.3 | 4.5 | 0.64 | calibrated |  |
| CalIsp4 | calisp-aro414 | I285 | 1550 | 1473 | -4.9 | -4.7 | 0.85 | calibrated |  |
| CalIsp5 | calisp-aro414 | I285 | 1503 | 1469 | -2.2 | -1.9 | 0.82 | calibrated |  |
| CancerDescending | cancerdescending | M1297W | 1886 | 1922 | 1.9 | 2.3 | 0.56 | calibrated |  |
| DontDebateThisN5800MinDia | dontdebatethisn5800mindia | N5800-CS | 17243 | 17646 | 2.3 | 9.6 | 3.11 | calibrated |  |
| EZI65-1 | ezi65-1 | J450ST | 1209 | 1283 | 6.2 | 6.3 | 0.60 | calibrated |  |
| Full Metal Jacket1 | full-metal-jacket | O10000 | 11577 | 11417 | -1.4 | 2.1 | 2.28 | calibrated |  |
| Full Metal Jacket2 | full-metal-jacket | O10000 | 9156 | 9597 | 4.8 | 8.4 | 2.43 | calibrated |  |
| Gibb | gibb | I284W | 1193 | 1279 | 7.3 | 7.5 | 0.55 | calibrated |  |
| IonDrive | iondrive | K550W | 2447 | 2610 | 6.7 | 7.7 | 0.80 | calibrated |  |
| Kinsel_P4935_A-601_Rocket | kinsel_p4935_a-601_rocket | P4935 | 13037 | 11752 | -9.9 | -3.9 | 1.88 | calibrated |  |
| L500Roc | l500roc | L500 | 7550 | 7826 | 3.6 | 7.0 | 1.99 | calibrated | first curve point moved from t = 0 to 1 ms |
| Proteus6 | proteus6 | P9381 | 25928 | 22760 | -12.2 | -4.2 | 2.79 | calibrated |  |
| Qu8k | qu8k | Q18000 | 37026 | 32495 | -12.2 | -1.5 | 3.44 | calibrated |  |
| Rabia-ShortFinCan | rabia | L730 | 3226 | 3035 | -5.9 | -3.4 | 0.88 | calibrated | first curve point moved from t = 0 to 1 ms |
| Rabia | rabia | L1080BB | 3885 | 3686 | -5.1 | -4.3 | 1.17 | calibrated |  |
| Raven | raven | J570W | 2687 | 2820 | 5.0 | 5.9 | 1.08 | calibrated |  |
| Thunder&Lightning | thunder&lightning | I284W | 1090 | 1213 | 11.3 | 11.5 | 0.55 | calibrated |  |
| Torrent | torrent | M1850GG | 3904 | 4097 | 4.9 | 7.1 | 1.24 | calibrated |  |

| Airframe | n | MAPE % | Median signed % | Scatter floor % | Bar % | Pass |
|---|---:|---:|---:|---:|---:|---|
| blister | 1 | 8.6 | -8.6 | 0.0 | 10.0 | PASS |
| byrum | 1 | 8.3 | -8.3 | 0.0 | 10.0 | PASS |
| calisp1 | 1 | 2.4 | -2.4 | 0.0 | 10.0 | PASS |
| calisp2 | 1 | 2.6 | 2.6 | 0.0 | 10.0 | PASS |
| calisp3 | 1 | 4.3 | 4.3 | 0.0 | 10.0 | PASS |
| calisp-aro414 | 2 | 3.6 | -3.6 | 1.5 | 10.0 | PASS |
| cancerdescending | 1 | 1.9 | 1.9 | 0.0 | 10.0 | PASS |
| dontdebatethisn5800mindia | 1 | 2.3 | 2.3 | 0.0 | 10.0 | PASS |
| ezi65-1 | 1 | 6.2 | 6.2 | 0.0 | 10.0 | PASS |
| full-metal-jacket | 2 | 3.1 | 1.7 | 10.5 | 15.5 | PASS |
| gibb | 1 | 7.3 | 7.3 | 0.0 | 10.0 | PASS |
| iondrive | 1 | 6.7 | 6.7 | 0.0 | 10.0 | PASS |
| kinsel_p4935_a-601_rocket | 1 | 9.9 | -9.9 | 0.0 | 10.0 | PASS |
| l500roc | 1 | 3.6 | 3.6 | 0.0 | 10.0 | PASS |
| proteus6 | 1 | 12.2 | -12.2 | 0.0 | 10.0 | FAIL |
| qu8k | 1 | 12.2 | -12.2 | 0.0 | 10.0 | FAIL |
| rabia | 2 | 5.5 | -5.5 | 0.0 | 10.0 | PASS |
| raven | 1 | 5.0 | 5.0 | 0.0 | 10.0 | PASS |
| thunder&lightning | 1 | 11.3 | 11.3 | 0.0 | 10.0 | FAIL |
| torrent | 1 | 4.9 | 4.9 | 0.0 | 10.0 | PASS |

Flights 23/23; Astraea mean |error| 5.8 % (20 within 10 %); RASAero II on the same flights 5.4 %.

**17 of 20 airframes pass** (Amendment 1 bar). Astraea's mean |error| over the
23 flights is 5.8 % (20 within 10 %); RASAero II's own published error on the
same flights is 5.4 %. Fails: Qu8k and Proteus 6 (both −12.2 %, Mach 3.4 and
2.8: the supersonic space-shot drag gap already recorded in S1) and Thunder &
Lightning (+11.3 %, where RASAero II is +11.5 %, pointing at the inputs).
