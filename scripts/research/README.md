# 2.0 research · phase availability and interval coverage

Offline, opt-in Node 20+ experiment. From the repository root, run the invented example and CLI tests with no install or build.

```sh
node scripts/research/phase-example.mjs | node scripts/research/phase-coverage.mjs -
node --test scripts/research/phase-coverage.selftest.mjs scripts/validation-report.selftest.mjs
```

The example has eight candidates and one exclusion. In the first cohort (all), six of seven apogee predictions have observations. Four held-out predictions have intervals. One hit and one miss give 1/2 coverage. One partial overlap and one missing observation stay outside that denominator. A synthetic correction changes coverage to 2/2. Main descent has only a partial overlap, so coverage is null. These numbers exercise accounting only. **No independent validation or calibration claim follows.**

## Input and trust boundary

Use a complete [audit](../../docs/validation-audit.md) JSON report only. Never supply raw or sealed logs. The command reads a single file or stdin and writes JSON to stdout. Optional arguments follow the [validation report](../../docs/validation-report.md) convention.

```sh
node scripts/research/phase-coverage.mjs report.json PLAN_DIGEST ORIGINAL_DIGEST
```

Replay uses the existing audit and checks canonical equality of the whole saved report before emitting results. A mismatch fails with an intentionally generic error. Without separately retained digests, a regenerated report can pass. Supplied values anchor only the plan and first observations if sourced independently. Retain the scorer revision and custody records separately. Replay cannot verify actual files, disclosure chronology, correction approval, cohort labels or independence.

**Keep both input and output private.** Output omits per-flight records, reviewer names and reasons but retains arbitrary group labels, vehicle identifiers, engine hashes and potentially unique small cells. Review permissions and redact a separate copy before sharing. Avoid publishing terminal output or committing local reports.

## Reading the results

- Each eligible flight contributes once per metric within a partition. Read all, engine (label plus SHA-256), vehicle, source and flightType separately. Never sum across dimensions or pool the two ascent metrics. Vehicle is the available airframe proxy. The audit requires nonblank metadata. This prototype treats explicit `(unspecified)`, `unknown` and `n/a` labels ignoring case and surrounding whitespace as a null group with missingMetadata set. For missing engine labels, the required build digest is the group key so distinct builds stay separate. The existing scorer requires a nonempty observation list, so plans with no eligible flights cannot be replayed. Other labels remain exact. No values are inferred.
- Each view lists all supported metrics. Eligible equals unpredicted plus predicted. Unpredicted can include inapplicable phases. Predicted equals available plus missing. Mean signed (prediction minus observation) and absolute error ranges use available observations, including development data. Corrections add a separate view. See the full audit for reasons and exclusions.
- Predicted equals withoutInterval plus the three interval counts heldOut, notHeldOut and heldOutUnknown. Only heldOut enters evaluation. It equals missing plus indeterminate plus n. A range fully inside counts as a hit, a disjoint range as a miss and partial overlap as indeterminate. Coverage is inside / n where n equals inside plus outside. Zero n yields insufficient and null coverage and Wilson bounds. The scorer flags 1–9 as small samples. Larger samples remain descriptive. Repeated vehicles can violate Wilson independence.
- Bias uses observed held-out intervals including partial overlaps (biasN). Mean width includes all held-out intervals even with missing observations. Relative width excludes zero predictions. Nominal and coverage are fractions. Landing distance is radial only.

The [published inventory](../flight-inventory.mjs) counts numeric differences including disputed outputs. It cannot supply verified observations, missing reasons or holdout assignments for this replay. No historical backfill, cross-plan pooling, prospective evidence, model changes or production integration is included.
