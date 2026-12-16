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

## Addendum (2026-12-02): a release waits for CI
**Incident.** v0.6.0 was published from commit `0fcb36a` on `main` although CI on that same commit had failed (the `integration` job failed on a drag test). `release.yml` ran on `push` to `main`, in parallel with `ci.yml`, and never looked at its result. The owner's rule: a release never ships from a commit whose CI is red.

**Decision: `release.yml` is triggered by `workflow_run` on the `CI` workflow (`types: [completed]`, `branches: [main]`), not by `push`.**
- The `draft` job is the gate; every other release job needs it. It runs only when all of these hold: the event is `workflow_run`, the CI run's `conclusion` is `success`, the CI run's `event` is `push`, its `head_branch` is `main`, and its `head_repository.full_name` is this repository. Pull-request CI runs never qualify. A fork's pull request can come from a branch named `main`, which `branches: [main]` alone would let through, so the event and repository checks are required, not decoration.
- Every release job checks out `github.event.workflow_run.head_sha`, and the draft targets it. `GITHUB_SHA` in a `workflow_run` run is `main`'s tip when the event fired, which can be a newer, untested commit, so the release jobs never use it.
- **Only main's tip is released.** Before computing the version, the draft reads `main`'s tip from the API (the branch ref `git/ref/heads/main`, so a tag named `main` can't stand in; failing closed if it can't). If CI passed on a commit that is no longer the tip, the draft skips (version `none`), and the newer commit's own CI run decides. Releasing the older commit would be safe by the owner's rule (its CI is green) but it would compute a version from older tags and could race the newer commit's release; the newer commit contains it anyway. The cost: if the newer commit's CI fails, nothing is released until a green commit lands, which is the rule working as intended.
- `workflow_dispatch` stays the dry run: no inputs, `package-dry-run` and `smoke-dry-run` only, read-only tokens, never touching releases. `npm run package --release` now requires `GITHUB_EVENT_NAME=workflow_run` (`scripts/package/version.mjs`).
- No `${{ }}` expression appears in a `run:` script (values such as `head_sha` reach the shell through `env:`), and every checkout keeps `persist-credentials: false`. `scripts/test/release-workflow.test.ts` pins the trigger, the gate, the `head_sha` checkout, the tip check and the read-only dry run.

**Rejected: polling check runs from the push-triggered draft job** (`gh api repos/{repo}/commits/{sha}/check-runs` for `check` and `integration`). It would keep a runner busy waiting for CI (Actions minutes), needs a timeout and a hard-coded list of job names that silently weakens when CI gains a job, and checks job names that any workflow could also report. `workflow_run` reads the outcome of the whole `CI` workflow, costs nothing while CI runs, and has a payload GitHub writes.

**Limits.**
- Re-running a failed *release* run reuses the original `workflow_run` payload, so the gate still holds (it was a green CI run), and the tip check runs again: a re-run after a newer commit reached `main` skips. Re-running failed *CI* jobs until they pass starts a new release run.
- **One release queue, only for gated runs.** GitHub keeps one pending run per concurrency group, and a newer one cancels it. Every completed CI run on a branch named `main` starts a release run, including red runs and fork pull requests from a branch named `main`, and those skip the gate. So the group is keyed on the gate: runs that pass share `release-workflow_run-gate`, every other run gets a group of its own (`github.run_id`), and an outsider can't cancel a pending release. Two green runs can still queue behind a running release; the newer one replaces the older, and the newer one is main's tip, the one the tip check would release anyway.
- `workflow_run` matches the workflow by name: renaming `CI` in `ci.yml` would stop releases silently, so the workflow test pins the name.
- `workflow_run` always runs the `release.yml` from the default branch, so a change to the release workflow takes effect only once it is on `main`.

## Addendum (2026-12-16): the Mac app, added after publishing
**Decision: every release also gets `Kinetic-<version>-mac-arm64.dmg`, built and added by its own workflow (`release-mac.yml`) once the release is public.** This replaces "no macOS" above. Apple silicon only, and signed only ad hoc: no Apple Developer ID and no notarization, the owner's choice for now as its only user. macOS blocks the downloaded app until the user allows it; the guide says how.

**Why after publishing.** GitHub has few Macs (a job waited an hour and was then dropped). A Mac job inside `release.yml` would either hold back the Windows and Linux files, or, after `publish`, keep the run and so the release queue busy, and the next release waiting.

**How.**
- `release.yml`'s last job, `start-mac`, starts `release-mac.yml` with the release's tag. It may fail without failing the release (`continue-on-error`), and holds `actions: write` and nothing else.
- The `build` job checks out the tag, so it builds the released commit, and `build-mac.sh` leaves out the release's own tag and any newer one, so the version rule works out the same version again. `--release` is now also accepted in this workflow, only on `main`.
- "Nobody can download a file that hasn't been installed and started" still holds: the same job copies the app out of the disk image, starts it and renders a project, and only then can the `upload` job run. The build job's token is read-only; only `upload`, which runs nothing it built, can write.
- "Nothing is attached after publishing" now has this one exception. `upload-mac.sh` sends one file under the Mac file's own name, so it can replace only an earlier Mac file. `release.yml` still never uploads to a published release.
- If the Mac file doesn't make it onto the release, the last job opens an issue, with a token that can only write issues. The workflow is then started again by hand with the tag. Without a tag it is a dry run.

**Rejected.** *Triggering on `workflow_run` of Release:* it carries no version, and a Release run can end without releasing, so the workflow would have to guess which release it belongs to. *Triggering on `release: published`:* GitHub starts no workflow for a release published with the workflow's own token. `workflow_dispatch` is GitHub's stated exception to that rule.

**Limits.** Release immutability has to stay off: a published release could not get the file. If `start-mac` itself fails, there is only a warning on the release run, no issue. GitHub starts a workflow by hand only once it is on `main`, so the first dry run is possible only after merging.
