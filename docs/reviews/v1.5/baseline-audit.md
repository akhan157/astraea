# 1.5 baseline audit

The baseline is [785cacf](https://github.com/akhan157/astraea/commit/785cacfc222b901317f3a0edb246debd0b26f0c4), the merge of [#81](https://github.com/akhan157/astraea/pull/81). Its tree matches the reviewed integration commit b7fa6a1. Both [required checks](https://github.com/akhan157/astraea/actions/runs/49039137387) passed. The package version remains 1.0.0. Record the commit as well as the version when reproducing a finding.

## Scope and evidence

| Area | Evidence | Limits |
| --- | --- | --- |
| Navigation and recovery | [Integration review](review.md) and keyboard journeys across three browser engines | Screen reader behavior and novice comprehension require separate sessions. |
| Revisions, notes and team handoff | The iteration journey branches a checkpoint, checks export privacy, records a review, rejects a damaged archive and imports a valid copy in a clean profile. The audit adds a page reload between saving to the library and reopening. Chromium, Firefox and WebKit retained the note reference, approval and comparison history. | This covers a new library name with storage available. A page reload cannot reproduce a device failure. |
| Roadmap accuracy | Four merged items were still marked Next on the website and README graphic. The audit updates both and compares every priority to the Markdown roadmap in Vitest. | A merge describes source availability. A published installer can be older. |
| Performance | Both startup size checks passed on the production build. | Asset size cannot establish frame timing or interaction latency. |
| Release integrity | See [desktop checks](../../desktop-release-checks.md) and the [integration review](review.md). | Installer signatures alone cannot establish OS trust, successful installation or rollback. |
| Scientific evidence | [Published claims](../../accuracy.md), [audit replay](../../validation-audit.md) and [custody checks](../../validation-custody.md) have separate evidence requirements. | Replaying existing scores cannot validate predictions on new vehicles. Experimental results stay separate from this baseline. |

## Acceptance still requiring separate evidence

- Run the [first-session study](../integrated-draft/beginner-study.md) with five new participants and record assistance and completion outcomes.
- Check assistive technology, contrast, motion preferences and keyboard use with supported desktop environments.
- Exercise native dialogs, installation, update and rollback on signed packages for each target OS before making release claims.
- For prospective accuracy claims, retain independently held records, eligibility decisions and frozen predictions before disclosure.

## Independent review and follow-up

Opus 5.5 reviewed the user workflows, desktop shell and release process by reading the source. Codex independently reviewed persistence, reports, evidence and collaboration using synthetic reproductions and fake IndexedDB. Both flagged unrelated private content in a single-flight ZIP. The two reviews identified six high-severity data and evidence problems plus the guided-tour shortcut regression. Treat these as release blockers until the integrated fixes pass.

- **Sharing and saves.** Inspect ZIP contents for unrelated evidence, linked flights and notes. Reopen a project containing evidence, append another entry and verify a second save. Keep decoded text distinct from original-byte hashes. Verify native save paths against the dialog choice.
- **History and approval.** Exercise conflicting tabs, oversized imports, erasure of recovery copies, staged edits at restore, and fallback storage becoming available again. Verify changed checkpoint content cannot inherit an approval and stale results cannot produce deltas. A content hash detects inconsistent data and cannot authenticate a reviewer.
- **Navigation.** Guided Undo must work while the nonmodal coach is open. The Help dialog must still block shortcuts to the underlying workspace. The updated first-visit journey passed in Chromium, Firefox and WebKit.
- **Report reproducibility.** Use the recorded ensemble inputs for seed, sampler and active settings. Show the complete recorded engine digest and identify unavailable metadata. The [audited flight table](../../accuracy.md#audited-flight-record-b15b27) explains the rounding convention for the published mean.
- **Desktop updates.** Check older automatic publications separately from intentional rollback, signed versions, failures and unsaved work at restart.

### Autosave cost

In a local Node 22 / jsdom experiment, saving the synthetic four-case large project to an in-memory working-session slot took 173–272 ms across five warm samples. Adding a 2 MB synthetic byte array and corresponding text yielded 222–242 ms. These measurements include capture, validation and JSON encoding. They exclude IndexedDB and do not establish browser frame timings. File-status changes and staged drafts now leave the debounce timer alone. A committed change still requires full serialization.

## Follow-up on sizing flicker

During continuous root-chord edits, the Mass budget and Stability at liftoff views returned empty content between the input change and the matching worker response. The viewport already retained its solved layout. On the merged baseline both readouts were absent in 16 of 16 sampled frames during a local range-input reproduction.

The original audit checked request coalescing, input values, the solved viewport and the final readouts. The screenshot script sampled the slider and viewport at one instant. None of those checks established continuity of both panels throughout a gesture.

The [sizing journey](../../../scripts/sizing-journey.mjs) now runs as part of browser acceptance. It drags root chord, tip chord, nose length and body-tube length with the pointer. It checks the original panels on each sampled animation frame and requires updated mass and stability data after release. Run it separately with `ASTRAEA_ONLY_JOURNEYS=sizing pnpm test:browser` after building. Tests also cover replacement projects and calculation failures. These checks establish continuity on the test fixtures. They do not guarantee a frame rate on a particular device.

For future reviews of live editors, test the pending state, repeated input, final result, failure and document replacement. Record which adjacent panels were observed throughout the interaction.

The [web interaction follow-up](web-interaction-audit.md) records interrupted edits, broader browser coverage and an open rendering performance finding.
