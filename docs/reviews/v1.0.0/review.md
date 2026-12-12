# Astraea 1.0.0 combined application review

Reviewed December 11, 2026 (New York), release commit `758624a`. The browser walkthrough used the deployed workstation in a private session. The source review used the local checkout, which also contained ongoing landing-page and roadmap work. Those changes were outside the release assessment.

**Recommendation — prioritize a corrective release.** The packaged software starts and reproduces the sample case across platforms. Users can still see an incorrect verification verdict, export mismatched results, or lose work. Correct the public evidence before relying on the headline accuracy claim.

## 1. What a user sees

I walked through Design, Aero, Flight, Verify and Build at 1280 × 800. The example loaded, the 3D viewport rendered, and the graphs, status bar and export gallery were present. The left navigation retained the project across stages. Long project names and several check labels were truncated. The most significant issue was the contradiction within Verify.

### A failed rule disappears from the verdict — critical

Open the default practice project, go to Verify and choose IREC 10k. The header reports **1 fail**, the competition table has a failed row, and the main verdict reads **Passing with 1 caution**, **No failures** and **0 fail**. The bottom bar also shows zero failures. A separate component test reproduced the same omission when a custom rule changed from passing to failing.

![Contradictory competition and overall verdicts](verify.png)

[Verify.tsx](../../../src/console/stages/Verify.tsx#L154) drops four competition rule IDs from the summary whenever generic gates exist, regardless of whether the criteria agree. Derive every verdict from the same qualified results. Combine only equivalent checks and retain the stricter outcome. Add a regression test requiring every failed rule to appear in the overall failure count.

### Narrow screens — medium

At 390 × 844 the desktop-size warning is clear. After “Continue anyway,” toolbar controls overlap, the summary extends beyond its card and the result column falls outside the visible table. A compact read-only summary would be useful here. Make the verdict, failed checks and any scroll affordance visible without horizontal exploration.

![Narrow viewport after continuing](narrow.png)

### First-time usability — high priority for 1.0.1

**A new user can open a project without learning how to complete a first task.** The [start screen](../../../src/console/shell/StartChooser.tsx#L141) offers editable examples, a starter project, import and, when available, previous work. Those are useful shortcuts for returning users. A newcomer has to choose before seeing what they will learn. “Blank rocket” comes with parts already in place, and the examples lead with names and technical details. No choice is marked as the recommended first experience.

The [six-step tour](../../../src/console/shell/Onboarding.tsx#L24) already moves between views and can select a part and reveal its inspector. Its entry point is in the [command palette](../../../src/console/shell/Shell.tsx#L550). The tip explaining how to find it appears inside the tour itself. Closing the start screen writes the same flag as dismissing or completing the tour. That flag cannot tell us who actually learned the workflow. If browser storage is unavailable, the [first-visit check](../../../src/console/shell/Onboarding.tsx#L19) skips the automatic welcome altogether.

**What the tour misses.** Next advances even when the user has done nothing. The cards introduce terms such as “6-DOF” without explaining them and end with export. Users get no practice saving, reopening, or recognizing when an edit has made a result outdated. The contradictory Verify verdict and temporary-save issue make those gaps especially consequential.

**Recommended first session**

1. Lead with **Try a guided example** and a short promise, “Explore a practice project, make one change, and save a copy.” Keep starter, import and resume one click away. Preserve any open work.
2. Highlight one control at a time. Have the user select an item, make a reversible edit and try Undo. Acknowledge each action, offer plain-language definitions in context, and keep Skip available.
3. Show how to distinguish current, updating and outdated results. Ask the user to find an unresolved check and explain what its status means. Fix the verdict discrepancy before teaching this step.
4. Let the user name a copy, see where it was stored and reopen it. If storage is temporary, offer a downloadable copy and keep the unsaved warning visible.
5. Keep **Help → Guided example** visible throughout. Track welcome dismissal, tour progress and completion separately. Offer to resume an interrupted lesson without forcing returning users through it.

**How to evaluate it.** Both [focused tests](../../../src/console/shell/inspectorAuto.test.tsx#L226) passed. They confirm the chooser opens and a tour step reveals the inspector. No novice sessions were conducted. This is a usability assessment based on interface behavior. For a first study, recruit five first-time users including people familiar with other tools. Give them the outcome above without naming controls. Record first click, time to completion, requests for help, wrong turns and whether they can identify stale results and reopen their copy. A proposed initial target is four of five finishing unaided within five minutes, with zero mistaken beliefs that temporary work was saved. Use the observations to revise the flow before a larger study.

## 2. Reporting and storage

The first review used temporary Vitest probes. They reproduced the following behaviors and were removed after testing. These cases still need permanent regression coverage.

| Priority | Reproduction and impact | Acceptance criterion |
|---|---|---|
| Critical | Complete a run, edit an input and start another run. The previous results reappear alongside the edited inputs in the report builder. [Freshness](../../../src/console/hooks.ts#L360) returns running before checking for changes. [Verification data](../../../src/console/stages/RulesetPanel.tsx#L137) only excludes stale runs. | While a run is pending, export a complete immutable prior snapshot with an explicit label or omit its results. Never mix revisions. |
| Critical | Let the recovery read complete after the [three-second startup timeout](../../../src/main.tsx#L25). The UI says the previous session was left untouched, but a subsequent [flush](../../../src/state/workingSession.ts#L107) replaces it, even without an intentional edit. | Preserve a separately recoverable copy until the user resolves the conflict. Test page hide and startup timeout together. |
| Critical | Block IndexedDB and localStorage. The [library](../../../src/state/projectLibrary.ts#L327) saves into memory, and the [menu](../../../src/console/shell/ProjectChrome.tsx#L304) marks the project saved. A new instance cannot retrieve it. | Keep unsaved status, label the session temporary and offer file export. |
| High | Corrupt the localStorage fallback and save a different project. [readMap](../../../src/state/projectLibrary.ts#L266) treats malformed data as empty and overwrites it. | Refuse the write, preserve the original bytes and offer recovery. |
| High | Submit simultaneous saves with the same name. Two slots appear because [lookup and write](../../../src/state/projectLibrary.ts#L398) occur separately. | Enforce normalized name uniqueness within one transaction and surface conflicts. |

Two additional risks emerged from source inspection. They were not reproduced end to end.

- [Project library open and save](../../../src/console/shell/ProjectChrome.tsx#L299) apply asynchronous results without the document checks used in [project I/O](../../../src/state/projectIo.ts#L108). A late open could replace newer edits, or a late save could mark a different revision saved. Test a delayed storage response while changing projects.
- [Verify](../../../src/console/stages/Verify.tsx#L131) downgrades some passes to unknown when run validity is outside PASS. [Report generation](../../../src/console/stages/RulesetPanel.tsx#L213) forwards the raw checks. [Markdown and HTML](../../../src/application/verificationReport.ts#L82) can therefore show a different check status. Qualify results before passing them to any renderer.

## 3. Accuracy and evidence

The [published table](../../accuracy.md#L105) disagrees with the [audited records](../../internal/collegiate-1.0/RESULTS-B15-B22-blind.md#L37) on six of nine identities, including measured and predicted altitudes.

| ID | Public table | Archived vehicle |
|---|---|---|
| B15 | MASA J350W | PSAS Launch 14 |
| B16 | NUSTARS Subscale | ICL APEX I |
| B18 | Vanderbilt NASA SL | Space Concordia Arcturus |
| B19 | CalPoly Spaceport | ICL ASTRA Mk 1 |
| B20 | OSU Spaceport | Northeastern PTR |
| B22 | Purdue-style HPR L3 | Procyon Vega |

The nine printed errors average **+1.46%**. The advertised **+2.45%** cannot be derived from that table. Depending on the archived B20 and B22 endpoints, the nine selected rounded errors average about +2.41% to +2.51%. B22 alone ranges from +8.84% to +9.42%. The archived higher-speed subset includes B15, B16 and B18 where the public list uses B19, B20 and B22.

**What can be claimed today.** Nine selected vehicles were within ±10% on the audited readings across multiple engine builds. Of the 13 vehicles B15–B27, B17 and B21 have disputed comparability, B26 is low-power and B25 includes a clean composite-motor miss. Retaining B25 DM3 alongside the selected nine gives **9 of 10** within ±10% under that retrospective definition. Its original error was +27.7%, with +19% reported after the fix. Neither figure is a prospective pass rate for all of 1.0. Do not infer 90% population coverage from the selected sample.

### Independent checks of existing measurements

- All 20 input files and 25 telemetry files matched the three local SHA-256 manifests. This checks integrity against the archive. It cannot prove historical blinding or the as-flown configuration.
- I ran all three frozen scoring scripts against copies of the metadata. All three JSON outputs matched except for scoring timestamps. B15–B22 and B23–B26 failed their original automated gates. B27 passed. The first two published interpretations depend on later corrections.
- Separately parsing the raw data confirmed the AltOS state labels, including state 5 as coast. The coast maxima were B23 7,524.12 m, B25 DM2 1,388.40 m, DM3 2,766.44 m and B26 114.55 m. B24 GPS peaked at 3,018.68 m AGL. These agree with the [audited readings](../../internal/collegiate-1.0/RESULTS-B23-B26-blind.md#L33). Choice of sensor and exclusion rules still matter.
- For [B27](../../internal/collegiate-1.0/RESULTS-B27-blind.md), subtracting the median of the first 20 altitude samples from each channel's maximum reproduced 7,094.68 m and 7,090.68 m. The prediction was 6,633.0 m, or −6.51% against the primary reading. The archived GPS comparison was −11.33%. The chosen reference changes the pass/fail outcome at ±10%.

**Correction plan.** Publish a versioned, machine-readable record with one ID per vehicle and separate flight IDs, exact engine digest, measurement source, eligibility decision and timing, and original versus audited results. Generate the website, workstation and documentation from it. Test aggregate arithmetic, membership and exclusions instead of only [pinning the claim string](../../../src/console/evidenceClaims.test.ts#L10). Preserve the original score files.

This review used existing measurements. There was no new physical flight, independent instrument calibration, fresh blind cohort or independent derivation of the full solver. Replaying a case does not increase the number of tested vehicles.

## 4. Distribution and cross-platform checks

I downloaded the [1.0.0 release](https://github.com/akhan157/astraea/releases/tag/v1.0.0). All 17 assets matched GitHub SHA-256 digests. All seven updater payload signatures verified against the configured public key. All 11 manifest entries matched the corresponding signature files. These checks do not establish operating-system code signing or notarization.

| Platform | Evidence | Limit |
|---|---|---|
| Linux x86-64 | Extracted the published .deb into an isolated directory and ran its self-closing smoke mode with separate storage. WebGL 2 and the WASM worker initialized, the sample completed and no page errors were reported. | No system package registration, removal, AppImage or RPM launch. |
| Windows x64 | Inspected the published MSI payload. The [Windows CI run](https://github.com/akhan157/astraea/actions/runs/48909637934) installed an NSIS build and launched it. Its downloaded report passed. | No fresh Windows host run or MSI installation. The CI installer was built separately. |
| Apple Silicon and Intel macOS | Inspected both published app archives. Both [macOS CI reports](https://github.com/akhan157/astraea/actions/runs/48909637944) passed packaged launch and sample execution. | No fresh Mac host, DMG installation or Gatekeeper assessment. |

The Linux run and three CI reports agreed on the default example's 546.54 m result. Windows logged a window-class cleanup error despite the passing report. No visible failure was established. No live update was installed.

### Reproducibility across release binaries

I extracted the embedded WASM from the Linux .deb, Windows MSI and both macOS app archives and replayed the B27 prediction harness separately with each one. All four produced exactly the archived case data, including the numerical outputs. The generated timestamp and engine digest differed.

| Binary | SHA-256 prefix |
|---|---|
| Original B27 test | `77c737fc0b13a1aa` |
| Linux | `67f37806a0a1679a` |
| Windows | `e32032855126d09c` |
| Both macOS builds | `f87751ce3e44d3bc` |

The previous description of B27 as blind on the exact released binary was too strong. The evidence supports one frozen test build and four subsequent matching replays. Record per-platform hashes in the release manifest and run the comparison in CI.

## 5. Test coverage and release order

The first pass recorded 2,562 frontend tests, 517 Rust core and engine tests, and 12 desktop tests passing. TypeScript passed. Thirteen Rust tests were ignored. These 3,091 passes exclude the temporary probes and subsequent replays. The full suite was not repeated in the second pass.

1. **1.0.1** — correct the claims, make every verdict and report consistent, and protect unsaved work. Include permanent tests for each reproduced defect. Make the guided example visible at startup and in Help, then test it with newcomers.
2. **1.0.2** — exercise delayed saves, conflicting tabs, failed storage, invalid-run exports, narrow layouts and per-platform replay in CI.
3. **1.1** — add named variants and revision comparisons. Store inputs, outputs, engine identity and evidence together so users can reproduce each decision.
4. **Further validation** — define scope, metrics, exclusions and measurement sources before inspecting fresh outcomes. Report misses, unscorable records and uncertainty separately. Keep development, retrospective and prospective results distinct.
