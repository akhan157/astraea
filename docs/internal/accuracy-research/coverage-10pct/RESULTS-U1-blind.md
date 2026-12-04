# U1 — first blind (untouched) result

Predictions frozen in `PREDICTIONS-FROZEN.json` at commit `80ae570` (code
`9980d431`, engine `d7f88b33…`) before any of these logs was opened. The logs
were then opened once by `scripts/score-frozen-predictions.mjs`, which reads
the pad pressure and apogee in the same pass (METRICS §1, §6) and interpolates
the frozen table at the pad's pressure altitude. Outcomes:
`OUTCOMES-UNTOUCHED.json`. Nothing was changed between freezing and scoring.

| Flight | Motor | Pad elev. m | Measured m | Frozen prediction m | Error % | Eligible |
|---|---|---:|---:|---:|---:|---|
| Adventurer 2022-06-09 | J825R | 844 | 2561.0 | 2845.6 | +11.1 | yes |
| Adventurer 2022-06-10 | J570W | 832 | 2662.4 | 3078.5 | +15.6 | yes |
| Adventurer 2022-06-11 | J530 | 828 | 2856.5 | 3249.7 | +13.8 | yes |
| Standard Vulcanite 2021-02-05 | G78G | 790 | 453.7 | 420.6 | −7.3 | yes |
| Standard Vulcanite 2021-04-10 | J270W | 856 | 1836.7 | 1810.5 | −1.4 | yes |
| Standard Vulcanite 2021-04-10 | H128W | 854 | 631.9 | 693.4 | +9.7 | yes |
| Mini DX3 standard 2021-04-10 | G138T | 852 | — | 1315.8 | — | no: A3 (log never shows descent); the DOFPro page also notes a Mini DX3 that "shredded at Max-Q" |

| Airframe (status U) | n | MAPE % | Median signed % | Bar % | Result |
|---|---:|---:|---:|---:|---|
| Standard Vulcanite (new airframe) | 3 | 6.2 | −1.4 | 10 | **PASS** |
| Adventurer (same airframe as D/E flights) | 3 | 13.5 | +13.8 | 10 | **FAIL** |

**Reading.** The new airframe passes blind. The Adventurer is high on every
2022 flight (+11 to +16 %) and on the 2021 J530 (E, +15 %), while the 2021
J510W (D) was +2.4 %. 2022 conditions are undocumented (ISA, calm assumed),
and the page lists a Featherweight GPS on these flights whose mass may not
be in the 2,040 g figure; neither can be checked, and no value is fitted.
