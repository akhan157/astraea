# Security policy

## Reporting a vulnerability

Use this repository's [private vulnerability reporting form](https://github.com/akhan157/astraea/security/advisories/new)
**if it is available to you**. Do not post a vulnerability or exploit in a
public issue or pull request.

If GitHub does not offer the form for this repository, ask a maintainer to
arrange a private reporting channel **without including vulnerability details**.
No separate security email address is currently documented.

Once a private channel is agreed, include reproduction steps, affected
version/commit and impact. Please allow time to investigate before disclosure;
no response-time guarantee is offered.

## Scope

Examples of what we want to hear about:

- anything that lets a crafted project, motor or flight-log file run code or
  read files it should not;
- weaknesses in the desktop app's update signing or download handling;
- gaps in the website's or desktop app's content security policy.

Astraea is not certified flight-readiness software. Disagreement between a
simulation and a real flight is a modeling issue, not a security vulnerability;
please open a normal issue for those.

## Supported versions

Security fixes land on `main` and are delivered through the latest published
release (`v2.4.x`) on [GitHub Releases](https://github.com/akhan157/astraea/releases)
and the deployed website. Older release tags do not receive backported security
patches.

Published desktop installers verify in-app updates cryptographically against the
pinned Ed25519 minisign public key (`D20343727B047CFA`, with signed-version
enforcement enabled) via the `update-feed` release. Native OS publisher signing
(macOS Developer ID notarization and Windows Authenticode) depends on the
`release` environment secrets documented in
[docs/RELEASING.md](docs/RELEASING.md); builds produced without those secrets
ship ad-hoc signed (macOS) or unsigned (Windows).
