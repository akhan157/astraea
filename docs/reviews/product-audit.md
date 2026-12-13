# Reviewing the product through user tasks

See the [1.5 product QA campaign](v1.5/product-qa-campaign.md) for the current coverage, findings and open checks.

Start with a goal a person cares about. A release audit should cover ordinary use of older features as well as the changes in this release. A passing PR check answers only the questions its assertions ask.

## Choose the work before reading the patch

1. List frequent tasks, tasks where a mistake is costly, recent user reports and journeys with the oldest or missing observations. Include at least one everyday task outside the changed area in each release review. Carry forward gaps from the previous review.
2. Give an exploratory reviewer a built app, a goal and representative synthetic data. Let them choose the route before seeing the implementation, expected clicks or other reviewers' findings. Record hesitation, confusing wording, unexpected movement and workarounds, even when the task succeeds.
3. Give another pass a different job. Interrupt work, repeat actions quickly, change the order and try to recover. Then inspect the code and tests to explain the observations and check invariants such as privacy, persistence and result freshness. Record which passes actually ran. Multiple readers of the same code share gaps.

## Observe the whole task

- Start from both a clean visit and a returning session where relevant. Include realistic saved data and a larger or older project. Record browser, build, viewport, input method and fixture.
- Watch the whole workspace while acting. Track focus, scrolling, neighboring panels, selection, status text and whether the interface keeps up. Hold, reverse and release a gesture. Try keyboard operation and a narrow window. Check assistive technology directly when claiming accessibility.
- Interrupt a pending action with undo, navigation, a second edit or opening another document. Try slow responses and failure. Check what the user can still do, what is identified as stale and where focus lands.
- Verify the result independently. Reopen the saved copy, inspect the exported contents or compare against the intended change. Repeat after a longer session when resource use is a risk.
- Separate visual continuity from responsiveness. Sample throughout a gesture to catch blank content. Inspect a recording or use the app to judge visible motion. Measure input delay and frame times on named hardware before claiming a speed improvement.

## Keep a coverage record

For each release, keep a table in its review notes. Give each task a last observed build, environment, evidence, result and remaining gaps. Mark unobserved paths explicitly. Choose the next review from these gaps, prioritizing user impact and time since observation. Start with these examples from the [1.5 follow-up](v1.5/baseline-audit.md).

| User goal | Evidence in this follow-up | What remains open |
| --- | --- | --- |
| Resize parts while reading both panels | Local production build, default project, pointer, 1536 × 960. Four drags each in Chromium, Firefox and WebKit kept both panels mounted and changed final values. | Input delay on slower devices, compact layouts and long sessions with large imports |
| Switch projects or recover from a failed calculation | Component tests exercise replacement and failure during recalculation. | Real browser interruption during a drag and keyboard focus after recovery |
| Continue editing after save, undo and reopen | Unobserved in this follow-up | Repeat the edit on a reopened older project and check persistence and focus |
| Share one item from a populated project | Unobserved in this follow-up | Inspect the downloaded file for unrelated private data |

When a bug escapes, record the assumption that hid it, find other surfaces with the same behavior, and add a regression that fails on the old behavior. Update the task inventory even if the fix is small. State the merge decision separately from the user outcomes observed. Never turn an untested path into a pass by counting tests or reviewers.
