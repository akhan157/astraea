# Astraea roadmap

[README](../README.md) · [Release history](../CHANGELOG.md) · [Flight evidence](accuracy.md)

**Stable release · 1.0.0.** The [development milestones](#priorities-after-10) through 1.5 are on `main`. The [product QA campaign](reviews/v1.5/product-qa-campaign.md) is still open. Experimental 2.0 work remains separate from the workstation.

![Astraea roadmap through stable 1.0, with 1.5 in product QA, followed by design iteration, accuracy and validation, advanced flight simulation, and calibration and intelligence.](roadmap.svg)

## Release history

| Stage | What changed | What it revealed |
| --- | --- | --- |
| **0.9 · Unpublished** | First release candidate, later superseded before publication. | One small subsonic rocket ran 6–10% high in a blind test. One vehicle was not enough to support a release. |
| **0.10–0.11 · Design and simulation** | 3D airframe view with material-aware rendering. Built-up axial drag became the default flight model. Typical-error line on results. | Development data showed 5.6% mean apogee error across 20 published rockets. The model was chosen on those flights, so the figure was not a blind result. |
| **0.12 · First public blind cohort** | The team hashed logs and committed predictions and scoring code before opening the logs. | **B1–B6 failed the 1.0 gate.** One of six vehicles was within ±10%. Main descent was predicted too slow. |
| **0.13 · Second blind cohort** | B7–B14 covered eight vehicles from six sources at Mach 0.28–1.44. | Clean subsonic flights with measured mass landed between −3.3% and +5.4%. Transonic and supersonic boattails remained the weak region. The gate stayed open. |
| **0.14 · Flight models** | More nose-cone shapes, native two-stage authoring, multi-fin and canard downwash, a higher-altitude atmosphere fallback and jettisoned booster paths. | Two-stage flight predictions still need blind testing. |
| **0.15 · Transonic drag rework** | RANS-calibrated transonic and supersonic boattail drag became the default. Rail-button and collegiate `.ork`/`.rse` imports were hardened. | Subsonic drag remained bit-for-bit unchanged, which kept the earlier evidence valid below Mach 0.80. |
| **0.16 · Workstation** | Design, Aero, Flight, Verify and Build share one project. Staged 3D parachute and plume playback. Usability fixes from a student trial. | Physics was unchanged from 0.15. The release focused on making the existing model usable. |
| **1.0 · Stable** | Subsonic steep-boattail separation drag. Four real-world import fixes surfaced by blind files. Full B15–B27 record published. Beta banner removed. | Nine of 13 vehicles, selected after audit, had apogee errors within ±10%. The table below separates those results from misses and exclusions. |

### What 1.0 already gives a team

- Checkpoints, saved runs, one-variable sweeps and A/B comparison.
- Drag calibration from a flight log.
- A calibrated 90% apogee interval on every in-range run, with Monte Carlo bands labelled as input dispersion only.
- A `Build → Model & evidence status` panel that states the limits shown here.

## Flight evidence

See the [flight inventory](flight-validation/coverage.md) for repeat flights, engine builds and gaps by configuration.

The [B15–B27 record](accuracy.md) covers **13 vehicles**. Nine composite-motor collegiate and high-power vehicles, selected after post-unseal audits, were within ±10% of audited apogee (mean error +2.41% to +2.51%). Two flights had unresolved comparisons (B17 deployed early and B21 lacked a confirmed motor match). Two missed the target (B25 and B26).

Eight of the nine successful predictions used an earlier engine. **Only B27 was tested blind after the 1.0 correction.** The nine results span multiple engine versions and cannot establish a pass rate for the released engine.

| Prediction | Regime | Status | Basis |
| --- | --- | --- | --- |
| Apogee | Composite-motor collegiate and high-power flights, Mach 0.29–1.79 | **Blind subset** | All nine reported successes fell inside the 90% prediction interval. |
| Apogee | Same regime, post-fix test build | **One vehicle** | Only B27 (−6.5%) was predicted blind after the 1.0 fix. |
| Apogee | Steep subsonic boattails (`L/ΔD < 3`) | **Known miss** | B25 remains +19.0% after the separation-drag fix. |
| Apogee | Low-power black-powder flights | **Known miss** | B26 is −17.3%. It sits outside the high-power envelope. |
| Apogee | Freeform fins and other shapes that fall back to legacy drag | **Limited** | About 26% low across 10 development flights of one vehicle. Blind B6 also had a custom motor. |
| Apogee | Mach 2.5 and above | **Outside scope** | About 12% low on Qu8k and Proteus 6. Flagged in Aero and Verify. |
| Descent rate | Main parachute | **Biased** | Three blind flights in B1, all predicted too slow. Effective-Cd guidance only. |
| Time to apogee, landing drift | Any | **Partial** | Frozen differences exist. Timing and GPS extraction need review. |
| Rail-exit speed, in-flight stability | Any | **Numerical and wind tunnel only** | No flight comparison. |
| Two-stage, cluster, airbrake | In flight | **Untested** | Features exist. No flight record has been scored. |
| Transonic drag | ARCAS short body, wind tunnel | **Failing research target** | 15.7% CA error against a 15% target. CP travel through the transonic rise is understated. |
| Supersonic drag | Wind tunnel | **Unvalidated** | The published comparison lacks base-corrected axial-force data. |


## Priorities after 1.0

**Shipped** features appear in the release history. **Merged** means the code is on the main branch and may be newer than the downloadable release. **Next** marks the first priorities. **Planned** items have a defined outcome and follow those priorities. **Research** items still need evidence that the approach works. These labels describe intent without assigning release dates.

### 1.1 · Learning and workspace navigation

New projects and existing files use the same format in all three views. Choose a view on the start screen, in Help, or from the command palette. Switching views keeps the project and run history intact.

| View | What it shows |
| --- | --- |
| Essentials | The default for new users. A tip for the current workspace, contextual help and fewer Design controls. Choose More tools to reveal secondary actions. |
| Engineering | The full workspace and detailed status bar. Existing Advanced preferences open here. |
| Research | Engineering plus an expandable run record with the engine identity, result status and recording time when available. Experimental models remain a separate opt-in. |

Use the start screen or Project menu to search the browser library by project or vehicle and sort by name or recent activity. Deleting a saved copy requires confirmation. File downloads remain the portable backup.

Before release, run the [beginner study](reviews/integrated-draft/beginner-study.md) and check desktop packages. Browser walkthroughs cover navigation and save behavior but cannot measure what first-time users understand.

### 1.2 · Project history and iteration

The goal is to let a teammate reopen a project, trace a decision back to the evidence available at the time and compare revisions without losing the original record. The [combined review](reviews/v1.2/review.md) covers the workflow, findings and remaining acceptance checks.

| Workstream | Acceptance check |
| --- | --- |
| Project timeline | Find a checkpoint, a saved case and a linked log by name or variant. Navigate to the selected record without replacing the active design. |
| Experiment notes | Record what changed and why. Reopen the note with its project and identify missing references. |
| Portable archive | Move a project with its variants, checkpoints, notes and linked evidence into a clean browser profile. Reject a damaged archive without changing existing work. |
| Comparison reports | Export a readable comparison with recognized input changes, check changes, provenance and stale or missing result warnings. |
| Integrated review | Exercise the full workflow across workspace modes and browsers, including keyboard access, older projects, failed imports and unsaved edits. |

Keep raw logs and location data private unless sharing is intentional. A complete archive can contain sensitive material in older revisions as well as the current project.

### 1.3 · Evidence and validation

The public validation dashboard under Flight evidence shows which historic flight comparisons are available by metric and engine build. [Review the category limits](flight-validation/coverage.md) before using the [inventory](flight-validation/score-inventory.md). Recorded differences include disputed measurements. The counts do not measure the chance that a future prediction will be correct.

For an independent comparison, [seal an audit plan](validation-audit.md) before viewing outcomes. Keep original scores, exclusions and corrections separately identifiable. New prospective accuracy claims still require fresh observations and independent verification.

### 1.4 · Team review and handoff

1. In **Design → Revisions**, save a checkpoint and choose **Set up team**. Enter the owner and add one contributor per line. The project dashboard can search, filter and group saved copies by team or owner.
2. Pick your name and check the checkpoint label and time. Comment, reply or request changes. Resolve all requests before recording approval. A new request cancels previous approval. Only that saved checkpoint carries the decision. Missing or mismatched links remain readable without approval.
3. Preview the **Team handoff** before exporting printable HTML or Markdown. Both include names, history and discussion. To continue editing on another machine, share a **complete archive**. Open it under a new library name to preserve the previous copy.
4. Agree who returns the next archive. Copies have no live sync or automatic merge. Names are self-reported and anyone with the file can edit the record. Team review is neither a digital signature nor flight authorization.

Under **Contributor history**, choose **Remove team details** to remove the roster, history and discussions from future saves of that project. Undo restores them. Existing exports and other copies retain their data. Flight-share bundles omit team details and experiment notes, but may contain raw logs and location data.

### 1.5 · Professional maturity

The [workstation guide](workstation-guide.md) covers first use, keyboard navigation, recovery, sharing and updates. The [release review](reviews/v1.5/review.md) covers keyboard access, reduced motion, startup size, recovery after a render failure and desktop update verification. Browser automation cannot establish accessibility compliance or measure novice comprehension. The [first-session study](reviews/integrated-draft/beginner-study.md) remains a separate acceptance step.

### Project file compatibility

The 1.5 development milestone reads earlier projects. Team projects use wire format 1.15.0. Without a team, projects use 1.14.0 when they include experiment notes and 1.13.0 otherwise. Older readers refuse unfamiliar formats. A regular project file carries review messages but leaves the checkpoints behind. Use a complete archive to preserve the links.

Experiment notes belong to the project. Restoring a checkpoint leaves them in place. New checkpoints store their own checkpoint descriptions and omit experiment notes. Previously exported files and older snapshots may still contain private notes.

### Existing tools

- Open **Design → Revisions** to save a checkpoint, branch a variant and compare inputs, recorded results and checks. Older checkpoints may lack check details.
- In **Verify → Flight history** in the flight overlay, link an imported log to a revision and a completed prediction. Save the project to retain the comparison. The evidence ledger can contain raw GPS data. Review it before sharing.
- The [offline audit](validation-audit.md) records predictions, missing measurements, exclusions and reviewed corrections. Its synthetic example exercises the scorer. New blind results still require unseen logs and independent custody.

### Design iteration

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Named design variants** | Branch from a checkpoint and reopen both versions with their inputs and results intact. |
| Merged | **Side-by-side revision comparisons** | Show changed inputs beside changes in apogee, stability, descent and rule checks. Flag results that need a fresh run. |
| Merged | **Flight history by revision** | Link each log to the design that flew and preserve its original prediction after later edits. |
| Planned | **Sensitivity analysis** | Rank the inputs that most affect a selected result and show the range tested for each input. |
| Research | **Multi-variable optimization** | Compare feasible designs with a saved baseline and explain which constraints rule out other options. |

### Accuracy & validation

| Status | Work | How to verify progress |
| --- | --- | --- |
| Next | **Blind tests on new vehicles** | Freeze the released engine, inputs, eligibility rules and scorer before opening logs. Publish the first automated result, exclusions and corrections separately. |
| Next | **Time to apogee and descent rates** | Report errors for each flight phase, including missing observations. Break results down by engine version, airframe, source and flight type. |
| Planned | **GPS landing dispersion checks** | Compare measured landing positions with predicted regions and report how often each region contains the landing. |
| Planned | **Low-power and steep-boattail tests** | Track B25 and B26 as regression cases. Measure improvement on fresh vehicles in each group separately. |
| Planned | **Independent verification** | Have an independent custodian hold the logs until predictions are frozen and reproduce the published scores. |

### Advanced flight simulation

| Status | Work | How to verify progress |
| --- | --- | --- |
| Planned | **Recovery and canopy dynamics** | Compare descent rates across canopy types and deployment phases using flights held out from calibration. |
| Research | **Three or more stages** | Evaluate extended staging separately from the existing two-stage model. Publish flight comparisons for each supported configuration. |
| Research | **High-altitude atmosphere** | Check atmospheric predictions against independent reference profiles and document the supported altitude range. |
| Research | **Transonic and high-speed drag** | Compare drag and center-of-pressure movement with wind-tunnel measurements. Report high-Mach flight errors separately. |
| Research | **Hybrid and liquid propulsion** | Document model assumptions and evaluate each propulsion type against its own flight records. |

### Calibration & intelligence

| Status | Work | How to verify progress |
| --- | --- | --- |
| Merged | **Prediction vs. flight summaries** | Extend the existing overlay with a phase-by-phase summary of errors and gaps in the log. |
| Planned | **Automated design feedback** | Preview how a suggested change affects every check. Keep the original variant and make the change undoable. |
| Planned | **Prediction interval refinement** | Report how often held-out flights fall inside the interval by flight type, alongside sample size, bias and interval width. |
| Research | **Multi-flight calibration** | Compare single-flight and pooled calibration on an unseen flight of the same airframe. |

Existing two-stage, cluster and airbrake features also need separate blind flight comparisons. Record each configuration independently so that new results apply only to the flights they cover.

## How progress is recorded

- Move completed proposals into the release history when users can reproduce the outcome. Link the release and update the [graphic](roadmap.svg) and [website](../index.html#roadmap).
- Publish the first score, exclusions and corrections together. Once a flight informs a fix, keep it for regression testing and use fresh flights for blind evaluation.
- Expand accuracy claims only for the metrics and flight types supported by new evidence. Astraea remains an engineering design tool. It cannot approve a flight.
