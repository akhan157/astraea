# Flight evidence outside the main apogee claim

The [published scores](score-inventory.md) cover 37 flight attempts on 27 vehicle IDs across six engine builds. **B26 and B25 DM3 are measured misses.** For clusters, staged flight, active airbrakes, hybrids and liquids, this review found no scored Astraea comparison in the published cohorts. A missing comparison says nothing about error size.

Run `node scripts/flight-inventory.mjs` from the repository root. It checks the generated table against six published prediction/score pairs and the B15–B27 audit, including flight identities and engine hashes. The [source manifest](../../src/evidence/records/inventory-sources.json) pins the source revision and SHA-256 of all 13 inputs. Verify changed bytes against a published commit before updating the manifest. After reviewing a source change, regenerate with `node scripts/flight-inventory.mjs --write`. The category judgments below are a manual review of the linked publications. The check does not classify configurations, inspect logs or rerun simulations.

## What the archives establish

A vehicle is the cohort's B number. Repeated flights, secondary sensors, alternate readings and later replays add no vehicles. Frozen means predictions preceded outcome access under the published self-custody protocol. The [accuracy record](../accuracy.md) separates first scores from audited readings. B1–B6 and B7–B14 failed their gates. The two 0.16.1 cohorts failed their frozen rules. B27 passed on a post-fix test build. Its later identical release replay adds no release-binary blind trial.

| Category | Published comparison | Limit and next evidence |
|---|---|---|
| Low-power black powder | Green Eggs B26, one vehicle and one flight. Published 0.16.1 scored −3.11% initially and −17.31% on audited apogee. [B23–B26 audit](../internal/collegiate-1.0/RESULTS-B23-B26-blind.md) | Keep the audited miss for regression. One case cannot separate propulsion and airframe effects. Seek unseen low-power vehicles with verified flown configuration, measured mass and independent altitude reference. |
| Steep boattail | B25 has two flights on one vehicle. DM2 was off nominal and excluded. DM3 was +27.7% on audited apogee, then +19.0% on the post-unseal 1.0 replay. | Both miss ±10%. Use different vehicles for a blind test of the fix. B11, B12 and B14 span +12.0%, −1.9% and −21.1% on other boattails and do not isolate this shape. |
| Freeform and unusual geometry | [B6](../internal/collegiate-1.0/RESULTS-B2-B6-blind.md) had one unscorable test and one +104.3% legacy result with a custom motor. [B9](../internal/collegiate-1.0/RUN-RECORD-B7-B14-blind.md) used an equivalent trapezoid on three flights. [B24 and B26](../internal/collegiate-1.0/RUN-RECORD-B23-B26-blind.md) ran built-up drag despite freeform inputs. | Count each model path separately. B6 cannot isolate fallback accuracy. Seek known configurations with documented import fidelity for fallback, stepped bodies, canards and multiple fin sets separately. |
| Main descent | [B1](../internal/collegiate-1.0/AUDIT-B1-descent-rate.md) was slow on three flights of one vehicle by 0.88–1.88 m/s. B3 and B4 also ran slow. B10's two differences were +0.07 and +0.26 m/s. | The direction varies. Review phase windows, actual canopy identity, deployment events and sensor agreement before comparing canopy types. Separate drogue, main and touchdown. |
| Time and drift | The frozen files contain 31 time, 24 main and 12 drift differences. [B7–B14](../internal/collegiate-1.0/RESULTS-B7-B14-blind.md) includes B13 L3b's column error and B14's GPS baseline problem. | Audit time origins, units, GPS lock and end-of-log versus landing first. B14's frozen drift difference exceeds 5,000 km in magnitude. Do not average these rows or infer phase accuracy from corrected apogees. |

B17's early deployment and B21's uncertain motor identity remain disputed. B23 and B24 illustrate why a corrected apogee cannot repair a frozen time or descent score. The nine selected B15–B27 successes were chosen after review. Neither their fraction nor the numeric field counts estimate a prospective success rate.

## Repeated hobby flights and prior exposure

The [DOFPro archive](https://dofpro.org/RCK/fltdata/FlightData.html) lists models and logs. Check the [exposure ledger](../internal/accuracy-research/coverage-10pct/EVIDENCE-INVENTORY.md) and subsequent results before treating an archive entry as unseen.

- [M4, build 1fe59f4f](../internal/accuracy-research/coverage-10pct/RESULTS-M4-programme-benchmark.md) reports 32 development or exposed flights on five airframe configurations. Emerald Streak's ten mixed-motor flights changed from −26.3% median on legacy drag to −6.9% on the later comparison (7/10 within ±10%). Top Shot had six comparisons within ±10%. Modified Mini DX3 missed on all eleven. These repeats measure within-configuration variation.
- The [legacy Mini DX3 holdout](mini-dx3-results.md) on 832777a failed its uncertainty rule across three flights of one standard airframe. M4 reused those flights. [U1, build d7f88b33](../internal/accuracy-research/coverage-10pct/RESULTS-U1-blind.md) scored three flights of a new Standard Vulcanite (6.2% mean absolute percentage error) and three of a previously seen Adventurer (13.5%). A seventh attempt lacked descent. Only Vulcanite added a new scored airframe.
- [Cosmic Cargo](README.md) is a single development comparison with uncertain inputs. The [interval calibration](../internal/collegiate-1.0/RESULTS-T2-calibrated-interval.md) reuses published data across 61 flights and 26 airframes. Do not add these overlapping populations.

## Public leads and missing records

The [RocketPy example index](https://docs.rocketpy.org/en/latest/examples/index.html) lists the following leads. The [round 2 protocol](round2-protocol.md) explains exclusions. None of these excluded examples belongs to the ten [round 2 predictions](round2-results.md), which themselves yielded no scorable apogee. An example listing verifies a lead only. Raw channel availability, reuse rights and independence still need review.

| Target | Lead or gap | Needed for a comparison |
|---|---|---|
| Active airbrakes | Camões, excluded for controller use | Synchronized measured deployment history and altitude, plus an explicit distinction between replaying recorded actions and predicting controller behavior. |
| Hybrid | Halcyon 2023 and Defiance Mk. IV 2024 | Separate supported model and verified as-flown records paired to measured outcomes. |
| Liquid | Hedy 2025. Berkeley 2023 was absent from the pinned snapshot. | Confirm source version and flight identity, model applicability and independent observations separately from hybrids. |
| Stepped geometry | Notre Dame 2020, excluded for unsupported shape | Verify that the archived geometry is preserved before scoring. |
| Recovery | DOFPro dual-deploy Vulcanite, two GPS records ending airborne | Check phase coverage and datum. A complete landing record is needed for touchdown or final drift. |
| Cluster | No verified paired dataset in this review | Seek independently documented clustered flights with actual event records and measured altitude. |
| Two stages and three or more stages | No verified paired dataset in either group | Require stage identity, synchronized event observations and separate trajectories for each claimed outcome. Keep stage counts separate. |

A fresh blind record may come from an existing public archive if its outcome remains unseen. Check prior exposure and duplicates, register eligibility and measurement rules, then freeze the build and predictions under independent custody. Publish failures and missing observations alongside successes. Use exposed records for retrospective checks only.

## Catalog follow-up · 2026-12-12

The [RocketPy example index](https://docs.rocketpy.org/en/latest/examples/index.html) currently lists Berkeley 2023, Hedy 2025, Halcyon, Defiance Mk. IV, Camões and Notre Dame 2020. Berkeley appears in this index even though it was absent from the earlier pinned snapshot. The [DOFPro index](https://dofpro.org/RCK/fltdata/FlightData.html) lists two dual-deploy Vulcanite CSV links and a project file. Only catalog listings were checked. No new flight has been admitted or scored.

| Retrieved index | SHA-256 of HTML |
| --- | --- |
| RocketPy | `552e3ddd98a36e6491b8b903763da8c8172685397881c9801dd79e26feebc51c` |
| DOFPro | `b73f6352d6356763ac101a71d1c9574facd22b047d81502223e5e537e04929a3` |

These hashes identify the retrieved pages only. Before admitting a record, an independent reviewer should check reuse rights, duplicate flights, prior exposure and the availability of an actual measurement. Record the disposition even if the candidate is excluded. Keep outcome files with the custodian until the prediction plan is sealed.
