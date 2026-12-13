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
