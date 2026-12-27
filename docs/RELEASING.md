# Releasing Astraea

Follow the [desktop release checks](desktop-release-checks.md) for signature verification, platform coverage and rollback.

All work happens in this repository, `akhan157/astraea`: branches, pull
requests, tags, releases, the update feed and the website deploy. (Until
2026-11-18 development ran in a private `astraea-dev` repository and was exported
here; that repository is archived.)

## 1. Prepare the version

```sh
node scripts/bump-version.mjs 2.4.1            # package.json, Cargo.toml, Cargo.lock, README links, CHANGELOG heading
$EDITOR CHANGELOG.md                            # replace the placeholder with the user-facing changes
node scripts/third-party-notices.mjs --check    # regenerate if production dependencies changed
node scripts/check-docs-links.mjs
node scripts/release-preflight.mjs --tag v2.4.1
```

Open a PR, merge it, and wait for **CI** and the **Website** run on `main`
(build, browser acceptance, deploy) to pass.

The CHANGELOG section becomes the GitHub release notes word for word. Put
anything users must do before updating at the top of it.

## 2. Tag

Tag the merged commit on `main`:

```sh
git fetch https://github.com/akhan157/astraea.git main
# The tag object is public: tag with the no-reply identity, never a personal email.
GIT_COMMITTER_NAME='Adnan Khan' GIT_COMMITTER_EMAIL='72093369+akhan157@users.noreply.github.com' \
  git tag -a v2.4.1 -m "Astraea v2.4.1" FETCH_HEAD
git push https://github.com/akhan157/astraea.git v2.4.1
```

The tag starts **Release**: `preflight` (versions agree, notes from the
CHANGELOG) → `ci` (the full suite at the tag) → bundles for Linux, Windows and
macOS (arm64 and x64) on a **draft** release (marked pre-release only for `0.x`
tags). Either check failing builds nothing. The tag also runs the Windows and
macOS packaged smoke tests.

## 3. Check the draft, then publish

- The release body: the CHANGELOG section, with anything users must do first at the top.
- 17 assets, the same set as the previous release.
- `latest.json`: `version` is the new version, every URL is under the new tag,
  every signature's key id is the app's updater key.

Publish the draft right after checking it: README download links already point at the new tag and 404 until it is published (`gh release edit v2.4.1 -R akhan157/astraea --draft=false`).
**Update feed** skips backports and duplicates. For a newer version it copies its `latest.json` to the `update-feed` release that
installed apps poll, and installed apps offer the update on their next launch. Check that
`https://github.com/akhan157/astraea/releases/download/update-feed/latest.json` now names the new version.

## 4. Prove the update path

```sh
gh workflow run updater-e2e.yml -R akhan157/astraea -f from=2.4.0 -f to=2.4.1
```

On Linux, Windows and macOS this installs the previous published release,
takes the live offer, presses **Later**, then **Install and restart**, and
checks from outside the app that the new version is installed.

## Pulling a bad update

Check queued publications, then manually dispatch the last good published tag with versioned signatures.
This changes the fixed feed for future offers. Check the GitHub latest stable fallback separately.
Apps that already updated stay on that version until a higher release arrives.

```sh
gh workflow run update-feed.yml -R akhan157/astraea -f tag=v2.4.0
```

Then ship the fix as a new patch version. The updater never offers a downgrade.

## OS Code Signing (`release` GitHub environment secrets)

`.github/workflows/release.yml` automatically enables native OS signing and post-build signature verification whenever the secrets below are configured in the GitHub **`release`** environment (falling back cleanly to ad-hoc macOS / unsigned Windows builds when absent):

| Platform | Required `release` environment secrets | Verification performed in CI |
| --- | --- | --- |
| **macOS (Developer ID + Notarization)** | `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` (`Developer ID Application: ...`), plus App Store Connect API key (`APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_CONTENT` base64 `.p8`) or Apple ID (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) | `codesign --verify --deep --strict` + `spctl --assess --type exec` |
| **Windows (Authenticode PFX)** | `WINDOWS_CERTIFICATE` (base64 `.pfx`) and `WINDOWS_CERTIFICATE_PASSWORD` (timestamped via `http://timestamp.digicert.com`, SHA-256) | `Get-AuthenticodeSignature` (`Status == Valid`) on `.msi` and `*-setup.exe` |
| **Tauri In-App Updater** | `TAURI_SIGNING_PRIVATE_KEY` (already configured; public key pinned in `src-tauri/tauri.conf.json`) | Verified by `scripts/verify-desktop-release.mjs` |

> **Alternative Windows OSS signing routes:** If using **Azure Trusted Signing** or **SignPath.io** (free for Apache-2.0 open-source projects) instead of a raw `.pfx`, replace the `Prepare Windows Authenticode certificate` step in `.github/workflows/release.yml` with the provider's official GitHub Action and keep the `Verify Windows Authenticode signatures` check unchanged.
