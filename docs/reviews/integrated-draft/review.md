# Integrated draft review

[Welcome in Essentials mode](welcome-final.png) · [Updated guide](coach-final.png) · [Original guide](astraea-coach.png)

## First visit

At 1280 × 800 the primary action is visible without scrolling. Essentials replaces the dense Design summary with a selection hint and puts comparison and view controls behind More tools. Advanced remains available. The guide now sits on the left side of the canvas and can be minimized without losing the current step. It can still cover part of the drawing.

In an isolated Chromium profile I selected Essentials, started the guide, minimized it, expanded and collapsed the extra tools, restored the guide and completed all six steps, including a numeric edit, Undo, a run, checking freshness and inspecting an unresolved check. I saved and reopened a named library copy, saved a checkpoint, verified its label inside the downloaded JSON and reloaded. The welcome stayed dismissed. Responsive checks passed at 1440 × 900, 1280 × 800, 390 × 844 and 844 × 390.

## History and recovery

Opened library copies use their own slot identities, even when their vehicles share an ID. Saving a copy leaves the original history with the current document. To carry that history across, download it from Revisions and import it into the opened copy. Each whole-project file import starts a new history, including repeat imports of the same file. Reopen a library copy to continue its history. Geometry-only imports remain edits to the current project.

Large histories use compression. Earlier plain JSON remains readable. Storage can still fill up. When local storage fills, the app attempts an IndexedDB recovery copy. If both stores fail, download a backup before closing. Two isolated Chromium pages confirmed recovery after a simulated quota error. Reset asks for confirmation and refuses to erase data that changed since the warning appeared.

## Browser and desktop checks

Two Chromium tabs concurrently created and updated the same library name. The first test exposed two successful writes in the fallback path. After guarding writes with Web Locks, one save succeeded and one was refused in both IndexedDB and localStorage tests. Browsers without Web Locks still lack cross-tab serialization for localStorage.

I rebuilt the Linux x86-64 Debian package, extracted its contents into a temporary directory, ran its self-check and used the native Save dialog to write a project. The saved JSON parsed with the expected name and schema. The smoke run logged an accessibility bus warning and returned success. The separate picker run used a private accessibility bus. No system installation or removal was performed.

## Remaining release checks

- Run the [beginner study](beginner-study.md) with actual participants. Browser automation cannot measure unaided comprehension.
- Run the updated Windows and macOS packages on their respective hosts. No linked machines were available for those platforms.
