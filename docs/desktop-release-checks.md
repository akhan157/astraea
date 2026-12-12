# Desktop release checks

Use this checklist alongside [Releasing Astraea](RELEASING.md). A successful updater signature check authenticates the installer bytes and trusted comment. It does not sign the entire JSON document, establish OS publisher trust, or prove installation succeeds.

## Before a release

- Run the offline checks on the proposed commit with Node 24. The second command also checks the changelog body. Substitute the intended tag when checking a release candidate.

  ```sh
  node --test scripts/desktop-release-checks.mjs
  node scripts/release-preflight.mjs --tag "v$(node -p "require('./package.json').version")" --notes-out "$(mktemp)"
  ```

  The tests use a public Tauri test vector and an ephemeral Ed25519 key. No release credentials are needed.
- Confirm the release environment is protected, the signing key is available to the bundle job, and the embedded public key still matches installed clients. The verifier pins key ID `D20343727B047CFA` and the SHA-256 digest of the public key packet. A rotation needs a migration plan for existing installations.
- Check CI and packaged smoke results for the release commit. Ensure the default branch has the feed verifier before publishing. Feed promotion checks out that branch even for an older rollback tag. A change to the configured product name, key or endpoints can prevent an older release from passing verification. The update feed accepts only stable tags of the form `vX.Y.Z`. Prerelease tags such as `v1.1.0-rc.1` cannot be promoted.

## Review the draft

- Wait for all four builds and finalization. Only finalization should upload the manifest. Confirm the tag, commit, release notes, draft status and intended prerelease status. Check both macOS disk images separately.
- Expect seven updater files with matching detached signatures and eleven platform entries. Apple Silicon and Intel each use their own app archive. Linux x64 defaults to AppImage and also supports deb and rpm. Windows x64 defaults to MSI and also supports NSIS.
- Finalization downloads all seven files and checks Ed25519 signatures, authenticated comments, signed versions, exact URLs and detached signature equality. Stop on a failure. Rebuild the affected draft and rerun finalization before approval. Never copy an earlier manifest to a new tag.
- To repeat verification offline with a complete downloaded directory, run `GH_REPO=akhan157/astraea node scripts/verify-desktop-release.mjs DIRECTORY vX.Y.Z draft`. Include latest.json and all seven installer/signature pairs.

## After authorized publication

- Confirm the Update feed job succeeds. It repeats verification on published bytes before replacing the feed and compares the uploaded JSON byte for byte by downloading it again. A failed readback needs investigation, since replacement has already occurred. Check the public feed and the stable fallback from an installed client.
- Run the updater end-to-end workflow from the previous published version to the new one on Linux, Windows and macOS. Verify deferral, restart and installed version. Record runner architecture and package type. Check remaining architectures and installer formats separately.
- For rollback, dispatch Update feed with a known-good published tag that has the complete asset set. Historical signatures without a version are accepted in published mode while the client allows them. A conflicting signed version always fails. Rollback changes future offers only. Check GitHub's latest stable release too, since clients can still reach it if the fixed feed fails. Ship a higher patch for affected installations.

## Platform signing gaps

| Platform | Current distribution | Remaining work |
| --- | --- | --- |
| macOS | Ad-hoc signing, no Developer ID or notarization | Sign with Developer ID, notarize, staple where applicable and verify Gatekeeper on both architectures. |
| Windows | No Authenticode publisher signature | Sign and timestamp binaries and installers, verify publisher and test SmartScreen on a clean machine. |
| Linux | Detached Tauri updater signatures, no native distribution trust configured | Define package and repository signing for direct installs, publish verification instructions and test package-manager upgrades. |
