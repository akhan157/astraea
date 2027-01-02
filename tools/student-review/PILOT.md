# First review queue (historical v2.3.0 baseline)

> **Historical baseline (`v2.3.0`, 20 December 2026):** These simulated observations were collected against `v2.3.0` (bundle `app-B0r9g6Xa.js`, Classic frontend) and have **not** been re-run by a blinded observer on `v2.5.0`. Before acting on these items, re-verify them against the current build (`v2.5.0+`), which added plain-language apogee interval wording, optional/customizable apogee tolerance %, inline pre-export warning details on Build, and the Flightline frontend (`?ui=flightline`).

No students participated. Use these as questions for the next team session. Keep this file hidden from first-pass observers. No defects in the physics have been established.

| Priority | Task and evidence (v2.3.0 baseline) | Follow-up for a real student |
| --- | --- | --- |
| 1 | A, prediction vs target. Flight showed a 547 m prediction, a 550 m target and a 479–643 m interval. The point meets the ±5% target while the interval extends outside it. The existing sidebar provides useful context. | Ask what can go on a slide about meeting the goal. If students treat agreement as measured accuracy, place a range note beside the target. |
| 2 | D, what the review package includes. Verify showed five passes and one caution. On the same Build screen the trace retained that count while the package showed “Ruleset only” with two passes and one caution. These are different scopes. No export contents were checked in this review. | Ask which checks go in the report. Inspect the actual report before changing the UI. If students cannot tell, list the included checks by the package. |
| 3 | B, saved vs edited conditions. A separate observer reopened an Estes Alpha III practice copy. Changing the surface wind from 3 to 6 m/s kept the earlier 305 m result visible and marked it stale. Undo restored the original conditions and current status. Preserve these warnings. | Ask which wind produced the visible result before Undo. Only if attribution fails, try displaying both saved and edited values next to the result. |

## Coverage and limits

- A and D used the same isolated Chromium 1366 × 850 capture of the public practice project from `app-B0r9g6Xa.js` (`v2.3.0`, Classic frontend). A separate agent reviewed the text. A supported the handoff. D was partial because the exact exported rows were unknown. The fixed route cannot assess discovery.
- B used live exploration and a subsequent text replay on `v2.3.0`. Its status transitions were observed. Usability for actual students remains unknown.
- All three reports passed the local quote and field checks. Only one model family participated. The environment required an isolated test browser certificate exception for the public example. The committed collector retains normal TLS verification.
- C, E and F remain untested, and the Flightline frontend (`?ui=flightline`) has not been audited here. Next collect a fresh `v2.5.0+` blinded pass plus a disposable assembly revision, an authorized matched flight record and a delayed return visit. Do not generalize three tasks into a product-wide score.
- Reproduce A and D using the README commands and B with a clean browser profile. Raw captures are kept outside source control. A fresh capture has a different ID when timestamps change.
