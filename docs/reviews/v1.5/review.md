# Workstation maturity review

This review covers the combined 1.5 changes. It makes no new claim about model accuracy, accessibility compliance or desktop publisher trust.

## Automated coverage

- The combined preview passed 2,756 Vitest tests. After review, the recovery, onboarding and preserved-session suites passed 26 tests including a new repeated-failure regression. TypeScript, the production build and both JavaScript size checks passed.
- Chromium, Firefox and WebKit exercised first use, saving, reopening, Help search, focus return, keyboard navigation and responsive layouts. The local WebKit run used a library-path wrapper. The journeys include checks that Help retains focus when the palette shortcut is pressed.
- Offline release checks cover a public Tauri test vector, generated signatures, invalid installer bytes, version policy, key material and all eleven updater routes. An independent review verified all seven published v1.0.0 updater files against their signatures and compared older manifests to the route map back to v0.11.0.

## Review decisions

The update and preserved-session controls stay available when the workstation fails to render. Development builds retain React's normal error reporting. Production logs a generic message for caught errors. Diagnostics are a separate, user-initiated download. The release verifier pins the complete public key packet in addition to its ID. The [desktop checklist](../../desktop-release-checks.md) explains stable feed tags and rollback constraints.

## Remaining manual work

Run the [first-session study](../integrated-draft/beginner-study.md) with new users. Check screen reader announcements, both themes with OS contrast and motion preferences, native save dialogs, signed installation, update and rollback on each supported OS. These checks require people or packaged builds. A render boundary cannot recover a terminated process or guarantee preservation of text still being typed.
