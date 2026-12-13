## Problem and change

What user-visible problem does this solve? Link the issue if there is one.

## Evidence

List commands and actual outcomes. For behavior changes, use the [product audit guide](https://github.com/akhan157/astraea/blob/main/docs/reviews/product-audit.md).

- What task did you try, on which build, with what data and input method?
- What did you observe before, during and after the action, including nearby controls?
- Which interruption, failure or recovery path did you try? What similar paths might be affected?
- What remains unobserved? Distinguish code review, automated checks and direct use.

For physics changes, cite the method/data, describe prediction changes, and preserve holdout blindness. For project-format changes, describe migration and round-trip behavior.

## Checks

- [ ] Tests cover meaningful behavior or invariants, not implementation wording.
- [ ] User-facing docs/changelog updated where applicable; accuracy claims match evidence.
- [ ] No secrets, private coordinates, or unlicensed third-party flight files included.
