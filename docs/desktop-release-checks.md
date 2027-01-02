# Desktop release checks

Use this checklist alongside [Releasing Astraea](RELEASING.md). A successful updater signature check authenticates the installer bytes and trusted comment. It does not sign the entire JSON document, establish OS publisher trust, or prove installation succeeds.

The locked Tauri updater 2.14.1 reads `requireSignedVersion` and checks the trusted comment against the announced version when downloading. Production enables it. Draft verification and feed promotion also require a matching version on every installer. The previously audited signatures for v0.11.0 through v1.0.0 carry versions. Earlier or otherwise unversioned packages cannot be rollback targets. This setting takes effect in newly built clients only.

## Before a release

- Run the offline checks on the proposed commit with Node 24. The second command also checks the changelog body. Substitute the intended tag when checking a release candidate.

  ```sh
  node --test scripts/desktop-release-checks.mjs
  node scripts/release-preflight.mjs --tag "v$(node -p "require('./package.json').version")" --notes-out "$(mktemp)"
  ```

  The tests use a public Tauri test vector and an ephemeral Ed25519 key. No release credentials are needed.
- Confirm the release environment is protected, the signing key is available to the bundle job, and the embedded public key still matches installed clients. The verifier pins key ID `D20343727B047CFA` and the SHA-256 digest of the public key packet. A rotation needs a migration plan for existing installations.
- Check CI and packaged smoke results for the release commit. Ensure the default branch has both feed scripts and the publishing tag includes the guarded workflow. Older workflow revisions can bypass the comparison. Feed promotion checks out that branch even for an older rollback tag. A change to the configured product name, key or endpoints can prevent an older release from passing verification. The update feed accepts only stable tags of the form `vX.Y.Z`. Prerelease tags such as `v1.1.0-rc.1` cannot be promoted.

## Review the draft

- Wait for all four builds and finalization. Only finalization should upload the manifest. Confirm the tag, commit, release notes, draft status and intended prerelease status. Check both macOS disk images separately.
- Expect seven updater files with matching detached signatures and eleven platform entries. Apple Silicon and Intel each use their own app archive. Linux x64 defaults to AppImage and also supports deb and rpm. Windows x64 defaults to MSI and also supports NSIS.
- Finalization downloads all seven files and checks Ed25519 signatures, authenticated comments, signed versions, exact URLs and detached signature equality. Stop on a failure. Rebuild the affected draft and rerun finalization before approval. Never copy an earlier manifest to a new tag.
- To repeat verification offline with a complete downloaded directory, run `GH_REPO=akhan157/astraea node scripts/verify-desktop-release.mjs DIRECTORY vX.Y.Z draft`. Include latest.json and all seven installer/signature pairs.

## After authorized publication

- Automatic publication compares numeric version components against the current feed inside the shared GitHub Actions concurrency group. Older and identical versions skip promotion. The lock covers the read, verification, replacement and readback. GitHub may replace a pending run when another arrives. Check for queued publications before rollback and rerun any canceled promotion that is still needed. A subsequent higher version can advance the feed again. This lock only covers cooperating workflow runs.
- A missing or unreadable current manifest or invalid version stops automatic promotion. Inspect the release and use manual dispatch for bootstrap or repair. The upload replaces the asset non-atomically, so an interrupted upload may also require repair.
- Confirm the Update feed job succeeds. It repeats verification on published bytes before replacing the feed and compares the uploaded JSON byte for byte by downloading it again. A failed readback needs investigation, since replacement has already occurred. Check the public feed and the stable fallback from an installed client.
- Run the updater end-to-end workflow from the previous published version to the new one on Linux, Windows and macOS. Verify deferral, restart and installed version. Record runner architecture and package type. Check remaining architectures and installer formats separately.
- For rollback, dispatch Update feed with a known-good published tag that has the complete asset set. Manual dispatch bypasses the version ordering check only. The target must still pass full verification. Rollback changes future offers only. Check GitHub's latest stable release too, since clients can still reach it if the fixed feed fails. Ship a higher patch for affected installations.

## Platform signing gaps

`.github/workflows/release.yml` automatically enables macOS Developer ID notarization and Windows Authenticode signing once the required `release` environment secrets are configured (see [Releasing Astraea — OS Code Signing](RELEASING.md#os-code-signing-release-github-environment-secrets)). Until those credentials are configured and verified on clean host machines, the gaps below remain:

| Platform | Current distribution | Remaining work |
| --- | --- | --- |
| macOS | Ad-hoc signing when Apple secrets are absent | Configure Developer ID + notarization secrets, verify stapling and Gatekeeper on both architectures. |
| Windows | Unsigned installers when Windows PFX secrets are absent | Configure Authenticode signing + timestamping, verify publisher and test SmartScreen on a clean machine. |
| Linux | Detached Tauri updater signatures, no native distribution trust configured | Define package and repository signing for direct installs, publish verification instructions and test package-manager upgrades. |
