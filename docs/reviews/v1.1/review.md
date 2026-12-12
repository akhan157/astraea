# Astraea 1.1 combined usability review

The integration at `147105a` contains the Learning Center, workflow guidance, progressive controls and project dashboard from PRs #59–62. This review covers those features together and the follow-up fixes on the foundation branch.

[Desktop landing page](landing.png) · [Phone landing page](phone.png) · [Welcome](welcome.png)

## Findings and changes

- New users with blocked storage now start in Essentials. Returning users with the legacy welcome key keep Engineering. Tests cover malformed preferences and a saved Research selection.
- The landing page describes how the drag model was calibrated and makes the flight approval limitation prominent. The Aero tip describes hover behavior. Research mode describes the model and engine details it displays.
- The independent Opus 5.5 code review identified unnecessary readiness calculations during hover and timeline updates. The guidance strip now caches the result until its inputs change. Only the result label is a live status in Essentials. The performance effect and actual screen reader announcements remain unmeasured.
- Saved project actions are disabled during a library open. Delete errors are separate from library read errors. Invalid dates are omitted. Cancellation returns focus to the original delete button.
- The combined browser test reproduced lost focus after leaving the dashboard through Continue editing. After the fix, the Project menu trigger regained focus in all three browsers.

## Verification

The full frontend suite passed 2,689 tests across 247 files before the final independent review fixes. After those changes, TypeScript, the production build and 148 tests across 16 affected files passed.

Chromium, Firefox and WebKit exercised the landing page at five widths and the workstation at four sizes. The final first-visit journey ran in all three browsers with a fresh profile. It covered guided editing and undo, saving and reopening a copy, checkpoint download, reload, four Essentials toggles, mode changes, a lesson, dashboard search, keyboard cancellation, pinning and focus return. WebKit used the local compatibility launcher.

## Remaining evidence

These are automated workflow and code checks. The [beginner study](../integrated-draft/beginner-study.md), manual assistive technology testing and native Windows and macOS acceptance remain open. No simulation accuracy claims changed.
