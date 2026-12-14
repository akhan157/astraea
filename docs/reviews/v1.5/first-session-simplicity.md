# First-session simplicity review

The [1.1 review](../v1.1/review.md) and [1.5 interaction audit](web-interaction-audit.md) established that the main tasks work across browsers and interrupted edits survive. This pass follows the [beginner study](../integrated-draft/beginner-study.md) prompt and asks where a new user has to decide what to do next.

| Task | Friction observed in the interface | Change and tradeoff |
| --- | --- | --- |
| Begin a practice project | A first visit offered 11 actions alongside Close, including three individual templates and three workspace modes. | Seven actions remain alongside Close. Starting the guide, importing and starting blank still take one action. Choosing a specific template or mode takes one extra action. |
| Find an existing project | The complete library, filters and delete controls appeared above the blank and import options. Its height grew with every save. | Show the three most recent saves below the start options. Search, pins, filters and deletion stay in Project dashboard. |
| Follow the guide | Next competed with the task itself. Two controls paused the guide. Definitions appeared on every step. | Highlight the task first, then Next. Keep skipping available. Use one Pause control and expand definitions on demand. |
| Undo a practice edit | Try Undo was enabled by any existing undo history. | Enable it only while the practice edit is the latest entry. The regular Undo command remains independent. |
| Keep a copy | Temporary sessions offered a name field that the download action ignored. | Show the download action and instructions for opening the file again. |
| Return to the simpler view | Clicking Essentials switched to Engineering and removed the control. | Keep the current mode in the desktop status bar and let the user choose a mode in either direction. |
| Review a current result | Flight pointed to Verify, which immediately pointed back to Flight. | Keep the review tip in Verify. Offer navigation back when a run actually needs attention. |

## Evidence and limits

The action count is a source inspection of a fresh profile with no saved work. It counts the file picker once and excludes Close. It measures visible choices, not completion time. The [Chromium journey](../../../scripts/first-visit-journey.mjs) checks the welcome screen at 800 × 600, expands examples, then follows the guide through saving and reopening at 1280 × 800.

The largest remaining uncertainty is whether people can repeat the task after the guide closes. In the planned study, record whether participants find their copy again without a hint and whether they distinguish a current calculation from a saved project. The existing target is four of five finishing unaided within five minutes. That outcome has not been measured.
