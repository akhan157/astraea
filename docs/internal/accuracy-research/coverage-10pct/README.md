# Coverage-10pct programme (branch `accuracy/coverage-10pct`, started 2026-12-03)

Goal: ≤10 % mean absolute apogee error per airframe on the qualified
measured-flight benchmark, and engineering acceptance for every row of a
finite coverage matrix covering standard and nonstandard airframes, staging,
clusters, airbrakes, solid/hybrid/liquid propulsion, subsonic→supersonic
flight and recovery.

Frozen before any implementation (commit that introduces this folder):

| File | Contents |
|---|---|
| [COVERAGE-MATRIX.md](COVERAGE-MATRIX.md) | Required rows, reference route and predeclared acceptance checks |
| [EVIDENCE-INVENTORY.md](EVIDENCE-INVENTORY.md) | Every measured flight considered, its data status, availability and exclusion |
| [METRICS-AND-TOLERANCES.md](METRICS-AND-TOLERANCES.md) | Metric definitions, per-output eligibility rules, tolerances, freeze protocol |
| [BASELINE.md](BASELINE.md) | Baseline numbers on the development data at the branch base |

Later files (written after the freeze, never edited retroactively):
`RESULTS-*.md` per method change, `PREDICTIONS-FROZEN.json` before the
untouched outcomes are opened, `ACCEPTANCE-REPORT.md` at the end.

Raw inputs stay outside git (`~/rocketry-data/`), pinned by SHA-256.
