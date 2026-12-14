# Astraea 1.5 product QA campaign

**Status — open.** The starting point was [dae7a63](https://github.com/akhan157/astraea/commit/dae7a63). This record covers that baseline and the changes in this branch. 1.5 is a development milestone. The package still identifies itself as 1.0.0. The 2.0 research prototype was excluded. No release, publication, field validation or change to the calculation models was part of this work.

## What the earlier review missed

We treated passing checks on changed code and correct end states as evidence about the whole experience. A panel can vanish between a pointer press and release and still show the right result when a test takes its final measurement. A save test can pass when storage is empty and fail after ordinary practice runs. Multiple reviewers following the same script can share both blind spots.

For this pass, independent reviewers started from user goals, including a first visit, keyboard navigation and recovering a project under interruption. Other passes examined the implementation and constructed synthetic failures. The first integrity review ran 207 existing tests successfully and still reproduced seven problems. A separate review of the repairs ran 142 tests successfully and exposed three more cases. Those overlapping counts are evidence of the gap and should never be added together as a suite total.

## Coverage and limits

The browser journeys used local production builds and fresh profiles on Linux. The acceptance harness applies the production content security policy. Exploratory checks used local builds, synthetic data and isolated browser storage. Some exploratory observations predate the fixes.

| Discipline | What was exercised | Evidence and remaining limits |
| --- | --- | --- |
| First-time and returning use | Landing, guided tasks, wrong answers, all three lessons, resume, reload, browser copies and downloaded projects | Independent Chromium and Firefox exploration. Automated first visit now includes an extra run, reload and blank name. A human usability study remains open. |
| Continuous interaction | Four pointer drags with both dependent cards observed throughout. Step and undo each of 26 enabled sliders on seven default parts in each of three workspace modes | Browser sizing journey and product QA runner. DOM continuity alone cannot establish smooth perception. No claim about every imported component. |
| Workflows across features | Five workspaces, dock tabs in both directions, project iteration, reports, timeline and archive recovery | Repeated navigation and existing browser acceptance. New fixtures should vary document age and accumulated history. |
| Layout and visual access | Six viewport sizes from 320×568 to 1440×900, short-window resizing, scrolling, header hit tests and intermediate widths | A dock could fall below the viewport after resizing. Fixes also cover clipped actions, counts and horizontal tables. Narrow override still needs scrolling. Physical touch and OS scaling remain open. |
| Accessibility | Keyboard focus return, headings, landmarks, field and dialog names, reduced motion, both themes | Automated axe scans of five stages and selected overlays at 1440, 720 and 390 pixels, plus nested panels in Chromium. No screen-reader speech verification. |
| Persistence and compatibility | Browser library, explicit files, legacy entries, history, branching, promotion, Undo and Redo | Captured records now travel with the snapshot. Tests cover localStorage, IndexedDB and memory. Older native client interoperation needs a separate matrix. |
| Interruption and concurrency | Failed writes, controller stop, edits before and during restore, stale tabs and reused IDs | Synthetic quota failures plus two tabs with a frozen clock in Chromium, Firefox and WebKit. A controller stop approximates interruption. Physical disk exhaustion and process termination remain open. |
| Privacy and data boundaries | Log replacement, identical reimport, project replacement, ZIP member collisions and consent | Tests inspect the output or assert no write. Inputs are synthetic. Case-insensitive extraction was modeled through name checks. |
| Error handling | Malformed imports, unreadable file, paste during read, unit changes, rejected saves, invalid names | Errors retain the prior valid state where tested. An empty import now leaves the chooser open. A subsequent valid import succeeded on all three engines. |
| Performance and scale | Hardware and software rendering, 15.6 MB synthetic file with 20,000 samples, repeated edits, save and reload | See timing notes below. Large telemetry autosaves now encode in a worker when available. Low-power hardware remains open. |
| Endurance and resource use | 36 rounds across modes, 180 stage visits plus returns to Design, heap and node samples. WebKit context loss and restore after 60 switches | One replacement context after restore. The two-hour run found stale automatic recovery at five reloads. See below. Short runs cannot establish leak freedom. |
| Platform and release checks | Chromium, Firefox, WebKit, Linux desktop worker smoke in an isolated profile, Rust and Node checks | Baseline Rust tests passed in core (337), engine (183) and shell (12). 35 offline release and validation checks and four startup checks passed. WebKit on Linux does not establish Safari or macOS behavior. Windows and macOS installers, real updates and native dialogs remain open. |

## How findings changed the work

- The recovery test became an interruption test at each write. The selected copy stays available until the new working session commits. Check for pre-existing drafts as well as edits during a write. Failed cleanup can retain a second copy.
- The stale overwrite test expanded to deletion, a recreated ID with the same timestamp and a prompt open during list refresh. Each save now has a revision token. Existing records acquire one on the next write. A token cannot give localStorage atomic transactions across processes.
- A consent leak led to identical-file reimport, changed project, slow read, unreadable file and unit-change cases. A newly imported log needs fresh consent and contact details.
- A clean guided visit hid a size failure. An extra run and reload produced an 18.3 MiB project for a 16 MiB library slot. Recovery and library copies now omit indentation and retain the data. External files retain their formatting. Large copies can still exceed the actual storage limit.
- The original phone fix caused a header overflow at laptop widths. Check intermediate breakpoints after each compact layout change. Test both reachability and overlap.
- A report of twelve unnamed evidence links did not reproduce after opening their parent and cohort sections. The landing test now checks each accessible name with its section expanded. It does not fetch the external targets.
- Replacement is still destructive when explicitly confirmed. The prompts now distinguish session-only Undo from library replacement without Undo. A restored working session keeps its replacement warning even after the recovery banner is dismissed.

## Repeating the campaign

Build with the repository's normal engine and application build steps. Run the Vitest suite and the browser acceptance command with ASTRAEA_BROWSER set to chromium, firefox and webkit in turn. Then use these focused probes from the project root.

```sh
node scripts/product-qa.mjs
QA_ROUNDS=12 QA_LARGE=1 ASTRAEA_HARDWARE=1 node scripts/product-qa.mjs
ASTRAEA_HARDWARE=1 node scripts/perf/measure-sizing.mjs
ASTRAEA_BROWSER=webkit node scripts/viewport-context-lifecycle.mjs
```

The workflow includes the short product QA pass and large-session recovery. The longer pass reports JavaScript heap use after forced collection and long tasks during the large edit. Timing is diagnostic. Confirm the actual renderer with the sizing probe. Three local Chromium 156 runs on an AMD Radeon RX 6600 XT recorded 96 input events per view each, zero missing samples and zero gaps above 100 ms. The 95th percentile frame gaps ranged from 39.0 to 40.3 ms in 3D and 35.2 to 36.0 ms in 2D. These measurements describe frame gaps. Input latency needs separate measurement. Large-session tests observed 181–211 ms main-thread tasks after compact serialization.

### Autosave follow-up

With 20,000 retained samples, the debounce timer moved the pause until after editing. Validation and nested JSON generation still ran on the UI thread. Debounced saves now use a dedicated worker starting at 4,000 retained telemetry rows. This threshold is a heuristic. The same encoder, byte cap and atomic comparison against the last observed storage contents apply. Explicit flushes, small sessions and fallback after worker failure still use the main thread. Capturing and transferring the snapshot also takes UI thread time.

Three subsequent hardware Chromium runs with the 15,561,369-byte fixture reported zero tasks of 50 ms or longer in the edit and autosave window. All recovered the edited control value after reload. Two suppressed the page-exit save to rule out that fallback. The CI probe additionally matches the worker response to a committed IndexedDB transaction before reloading. Tests cover blocked startup, timeout, rejection and another tab committing during encoding. These results do not establish a universal latency bound or cover large imported logs without telemetry.

### Endurance and immediate reload

An isolated Chromium session ran for 2 h 00 min 07 s on the in-progress campaign build. All 41 edit, Undo and navigation cycles passed. The five explicit browser copies reopened with the right name. All five immediate reloads initially displayed older work. The test reported success because it asserted only explicit reopen. No crashes or console errors occurred. Comparable post-collection samples showed no accumulating heap or listener growth across reloads. Each reload restarted the document, and heap use grew within each interval.

On the following autosave branch, suppressing the page-exit write reproduced the wrong name at the first reload. The explicit save completed before the separate recovery timer fired. Both the single browser slot and library now wait for the recovery write before confirming. If recovery fails, the explicit copy remains saved and the confirmation describes how to reopen it. A newer edit during the wait remains unsaved.

The shorter retest checked the name at first Design readiness and after explicit reopen, three single-slot saves and two library saves per engine. All 15 immediate reloads passed across Chromium, Firefox and WebKit with the page-exit save disabled. Chromium runs this sequence in CI. These checks cover the reported field and timing, not whole-document equivalence. The two-hour run predates the fix. A post-fix endurance repeat and fresh exploratory passes remain open.

### Continuing after automatic recovery

The explicit reopen in the first regression restored the browser slot revision as a side effect. Skipping that step exposed a false stale-write error on the next save in a single tab. The working session now records the last accepted browser revision separately from any revision in an imported project. Replacing the document drops the association. A missing revision in an older session still requires an explicit open or a separate named copy. The storage transaction continues to reject a newer revision.

A second route saved a document under a library name different from its vehicle name. Saving another document with that vehicle name via the command palette silently replaced the first copy. The palette now refuses a duplicate. The Project menu asks before replacing an existing name and checks the displayed revision at commit. The confirmation can be cancelled.

The revised five-reload sequence passed in Chromium, Firefox and WebKit. It now performs the next two single-slot saves directly from recovery. The same engines exercised the palette collision, cancellation and the actual Replace button after another tab recreated a slot at the same timestamp. The repeat on 092a45b ended with exit code 143 after about 49 minutes. All 17 completed cycles and both reloads and reopens passed. The sender of the termination signal is unknown. A fresh two-hour run started from zero on 958bcb3 using the same WebAssembly binary as the interrupted run. Its isolated build excludes subsequent menu changes. Count only an uninterrupted run with the final completion record.

### Interrupted confirmations and storage failures

At 844 × 390, opening a library copy over an edit put the confirmation 482 pixels above the viewport. Escape dismissed the menu but reopening it restored the old prompt and focused Replace. A same-name save could show two prompts, and cancelling left focus on the page body. The menu now brings the keep action into view, clears old prompts and returns keyboard focus after cancellation. The regression exercises these actions after the save and reload sequence.

Chromium, Firefox and WebKit passed the short-window keyboard route. In separate profiles, injecting a quota exception into the recovery write left the explicit copy readable. Failing the next explicit write left the latest name in the editor. Reopening the prior copy restored its saved name on all three engines. The injected failure exercises IndexedDB error handling without exhausting physical storage.

### Switching between destructive actions

On 958bcb3, start deleting a named copy and then save under the same name. Both Confirm delete and Replace remain available. The previous test counted alert dialogs. The delete confirmation is a labelled group, so the count could pass with two destructive choices on screen. The menu now keeps one pending decision across deletion, opening, overwriting and archive review. The regression checks the actual controls in both directions, including focus on Cancel and return to the delete button. This finding resets the exploratory clean-pass count.

On the patched build, Chromium, Firefox and WebKit each passed five immediate reloads, cross-tab stale delete and overwrite checks, and switching from a same-name save to archive review to deletion. Cancelling left the editor name and library row intact. The archive test used the download fallback. The native file picker was outside this check. The full Chromium acceptance suite, TypeScript and 2,868 tests in 260 files passed.

## Combined retests

The local full suite passed 2,856 tests across 259 files before the last chooser change. The chooser and project I/O suites then passed 72 focused tests including the new retry case. TypeScript, the production build and the landing asset budget passed. Browser acceptance passed on Chromium, Firefox and WebKit during integration. A subsequent check on each engine combined an invalid import, successful retry, library save, pending deletion from another tab, deletion and recreation in the original tab, and stale delete and overwrite attempts. A fresh reader still saw the saved entry. The Linux desktop smoke pass on the rebuilt app reported no page errors.

The archive journey now handles either side of a reload race. If a previous edited snapshot is restored before a more recent save reaches recovery storage, the test verifies the replacement warning and explicitly confirms it. It still requires the saved archive, discussion, decision and timeline to reopen. A separate regression covers a confirmed save followed by no further edits. The recovery warning must clear after that save propagates.

## Exit decision

Keep the campaign open while high-impact defects, unexplained failures or material coverage gaps remain. For each new finding record a minimal reproduction, check neighboring states, add a regression where practical, repair it and repeat the affected journey on the combined build. Reset the clean-pass count when a new defect appears. Require two fresh exploratory passes with different routes and no new material findings, plus a completed endurance review and explicit disposition of the remaining platform gaps. Repeating a fixed suite alone cannot establish that outcome.
