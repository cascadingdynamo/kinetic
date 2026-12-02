# 0008: Packaging and the draft-first release

Status: accepted (2026-12-02).

## Context
Until now a release was only a tag and a changelog; using Kinetic meant cloning the repo. Milestone 5 makes every release installable. The owner uses Windows, Ubuntu-based and Arch-based Linux at random, so all three must be first-class, and the owner's GitHub Actions minutes are limited, so packaging must not run on every pull request. Investigation: `docs/superpowers/spikes/2026-12-02-packaging-spike.md`. Plan: `docs/superpowers/plans/2026-12-02-packaging.md`.

## Decision
- **Formats (x64 only, no macOS):** a Windows NSIS installer, a Linux AppImage and a Linux `.deb`, all built by electron-builder (pinned exact) on one Linux machine. Windows is cross-built: wine is needed only to generate the NSIS uninstaller, and that is cheaper than a second, Windows runner. The packaged app carries esbuild for its own platform, unpacked from the asar archive, because project components are bundled at run time. Every package also carries Kinetic's `LICENSE` and `THIRD_PARTY_NOTICES.md` next to the executable (electron-builder `extraFiles`), in the same folder as Electron's own licence files, and the verifier fails a package missing any of the four: GPL-3.0 and the bundled licences (MPL-2.0 mediabunny, LGPL FFmpeg in Electron) require the texts to travel with the binaries.
- **A. Windows: installer only.** A per-user NSIS installer (no administrator prompt, Start-menu and desktop shortcuts, an uninstaller). No portable `.zip`: one format is simpler to support and test.
- **Static AppImage runtime.** `toolsets.appimage: "1.0.3"` gives a statically linked runtime with no `libfuse2` dependency. The old runtime fails to start on current distros that ship only FUSE 3 (Ubuntu 22.04 and later, most Arch-based systems) until the user installs a legacy library.
- **B. AppImage on Ubuntu 24.04: sandbox off, with a warning badge.** Ubuntu 24.04's AppArmor setting blocks the unprivileged user namespaces that Chromium's sandbox needs, unless the app has an AppArmor profile. The `.deb` installs one where AppArmor needs it (24.04: electron-builder's default after-install script writes `/etc/apparmor.d/kinetic`; on 22.04, whose AppArmor has no abi/4.0, it skips the profile, and the sandbox works anyway because 22.04 doesn't restrict user namespaces), so the `.deb` keeps the sandbox on both and is the recommended Ubuntu install. An AppImage can't install a profile. Its launcher (electron-builder's AppRun for the 1.0.3 toolset) tests the capability directly with `unshare -Ur true` and adds `--no-sandbox` only when that fails. The app reads that switch and shows a shield-with-"!" badge in the status bar, which opens the install guide's Ubuntu section, so the reduced protection is never silent. Rejected: refusing to start (it punishes users who can't install a `.deb`), and shipping without handling it (the AppImage would crash on 24.04).
- **Release order: draft, package, smoke, publish.** A merge into `main` creates a *draft* release, builds and verifies the packages, uploads them to the draft, installs and starts them on Ubuntu 22.04 and 24.04 (with AppArmor as Ubuntu ships it), and only then publishes. Packaging runs only in this workflow (plus a manual `workflow_dispatch` dry run that never touches releases); pull-request CI is unchanged.
- **C. A failed smoke test leaves a draft.** The run fails and the draft stays unpublished. GitHub creates the tag only when a draft is published, so no tag exists. Fixing and merging again computes the same version, and the workflow deletes the old draft (and a leftover tag, if one ever appears) before making a new one.

## Why draft-first
- **Smoke before publish.** Nobody can download a release that hasn't been installed and started on a real Ubuntu machine. A failed check leaves only an unpublished draft and no tag, so there is nothing to retract and no version number is burned.
- **Nothing is attached after publishing.** The plan first chose this order for GitHub's release immutability (a published release can't get new files). The owner turned immutability **off** on 2026-12-02. The order still holds, because the smoke test before publishing is the reason that matters; it also works unchanged if immutability is turned back on.
- The workflow never runs `git tag` or `git push`. Each release also carries `latest.yml` and `latest-linux.yml`, update metadata for a future updater (issue #27).

## Consequences
- Guide: `docs/guide/packaging.md` (installing per OS, building locally, how a release is made).
- Windows shows a SmartScreen warning ("More info", then "Run anyway") until releases are code-signed; signing is a separate, later idea.
- On Ubuntu 24.04 the AppImage runs with less protection; the badge says so and points to the `.deb`.
- A release takes longer (build plus two smoke machines) and costs Actions minutes, but only on merges into `main`.
- The smoke test on 24.04 relies on GitHub's runner image keeping Ubuntu's AppArmor restriction on. If GitHub changes that, the AppImage check fails with a hint saying so, and the release stays a draft.
