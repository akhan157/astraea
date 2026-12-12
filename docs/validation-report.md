# Read a validation audit offline

Use Node from the repository root with a complete JSON report from the [validation audit](validation-audit.md). The command writes GitHub Flavored Markdown to standard output. It needs no build, packages, network, solver or raw logs.

**Keep the output private until reviewed.** It contains flight and vehicle identifiers, sources, timestamps, sensor details, linkable hashes, reasons and reviewer names. Free text can reveal locations, contact information or file paths. Check permissions and redact a separate sharing copy. Keep original evidence intact. The command escapes table delimiters and control characters as Unicode escapes and does no anonymization.

## Replay a saved score

For a local consistency check, use a new destination distinct from the input. Shell redirection truncates the destination even if verification fails.

```sh
node scripts/validation-report.mjs first-score.json > first-score.md
```

For independent checks, replace PLAN_DIGEST with the custodian’s retained plan seal and ORIGINAL_DIGEST with originalDigest from the archived first score. Both are lowercase SHA-256 hex. The last argument is optional.

```sh
node scripts/validation-report.mjs reviewed-score.json PLAN_DIGEST ORIGINAL_DIGEST > reviewed-score.md
```

The command reruns the existing audit using the embedded plan, observations and corrections. It checks the plan seal, recomputes the original observation digest and compares the complete replay with the saved JSON using canonical JSON equality. Invalid inputs, digest mismatches and changed results fail with a nonzero exit status and no Markdown. Keep the scorer commit with the evidence so the same implementation is available for replay.

A self-consistent report can be regenerated with different inputs. Only independently retained digests anchor the plan and first observations. Neither digest covers later correction approvals. Check the correction history, raw file hashes and disclosure times separately.

## Read the tables

- Check the cohort kind and all eligibility decisions first. Synthetic and retrospective results cannot establish prospective performance.
- Read original results alongside corrected results when edits exist. The [synthetic example](validation-audit.md) moves from an outside apogee reading to an inside range and retains a missing time to apogee.
- Phase errors retain the scorer’s units, signed and absolute ranges, and separate percentage sample sizes. Missing readings carry reasons. A dash means unavailable or inapplicable.
- Coverage and nominal level are fractions. Only held-out inside and outside readings contribute to n. Inspect missing, indeterminate, development and unknown counts separately. Wilson bounds describe sampling uncertainty under independence. Repeated flights can be correlated.

Run the synthetic command tests with `node --test scripts/validation-report.selftest.mjs`.

Numbers in tables use up to five significant digits. Retain the JSON for full precision. Error messages omit local paths and identifiers.
