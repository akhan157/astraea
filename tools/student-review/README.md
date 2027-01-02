# Student workflow review

A development tool for auditing Astraea with interchangeable models. No app imports, model SDK, API keys, training jobs or automatic uploads. Use Python 3.10+ from this directory. The tool produces a prompt. The chosen model supplies the judgment. Each review represents a simulated participant.

## Start a review

Choose one [task](tasks.md) in a fresh conversation. The [background notes](context.md) are drawn from public engineering and product documentation. The [protocol](instructions.md) defines the report. Keep old findings and code out of the observer’s context until the first pass is complete.

For live exploration, give a browser-capable agent the output and a URL for an isolated practice build. A local preview is preferable for unreleased changes. Pass `/app/` for the Classic workstation or `/app/?ui=flightline` for Flightline.

```sh
python review.py B
```

For repeatable comparisons, capture the public practice example once. These steps require Playwright and Chromium only for capture. Use a fresh output directory per run. By default, `capture.py` uses Playwright’s bundled Chromium and targets the **Classic** frontend (`/app/`). Pass `--url` to target a different build, `--ui flightline` (or a URL containing `?ui=flightline`) to capture **Flightline**, and `--executable-path` only if your environment requires a specific Chromium binary.

```sh
python -m pip install playwright
python -m playwright install chromium
python capture.py runs/demo
python review.py A --evidence runs/demo > runs/brief-A.md

# Capture the Flightline frontend instead of Classic:
python capture.py runs/demo-flightline --ui flightline
```

Inspect `run.json`, screenshots and text. Confirm the intended project, frontend (`ui` in `run.json`), and current run loaded before interpreting results. After waiting for the initial simulation to complete and dismissing the welcome dialog, the capture walks `Flight`, `Verify`, and `Build` on Classic (or `Flight`, `Checks & rules`, and `Build & files` on Flightline), waiting for each screen’s readiness markers. It supports A and D. Use live exploration for other tasks or supply your own captures. A missing `run.json` after capture means the route did not finish. Browser trust errors require a trusted environment or local preview.

Send the brief to any chat model as plain text or pass it through a CLI that accepts stdin. For example, with an installed Ollama model, set MODEL to its local name and run the following. The CLI must return raw JSON. For manual use, save only the JSON object as `runs/report-A.json`.

```sh
ollama run "$MODEL" < runs/brief-A.md > runs/report-A.json
python review.py A --evidence runs/demo --check runs/report-A.json
python -m unittest -v
```

Only regular top-level `.txt` evidence files are included (directories and symlinks are ignored). Keep reports outside the evidence directory. Screenshots are optional separate attachments. Review all evidence for sensitive data before sending it anywhere. Store private material outside Git. The review ID fingerprints protocol, brief and text, excluding screenshots, model and run metadata. Preserve `run.json`, model identifier, date, settings and viewport alongside the report. A successful check verifies required fields and exact quoted text. It cannot verify the meaning of a quote or certify the engineering.

## Decide what to fix

1. For each claim, open its cited screen. Distinguish a reproducible blocker from a plausible misunderstanding. Retest the strongest alternative explanation. An untested task is a coverage gap.
2. Grade each dimension separately using 0 for absent or contradicted, 1 for partial or assisted, 2 for demonstrated and U for unavailable evidence. Assess task completion, correct interpretation of units and scope, uncertainty, recovery from mistakes, and a handoff another teammate can reproduce. Never score human speed or discoverability from a scripted replay.
3. Prioritize wrong conclusions about evidence or lost work, then blocked workflows, then avoidable effort. Preserve strengths. Record a reproduction and a falsifiable acceptance test before recommending a change. Check existing issues before filing anything.
4. For model comparison use identical review IDs and blind the reviewer to model names. Check for unsupported statements, missed known problems and correct abstention. For release regressions repeat the same task and fixture on each build, record both IDs, and recheck earlier findings.
5. Use the human calibration procedure in `tasks.md`. Add only verified observations to the context with source and scope. Re-run after relevant UI changes or before a release. No scheduled process is installed.
