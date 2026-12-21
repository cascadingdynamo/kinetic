# Verified updates on restart

Status (2026-12-20): the daily check, the signed release proof, the offer and the verified download are built ([#27](https://github.com/cascadingdynamo/kinetic/issues/27)); [settings.md](../../guide/settings.md#automatic-update-checks) describes them as they are. The owner installs the downloaded file themselves, on every system. There is no Download automatically setting. The file goes to the Downloads folder, not private storage, because the user opens it. Everything about installing on restart below, and the evidence it needs, is still a proposal and belongs to [#694](https://github.com/cascadingdynamo/kinetic/issues/694).

The agreed behavior is to offer stable releases, notify by default, verify downloads and require explicit approval to install on restart. Preserve unsaved work.

## What happens while editing

A badge in a reserved status slot opens update actions in Settings. Its tooltip and accessible name identify the available version. Checking never moves focus or opens a dialog. Ordinary menus close after a choice.

| Setting | When a newer release is available |
|---|---|
| Notify (default) | Check in the background. Wait for **Download** before fetching the package. |
| Off | Cancel pending checks and downloads, clear approval and make no background requests. An explicit check runs once. |

**Install on next restart** applies to the displayed, verified version only. The user can cancel until they choose Restart. Quitting, closing the app, system shutdown and crashes clear approval without installing. A newer offer cannot inherit approval.

## Which release qualifies

One service in desktop main owns checking, download, verification and approval. Run it only in the released editor. Use [machine facts](../../decisions/0012-machine-facts.md) for availability, the [settings registry](../../decisions/0009-settings-registry.md) for the machine preference, and registered commands for [Settings actions](../../decisions/0018-section-actions.md). A project, agent or settings import cannot authorize installation, trigger an update restart or supply a download address.

1. Check this repository’s [public release endpoint](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) over HTTPS at most daily in the background. Respect retry limits. Send no credentials, telemetry, project details or installation ID. Require a published stable `vX.Y.Z` release strictly newer than the running version. Reject drafts, prereleases and development builds.
2. Extend the [release gate](../../decisions/0008-packaging-and-release.md). After both smoke jobs pass, attest a small manifest containing the tag, tested commit and each tested package’s exact name, platform, architecture, byte length and SHA-256. Capture digests at build and smoke time and require agreement before publishing. Use `workflow_run.head_sha` for the tested commit. [The workflow’s own SHA can differ](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run). Dry runs produce no release proofs.
3. Before offering an update, verify the [artifact attestation](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) with an in-app verifier and trusted roots. Require the expected issuer, repository, release workflow on main, signed manifest digest, and a tested commit matching the release tag’s resolved commit. Require one matching asset. The [separate Mac workflow](../../../.github/workflows/release-mac.yml) adds its own proof after its smoke test, tied to the same tag and commit. Wait for both proofs and the DMG on Mac.
4. Download the full package to the Downloads folder within size and time limits. Restrict redirects to approved HTTPS release hosts. Check length and digest, and on macOS and Windows set the system’s “downloaded from the internet” mark, before the file gets its name; without the mark, discard it. Kinetic’s check never replaces the system’s. Bind approval to the version, commit, platform and digest. Discard incomplete or altered files. On an offline check, missing proof or withdrawn release, keep running and offer a retry. Never report a failed check as up to date.

## Restart and recovery

Use [createRestart](../../../apps/desktop/src/main/restart.ts) and the existing [ending](../../../apps/desktop/src/main/end-run.ts). Before ending, check the offer is still current, verify the recovery copy, and refuse while work cannot safely stop. A pending invalid Settings field must retain its text and show its error ([#286](https://github.com/cascadingdynamo/kinetic/issues/286)). This is a prerequisite for installation.

Run the existing prepare step, `endRun({ strict: true })` and `settle` once. Wait for late edits, settings, project preferences and snapshots. A save failure, timeout, incoming launch or competing quit cancels installation. In particular, a restart joining an ordinary quit cannot rely on that quit’s weaker save check. Resume the session on a failed restart unless a quit already owns the exit.

Only then replace the usual relaunch with a single local helper. It requires a one-use handoff and a clean exit from the old process. It rechecks the exact bytes before execution. Disable any updater library’s own install-on-quit behavior.

| Install | Proposed recovery mechanism |
|---|---|
| Windows x64 NSIS | Stage into a separate version directory. A per-user launcher keeps the previous directory selected until the new app starts successfully. Existing in-place installs need a manual upgrade to this layout first. |
| Linux x64 AppImage | Test the verified sibling image in place, then atomically rename it over the original on the same filesystem. Retain a verified copy of the original until the new image starts at the original path. |
| Linux `.deb` and Apple silicon DMG | Link to the published release when the matching asset is ready. Package management stays external. Mac self-update needs [code signing and a ZIP](https://www.electron.build/v26/docs/features/auto-update/) in addition to the current ad hoc signed DMG. |

Before switching, match the previous installation to a retained, independently verified manifest for its exact version. For Windows include hashes of installed program files. If recovery cannot be verified, offer the manual path only. Signing work under #30 remains separate.

Record both identities atomically before the switch. The new app must show it can start the editor with an isolated profile and signal readiness to the helper for this attempt before touching user data. A crash or timeout triggers rollback. After interruption, the launcher or AppImage startup checks the record and restores the last verified version before opening projects. Never retry a failed installation automatically. If neither copy verifies, direct the user to manual repair. A rollback changes the program only. A newer project must reopen read-only with its bytes intact.

## Evidence before enabling installation

- Unit tests cover version ordering, wrong workflow or commit, duplicate or replaced assets, truncated downloads, offline checks, cancellation and stale approvals.
- Exercise restart with invalid input, late writes, storage failure, a second launch and quit during save. Assert no installation and no lost input. Check badge geometry, keyboard navigation and screen reader announcements.
- On disposable Windows and Linux runners, upgrade a real N−1 installation to N. Interrupt staging, exit, first launch and the final switch separately. Verify a usable previous installation, unchanged project data and no retry loop. Test the manual path for older layouts and the delayed Mac upload.

The release proof format, verifier, rollout of recoverable installs and check interval need review before implementation. Enable installation per platform only after these tests pass.
