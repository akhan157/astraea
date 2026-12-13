# 1.5 web interaction audit

Reviewed the local production build of main at `4004e09` on December 13, 2026. The scope was web interaction and data handling. No release, live deployment or physical validation was performed.

## How the review differed

The exploratory pass started in a clean browser session with the goal of editing a smaller example, interrupting the edit, and returning to it. The old guided test moved focus to the tour button before undo. The dashboard test checked the project name after closing. Layout checks visited fixed window sizes. Each could succeed while someone lost their place or their draft.

The new [interrupted edit journey](../../../scripts/sizing-journey.mjs) keeps the selected part, focused control and unfinished text in view across actions. It runs in browser acceptance. After building, run `ASTRAEA_ONLY_JOURNEYS=sizing pnpm test:browser` with each of `ASTRAEA_BROWSER=chromium`, `firefox` and `webkit`.

## Reproduced defects and fixes

| Task | Before | Change and retest |
| --- | --- | --- |
| Adjust a slider with an arrow key, immediately undo and redo | Ctrl+Z did nothing until focus left the slider. The baseline browser regression retained 321 instead of 320. | Distinguish range controls from text editing. Undo and redo restore the values and retain slider focus. |
| Open Project dashboard while inspecting a part, then press Escape | The menu regained focus but the selected part and its inspector vanished. | Respect Escape already consumed by the dialog. Check focus, selection and value together. |
| Type a value in the compact inspector and widen the window before committing | The inspector remounted and silently reverted 75 to 72 in the smaller example. | Keep the field mounted. The browser test crosses 1440 → 1024 → 1440, checks focus and uncommitted text, cancels, then checks normal drawer collapse, reopening and focus return. |

The exploratory checks used the Estes example. Regression checks used the default project. All three browser engines passed the interrupted edit and four sizing cases locally on the patch. WebKit used a local dependency wrapper. These runs use browser automation and do not establish screen reader behavior.

## Coverage record

| Task | Observed on the merged baseline | Open coverage |
| --- | --- | --- |
| Start and return | Chromium guided example, save, reopen, reload, help, pin and cancel deletion | Independent first-time users, screen readers |
| Navigate and inspect | Five workspaces, keyboard shortcuts, theme, units, panels and dock reachability at desktop, laptop and phone sizes in Chromium | Touch input, high zoom, rotating a phone mid-edit |
| Preserve work | Browser library, rejected stale cross-tab save, malformed imports, checkpoint branching, archive recovery and timeline links | Abrupt process termination, exceptional storage pressure, long-lived legacy projects |
| Review and share | Comparison and team reports, ten export formats, share bundle bytes and private history exclusion on fixtures | Manual print review and arbitrary private project content |
| Interrupt a busy workspace | Cancellation, stale export refusal, graphics context loss and restore, repeated edits | Sustained use on physical low-power devices and real GPU drivers |

The broader pass used the existing Chromium acceptance suite. The new local Firefox and WebKit passes were scoped to sizing and interrupted edits. The reviewer who made the fixes also ran the checks. This was not an independent usability study.

## Responsiveness

**Open finding.** The mass panel and slider stayed present even when animation frames were far apart. Run `node scripts/perf/measure-sizing.mjs` after building. This is a diagnostic with no timing threshold in CI.

On an Intel Core i9-14900K, headless Chromium 156.0.8078.4 using SwiftShader at 1440 × 900, six alternating passes delivered 96 input events in each view.

| View | Sampled frame intervals | Median | 95th percentile | Intervals over 100 ms |
| --- | ---: | ---: | ---: | ---: |
| 3D | 127 | 101.6 ms | 315.9 ms | 64 |
| 2D | 185 | 17.2 ms | 33.8 ms | 0 |

These are gaps between animation callbacks during automated pointer moves. They include software rendering, scheduling and browser overhead. They cannot isolate the cause or measure input-to-display latency. A follow-up should repeat the task with hardware acceleration, capture rendering and main-thread traces, and compare the same project across views before choosing an optimization. Keep responsiveness open even when the panel continuity tests pass.
