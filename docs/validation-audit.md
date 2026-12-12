# Auditing a prediction cohort

Run the offline audit with Node from the repository root. The example below is synthetic. Each plan covers a single cohort and a single nominal prediction interval level. Use separate plans for retrospective and prospective work.

## Before disclosure

1. Record the engine version and compute the SHA-256 of the actual binary and each exact input file with `node scripts/validation-audit.mjs hash FILE`. Keep those files and the scorer’s Git commit with the plan.
2. List every candidate flight, including exclusions. Record the eligibility rule and each decision before viewing measurements. Use a unique flight ID for each flight. For held-out status, use true for unseen test data, false for development data and null for unknown.
3. Save the plan as `plan.json`. Set the kind to `prospective`, `retrospective` or `synthetic`. Use UTC or an explicit timezone offset. The example digests are placeholders.

```json
{
  "kind": "synthetic",
  "scorer": "phase-errors-v1",
  "sealedAt": "2026-01-01T00:00:00Z",
  "eligibilityRule": "Complete inputs",
  "nominal": 0.9,
  "flights": [{
    "flightId": "example-1",
    "source": "fixture",
    "vehicle": "example",
    "engine": "sample",
    "flightType": "example",
    "inputSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "engineSha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "eligible": true,
    "reason": "Complete inputs",
    "heldOut": true,
    "predictions": {
      "apogeeM": {"value": 100, "interval": [90, 110]},
      "timeToApogeeS": {"value": 10}
    }
  }]
}
```

Other supported metrics are `drogueDescentMps`, `mainDescentMps` and `landingDistanceM`. Landing distance is radial and cannot establish coverage of a geographic region.

Run `node scripts/validation-audit.mjs seal plan.json`. Have an independent custodian retain the plan, digest and receipt time before releasing the logs. The digest protects the plan only when checked against that external copy. The audit checks stated times and hash formats. Independent verification requires recomputing the file hashes and confirming disclosure times.

## Original score

Save one entry per eligible flight in `observations.json`. Record the actual log digest and measurement source. Provide a number, a two-endpoint range or an explicit missing reason for each prediction.

```json
[{
  "flightId": "example-1",
  "sensor": "synthetic",
  "logSha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  "openedAt": "2026-01-02T00:00:00Z",
  "values": {"apogeeM": 120, "timeToApogeeS": {"missing": "Recording gap"}}
}]
```

Use the retained digest in place of DIGEST. Archive the first report and its originalDigest with the custodian before reviewing corrections.

```sh
node scripts/validation-audit.mjs score plan.json DIGEST observations.json > first-score.json
```

## Corrections

Keep the original measurements intact. Store one reviewed replacement per corrected flight and metric in `corrections.json`.

```json
[{
  "flightId": "example-1", "metric": "apogeeM", "value": [98, 102],
  "reason": "Synthetic correction example", "reviewer": "Example reviewer",
  "at": "2026-01-03T00:00:00Z"
}]
```

```sh
node scripts/validation-audit.mjs score plan.json DIGEST observations.json corrections.json > reviewed-score.json
```

Compare originalDigest with the archived first score. Publish both reports, excluded cases and reasons together. The example has one original miss, one corrected interval hit, and one missing observation. Signed errors use prediction minus observation. Coverage uses only unambiguous held-out observations with intervals. Missing and partially overlapping readings appear separately. Mean width covers all declared held-out intervals. Repeated flights of one vehicle can be correlated, so interpret the Wilson bounds cautiously.

## Verify and share a report

Before disclosure, follow the [custody checklist](validation-custody.md) to retain the scorer identity and receipt independently. After disclosure, run the custody verifier against the original files. Compare its plan and observation digests with the independently retained plan seal and first score.

Use those retained digests to [replay the report as Markdown](validation-report.md). Review the rendered report for identifiers and private information before sharing. A matching replay establishes consistency with the retained inputs. Independent review of measurement extraction and corrections is still required.
