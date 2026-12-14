# A simpler default workspace for Astraea

December 13, 2026 · Three independent software walkthroughs · Proposed design, pending student testing

**Keep the interaction between selection, editing, immediate feedback and Undo. Simplify everything competing with that interaction.** A student should be able to close the guide, repeat a change, understand the result and find the saved project tomorrow using the same controls.

## What the reviewers actually tried

Each reviewer used the local build with the [first round of simplifications](first-session-simplicity.md). Claude and Gemini received the same task brief without the previous conclusions. These are model observations, with no human success rates or measured student preferences.

| Reviewer | Astraea | OpenRocket 24.12 | RASAero II under Wine |
| --- | --- | --- | --- |
| [GPT walkthrough](student-workflow-walkthrough.md) | Completed the guide, edit, undo, run, checks, named library save and reopen. Explored all five workspaces, blank start, Help and smaller screens. Download completion unverified. | Opened an example, reran a row, opened plots and saved a copy. | Opened a sample, reran a row and inspected plots. |
| Claude Opus 5.5 via CLIProxy | Skipped the guide after step one. Tried independent selection, edit, Undo, Verify and the Project menu. Did not run or save. | Startup, tabs and menus only. The example submenu resisted automation. | Did not reach this app. |
| Gemini | Tried the guide, editing, Undo, command palette, all five workspaces, consecutive results and browser quick save with reload at 1536 × 960. | Opened and edited an example, undid the change and inspected comparison rows. | Opened an example and inspected nested editing, the simulation grid and plots. |

## Findings in priority order

### 1. Give the project one obvious Save action

All three reviewers encountered competing save destinations. Claude could see the options but had no obvious default. Gemini had to scroll the Project menu even at 960 px tall. GPT saved a named copy through the guide and then saw a separate quick-save status in the dashboard. The two completed save paths revealed different problems.

Gemini’s quick save restored the edited design after reload, but the run counter restarted at #1, the comparison disappeared and Undo was empty. That observation applies to quick save. It does not establish what every file or archive retains.

**Decision** — Put Save and its destination beside the project name. Support Ctrl+S. For browser sessions, propose a named library project on first Save, then update the known copy with conflict protection. Keep Download editable copy visible. Put archives and reports under Export and treat automatic recovery as a separate background function. When storage is blocked, lead with downloading a file. Explain which history survives reopening before a user relies on it.

### 2. Make the displayed result’s origin obvious

Claude valued the immediate deltas and saw Undo restore the current state. Gemini saw a live preview of 594 m alongside 547 m and a green “Valid run” after an edit. GPT’s guided example already had a current result before the run step. These observations can coexist. The [status bar](../../../src/console/shell/Shell.tsx) dims the previous result while continuing to show that run’s validity. The [preview](../../../src/console/stages/LivePreview.tsx) estimates values independently. Claude’s differing values across Design and Verify warrant source labels and a same-input retest. They do not establish a calculation defect.

**Decision** — After an edit, show “Design changed · Run #1 is out of date” beside Run simulation. Label previews right where values appear. Keep earlier validity inside the earlier run’s details. After a successful run, show the new result and consecutive comparison together. Keep save status independent. Avoid turning the whole drawing orange to communicate an ordinary edit.

### 3. Make the check total explainable by counting visible rows

All three flagged Verify. GPT and Claude saw two ruleset passes beside five overall passes. Gemini saw three ruleset passes, six overall passes and nine detail rows. Two reviewers saw different rounding for the same displayed limit. The [verdict logic](../../../src/application/verificationVerdict.ts) already combines overlapping measures using the stricter outcome. [Verify](../../../src/console/stages/Verify.tsx) presents the original lists separately, making the total hard to reconstruct.

**Decision** — Render one headline and one row per counted outcome. Expand a row to show each contributing rule, its exact limit, source and outcome. Keep explanations and links back to Design. Use consistent displayed precision for equivalent limits. Separate optional goals from checks and mark example goals explicitly.

### 4. Give the current task more room

GPT and Gemini both saw the tour cover controls or data. Gemini saw long names and table text clipped even on a large desktop. Claude found the independent selection path effective once the guide was gone. The header, parts list, inspector, bottom dock and status bar all compete for space. Removing the live editor would sacrifice a strength both independent reviewers identified.

**Decision** — Reserve a stable, collapsible instruction area and have the guide point to ordinary controls. Keep the drawing, parts and contextual inspector together in Design. Open lower tools on demand. In Results and Checks, collapse the tree to a selected-part link that restores the same editor. Keep a visible route back to the full tree.

## Proposed Essentials layout

| Always available | Design | Results | Checks |
| --- | --- | --- | --- |
| Project name, Save and destination, Undo/Redo, Run simulation with freshness, More | Drawing, parts, 2D/3D switch, selected editor and a compact live preview | Latest and previous run, changes and expandable explanations. Charts and saved comparisons one action away. | Overall outcome, items needing attention first, expandable sources and direct return to editing |

These three destinations are a prototype hypothesis. Keep Aero and Build reachable through More with their existing names and shortcuts. Offer reports from Checks and editable copies from the project menu. Preserve Engineering and Research layouts. Test whether students can still locate specialized work before changing the default permanently.

## Where the reviewers differed

- **Start screen.** Gemini liked the explicit chooser. Claude saw incomplete values behind it and preferred a practice banner. Keep the clear example, blank and import choices in the first prototype, with a calm background until the project is ready. Test a banner only if students still cannot tell what is open.
- **Where Save goes.** Gemini favored a portable file with local recovery. Claude favored saving to the active project. GPT favored continuity with the guide. Start with a named browser project because that path already supports reopening from the dashboard. Test whether students can also identify the portable copy without guidance.
- **What stays visible.** OpenRocket’s persistent schematic helped orientation in GPT and Gemini’s reviews. Gemini also found Astraea’s pinned tree wasted space outside Design. Preserve project and selection context in a compact link. Test a persistent drawing separately if users lose orientation.
- **What to defer.** Gemini suggested more comparison configurations and interactive plot controls. First establish understandable current and previous results and clear persistence. Added controls would otherwise compete with the task being tested.

## Competitor lessons

OpenRocket’s familiar file commands and side-by-side simulation rows are worth borrowing. Its startup prompts and modal editors interrupt work. RASAero II makes two analysis destinations prominent and pairs a chart with exact values, but its empty start, unlabeled icons and nested dialogs made discovery difficult. Keep Astraea’s example entry, docked editor, visible Undo, linked selections and integrated explanations. These judgments concern interface behavior only.

## Decision test

Use the [five-person study](../integrated-draft/beginner-study.md) unchanged for the first task, including its four-of-five unaided within five minutes target. Time a second task separately with the guide closed. Ask participants to make another change, compare results, save and reopen. Record first wrong turns, hints, lost edits and mistaken beliefs about storage. Track previous OpenRocket experience separately. A successful guided task alone cannot establish independent use.

## What the current implementation can support

- [Project controls](../../../src/console/shell/ProjectChrome.tsx) call separate actions for quick save, named library copies and files. The [guide](../../../src/console/shell/Onboarding.tsx) uses a named library copy when storage works. Use that same path for a first save in Essentials. Keep existing quick saves accessible for recovery.
- [Project I/O](../../../src/state/projectIo.ts) distinguishes a saved snapshot from newer edits, blocked storage and a conflicting name. A single Save button must preserve those distinctions. Show the destination and confirm replacement when a different copy has the same name. Never infer ownership from a matching project title.
- [Flight results](../../../src/console/stages/Flight.tsx) already support a previous run and changes. Reuse this comparison for consecutive runs. Keep named revisions separate so a student can tell whether a comparison will still be available after reopening.
