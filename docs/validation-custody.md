# Checking a custodian receipt offline

Use Node 22 and a trusted checkout. This check compares local evidence with an independently retained receipt. A successful match cannot authenticate the custodian, prove independence, establish when someone first saw a log or establish that the measurements were extracted correctly. Confirm those facts separately. Synthetic and retrospective records retain their original classification.

## Before disclosure

Follow the [validation audit](validation-audit.md) to seal the plan. Have the independent custodian retain the plan, seal, scorer Git revision and output of the following command before releasing any logs.

```sh
node scripts/validation-custody.mjs scorer
```

This prints the SHA-256 of a canonical JSON object mapping repository-relative filenames to lowercase SHA-256 hashes of their exact bytes. It covers the validation audit CLI and the audit, canonical and metrics modules in src/evidence/validation. Use the same line endings on both machines.

The custodian records the receipt time, commits to the log hashes and records each actual release time. Obtain the completed receipt directly from the custodian and compare its commitments with the retained pre-disclosure copy. Keep that copy independent of the evidence being checked. This synthetic example uses placeholders for digests.

```json
{
  "custodian": "Example reviewer",
  "independent": true,
  "planDigest": "<retained seal>",
  "scorer": "phase-errors-v1",
  "scorerSha256": "<retained scorer digest>",
  "receivedAt": "2026-01-01T00:01:00Z",
  "disclosures": [{
    "flightId": "example-1",
    "logSha256": "<digest of original log bytes>",
    "disclosedAt": "2026-01-02T00:00:00Z"
  }]
}
```

Use explicit time zones and at most millisecond precision. Receipt must be at or after sealing and strictly before every disclosure. Opening may coincide with disclosure or follow it. Supply exactly one disclosure and one original audit observation per eligible flight. Record missing measurements explicitly as the audit requires.

## After authorized release

Prepare a private JSON inventory with one row per planned flight. File references resolve relative to the inventory. Use trusted local files. Each file must be regular and nonempty. Include inputs and engines even for exclusions. Omit the log field for exclusions.

```json
[{"flightId":"example-1","input":"fixture.input","engine":"fixture.bin","log":"fixture.log"}]
```

Keep the inventory, receipt, observations and underlying files private. Run the check offline using the original observations before applying corrections.

```sh
node scripts/validation-custody.mjs verify plan.json receipt.json observations.json files.json
```

Exit code zero returns a JSON summary containing the cohort kind, counts and digests. Compare originalDigest with the archived first score to detect subsequent observation edits. The check binds the log bytes to both the receipt and observations. It does not bind the measured values to the receipt. On failure the command exits nonzero with a diagnostic on stderr and no summary. Never treat a missing summary as a match.

Run the synthetic tests with `node --test scripts/validation-custody.selftest.mjs`. They generate temporary files and require no external evidence.

For a historical receipt, check out the recorded scorer revision in a clean workspace before verifying. Preserve the exact source bytes. New checkouts use LF for the four hashed files. Review the local inventory yourself before running the command because paths can refer to files outside its directory, including through symbolic links.
