> Historical: shipped in v0.6.0. Current behaviour: see [the packaging guide](../../guide/packaging.md).

# Packaging (Windows + Linux on every release) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (owner's choice) to implement this plan task by task: a fresh **implementer** subagent per task, then a separate fresh **reviewer** subagent that checks the task against this plan before the next task starts, and a whole-branch review at the end (code-review plugin **plus a security pass**: this branch writes files, spawns processes and changes what runs with which sandbox). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every release on GitHub carries a Windows installer, a Linux AppImage and a Linux `.deb`, built on one Linux runner and smoke-launched on Ubuntu 22.04 and 24.04 before the release is published.

**Architecture:** a staging step turns the esbuild output (`apps/desktop/dist`) into a minimal app folder whose only runtime dependency is `esbuild` (installed for the *target* platform), and electron-builder packs that folder. The release workflow becomes draft → upload → smoke → publish, so with release immutability on nothing is attached after publishing, and a failed smoke leaves only a draft (no tag) to delete.

**Tech Stack:** electron-builder 26.18.x (pinned exact), npm `--os/--cpu` installs for cross-platform esbuild, GitHub Actions, `gh`.

**Spec:** foundation spec §5 item 5 (`docs/superpowers/specs/2026-11-30-video-app-foundation-design.md`) and the handoff `docs/superpowers/handoffs/2026-12-02-after-v0.5.0.md` ("Next" item 2). Owner decisions recorded there: Windows + Linux every release, AppImage with static runtime + `.deb`, Windows cross-built on Linux, smoke on Ubuntu 22.04/24.04 at release time only, immutable releases (draft → upload → publish), Linux named by family.

## Global Constraints
- x64 only (Windows x64, Linux x64). No macOS.
- Artifact names: `Kinetic-<version>-windows-x64-setup.exe`, `Kinetic-<version>-linux-x64.AppImage`, `kinetic_<version>_amd64.deb`.
- appId `io.github.cascadingdynamo.kinetic`; product name `Kinetic` (matches `APP_NAME` in `apps/desktop/src/main/app-identity.ts`, so user data stays in the same folder as dev builds).
- The Chromium sandbox stays on wherever the OS allows it. Never pass `--no-sandbox` silently (see Decision B).
- Packaging runs in CI **only in the release workflow** (owner's Actions minutes). PR CI is unchanged. Locally, `npm run package` builds.
- The release is created as a **draft**, all assets uploaded, smoke jobs pass, then published. Never upload to a published release.
- Docs name Linux by family: "Ubuntu-based", "Arch-based". The Deck is only a test machine.
- No code signing in this PR (Windows shows SmartScreen "More info → Run anyway"). Open an `idea` issue for signing.

## Decisions (owner, 2026-12-02, review page https://claude.ai/artifact/VUKVru44ZCGDb7pFUTv4UB): A installer only, B sandbox-off + warning badge, C stays a draft
The owner chose the recommended option in each.
- **A. Windows format.** Recommended: NSIS per-user installer (no admin prompt, Start-menu + desktop shortcut, uninstaller). Alternative: also a portable `.zip`.
- **B. AppImage on Ubuntu 24.04** (AppArmor blocks the unprivileged namespaces Chromium's sandbox needs; the `.deb` installs an AppArmor profile so it is unaffected). Recommended: the AppImage's launcher detects the restriction, starts with the sandbox off, and the app shows a warning badge in the status bar (tooltip and accessible label carry the words; clicking opens the packaging guide's Ubuntu section). Alternatives: refuse to start with a dialog pointing to the `.deb`; or ship AppImage without handling it (it crashes on 24.04).
- **C. Failed smoke test.** Recommended: the draft stays unpublished and the run fails; no tag exists yet (GitHub creates the tag on publish), so fixing and merging again re-computes the same version.

## Amendments after the spike (Task 1, `docs/superpowers/spikes/2026-12-02-packaging-spike.md`)
- AppImage: `toolsets.appimage: "1.0.3"` (static runtime). Its generated AppRun adds `--no-sandbox` only when `unshare -Ur true` fails; that replaces any custom launcher (Task 4). The app reads `app.commandLine.hasSwitch("no-sandbox")`, and the warning badge makes it visible (Decision B), so it is never silent.
- NSIS needs wine only to generate the uninstaller. CI installs wine (Task 5). Locally `npm run package` builds Windows only when `wine` is on PATH, otherwise it skips Windows with one line saying why.
- `.deb` builds locally too. Keep electron-builder's default `after-install` template: it installs `/etc/apparmor.d/kinetic` (the executable name must be `kinetic`).
- electron-builder's output folder must be outside the staged app folder (the spike packed its own output: 1.7 GB).
- Tag timing of drafts is unconfirmed, so the draft job is correct either way (Task 5).

## Review Focus
1. **esbuild inside the packaged app** (project components are bundled at runtime): the binary must be the target platform's, outside `app.asar`, and found when packaged. A Windows build containing the Linux binary is the most likely silent break. Task 2 test + Task 4 verify step.
2. **Paths with spaces / non-ASCII** (Windows `C:\Users\Zoë Smith\…`, `Program Files`): Task 4 smoke renders a fixture copied into a folder named `Ünï cödé proj`.
3. **Ubuntu 24.04 with AppArmor restriction left ON** (the real user setup; CI integration turns it off): Task 5 smoke must not touch the sysctl.
4. **Same user-data folder as dev builds** (`~/.config/Kinetic`, `%APPDATA%\Kinetic`): a packaged build reads existing settings/recent; Task 3 smoke asserts the userData path.
5. **Re-running a release after a failed smoke**: no orphan tag, same version recomputed. Task 5 workflow test.

---

### Task 1: Spike — confirm electron-builder's behaviour (no product code)

**Files:**
- Create: `docs/superpowers/spikes/2026-12-02-packaging-spike.md` (findings)

Answer each with evidence (command + output) on this machine (Arch-based, no wine, no dpkg):
- [ ] **Step 1:** Does electron-builder 26.18.x build an AppImage with the **static** runtime (no libfuse2)? Find the option (`toolsets.appimage` or equivalent) in its schema/changelog; build a hello-world AppImage and confirm with `file` / `readelf -d` that the runtime has no `libfuse.so.2` dependency.
- [ ] **Step 2:** Can it build NSIS for Windows on Linux **without wine** (icon + version resources included)? If wine is required for resources, record which pieces and whether CI's ubuntu runner has it.
- [ ] **Step 3:** Does its `.deb` install an AppArmor profile for Ubuntu 24.04 (look at the deb's `postinst` template)? If not, note what our own `afterInstall` must write.
- [ ] **Step 4:** Can `.deb` be built here (fpm needs `ar`)? If not, Linux `.deb` is built only in CI and locally `npm run package` skips it with a one-line note.
- [ ] **Step 5:** Draft releases: confirm from GitHub docs that a draft with `--target <sha>` creates no tag until published (Decision C relies on it).
- [ ] **Step 6:** Commit the findings. If any answer contradicts this plan, **stop and report** before Task 2.

```bash
git add docs/superpowers/spikes/2026-12-02-packaging-spike.md
git commit -m "docs(packaging): electron-builder spike findings"
```

### Task 2: Stage the app and find esbuild when packaged

**Files:**
- Create: `scripts/package/stage.mjs`, `apps/desktop/src/main/esbuild-binary.ts`
- Modify: `apps/desktop/src/main/bundle-components.ts` (call `useBundledEsbuild()` before the first `build`), `.gitignore` (`apps/desktop/release/`)
- Test: `scripts/test/package-stage.test.ts`, `apps/desktop/test/unit/esbuild-binary.test.ts`

**Interfaces:**
- Produces: `stage({ target: "linux" | "win", out: string, version: string }): Promise<void>` writes `<out>/package.json` (`name: "kinetic"`, `productName: "Kinetic"`, `version`, `main: "dist/main.cjs"`, `dependencies: { esbuild: <exact version from root lockfile> }`), copies `apps/desktop/dist/*` **except** `test-*.cjs`, `dist/test/`, `dist/src/`, and runs `npm install --omit=dev --no-audit --no-fund --os=<linux|win32> --cpu=x64` in `<out>`.
- Produces: `esbuildBinaryPath(resourcesPath: string, platform: NodeJS.Platform): string` → `<resources>/app.asar.unpacked/node_modules/@esbuild/<linux-x64|win32-x64>/<bin/esbuild|esbuild.exe>`; `useBundledEsbuild()` sets `process.env.ESBUILD_BINARY_PATH` to it only when `app.isPackaged` and the variable is unset.

- [ ] **Step 1: failing tests.** `package-stage.test.ts` (unit project): staging for `win` into a temp dir yields `node_modules/@esbuild/win32-x64/esbuild.exe` and **no** `@esbuild/linux-x64`; for `linux` the reverse; `dist/test-driver.cjs` absent; `package.json.main === "dist/main.cjs"`. (Network test: mark it to run only when `KINETIC_NET_TESTS=1`, and run it in Step 4.) `esbuild-binary.test.ts`: the two path cases above (posix + win32 separators via `path.win32`), and that `useBundledEsbuild` leaves an existing `ESBUILD_BINARY_PATH` alone.
- [ ] **Step 2:** run `npx vitest run scripts/test/package-stage.test.ts apps/desktop/test/unit/esbuild-binary.test.ts` → FAIL (modules missing).
- [ ] **Step 3:** implement both files. `npm run build -w @kinetic/desktop` runs first inside `stage`.
- [ ] **Step 4:** `KINETIC_NET_TESTS=1 npx vitest run …` → PASS; `npm run check:fast` → PASS.
- [ ] **Step 5:** commit `feat(packaging): stage the app with the target platform's esbuild`.

### Task 3: electron-builder config, icons, `npm run package`, smoke hook

**Files:**
- Create: `apps/desktop/electron-builder.config.cjs`, `scripts/package/package.mjs`, `scripts/package/icons.mjs`, `apps/desktop/assets/icon.png` (1024×1024, generated, committed)
- Modify: root `package.json` (scripts `package`, `package:icons`; devDependency `electron-builder` exact `26.18.x`), `apps/desktop/src/main/start.ts` (smoke hook)
- Test: `scripts/test/package-config.test.ts`, `apps/desktop/test/unit/smoke-hook.test.ts`

**Interfaces:**
- Consumes: `stage()` (Task 2).
- Produces: `npm run package [-- --linux] [-- --win]` (default: both) → files named per Global Constraints in `apps/desktop/release/out/`. `KINETIC_SMOKE=1`: after the UI window signals ready, print one JSON line `{"smoke":"ok","userData":"<path>","sandbox":<bool>}` to stdout and exit 0; exit 1 with `{"smoke":"fail","reason":…}` if not ready within 60 s. (Env-gated like the existing test hooks; documented in `docs/guide/diagnostics.md`.)

- [ ] **Step 1: failing tests.** `package-config.test.ts`: config has `appId`, `productName`, `asar: true`, `asarUnpack` covering `node_modules/esbuild/**` and `node_modules/@esbuild/**`, linux targets `AppImage` + `deb` with the static-runtime option from the spike, `deb.depends` excludes `libfuse2`, win target `nsis` with `oneClick: false, perMachine: false`, artifact names exactly as in Global Constraints, Linux `category: "AudioVideo"`, deb AppArmor handling per spike Step 3. `smoke-hook.test.ts`: with `KINETIC_SMOKE` unset nothing is printed; with it set, a ready signal produces the ok line and exit code 0; the 60 s timeout produces the fail line and exit 1 (fake timers).
- [ ] **Step 2:** run them → FAIL.
- [ ] **Step 3:** implement. `icons.mjs` renders `assets/icon.svg` to the 1024 PNG with an offscreen Electron window (no new image dependency); electron-builder derives `.ico` and Linux sizes from it.
- [ ] **Step 4:** tests PASS; `npm run package -- --linux` produces the AppImage and `.deb`; `npm run package -- --win` without wine prints the skip line and exits 0; `./Kinetic-*.AppImage` launches on the Deck with `KINETIC_SMOKE=1` → ok line, `userData` ends in `Kinetic`. `npm run check` → PASS. (The Windows build is proven by Task 5's dry run.)
- [ ] **Step 5:** commit `feat(packaging): Windows installer, AppImage and .deb via npm run package`.

### Task 3b: Hermetic kit snapshots (the app version in golden shots)

Found while building Task 3 (diagnosis: `.superpowers/sdd/2026-12-02-packaging/kit-snapshot-diagnosis.md`): the status bar renders `Kinetic <version>`, the version comes from `git describe --tags` at build time (`apps/desktop/build.mjs`), and the kit baselines were taken at v0.4.0, so `kit-rest` and `kit-focus` fail on every release (20 px, the last digit). Part of #26 ("hermetic tests").

**Files:**
- Modify: the app's version source in main (where `__APP_VERSION__` reaches `window.kinetic.app.version`), the integration launch helper `launchApp` (apps/desktop/test/integration/), `apps/desktop/test/kit-snapshots/` baselines (re-baseline once)
- Test: `apps/desktop/test/integration/app-kit-snapshots.test.ts` (regression), a unit test for the override

**Interfaces:**
- Produces: env `KINETIC_TEST_APP_VERSION`: when set **and** the app runs under the test harness (the same gate the existing test hooks use; never in a packaged build), `app.version` reports it instead of the built version. `launchApp` always sets it to `"0.0.0-test"`.

- [ ] **Step 1: failing tests.** Unit: the version source returns the override only under the test gate and ignores it otherwise (packaged / normal runs). Integration regression: launch the kit showcase twice with `KINETIC_TEST_APP_VERSION` `"1.2.3"` and `"9.8.7"` and assert the two kit-rest shots are pixel-identical *after* `launchApp` pins it, i.e. the helper's pin wins (or: assert the status bar text equals `Kinetic 0.0.0-test`).
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. Audit `app-look` and the golden-frame tests for any other git/clock/locale/machine dependency; list what you checked in the report.
- [ ] **Step 4:** `npm run kit:snapshots -- --update` once, then `npm run kit:snapshots` passes 3/3 twice in a row; keep the old and new kit-rest PNGs at `.superpowers/sdd/2026-12-02-packaging/kit-before.png` / `kit-after.png` for the owner's review page. `npm run check` PASS.
- [ ] **Step 5:** commit `test(look): pin the app version in kit snapshots` (re-baseline in the same commit).

### Task 4: AppImage sandbox fallback (Decision B) and package verification

**Files:**
- Create: `scripts/package/verify.mjs`, `apps/desktop/src/ui/extensions/sandbox-status/` (status item, **UI**). No custom launcher: the 1.0.3 toolset's AppRun does the detection (see Amendments).
- Test: `scripts/test/package-verify.test.ts`, `apps/desktop/test/contract/sandbox-status.contract.test.ts`

**UI:** implementer and reviewer load `design-skills:interaction-design`, `frontend-design:frontend-design`, `design-skills:accessibility-audit`, `design-skills:ux-writing` first. Kit Badge only (warning tone), reserved slot (no shift when it appears), words only in tooltip + accessible label: "Sandbox off. Install the .deb for full protection." No side stripes.

**Interfaces:**
- Produces: `verify(dir: string): Promise<string[]>` returns problems (empty = ok): each expected artifact exists and is > 50 MB; the Windows package (extracted with electron-builder's bundled 7za) contains `resources/app.asar.unpacked/node_modules/@esbuild/win32-x64/esbuild.exe` and `app.asar` contains `dist/main.cjs`; the AppImage (`--appimage-extract`) contains the linux-x64 esbuild and no win32 one, and its `AppRun` contains the `unshare -Ur true` check guarding `--no-sandbox`; no `test-*.cjs` anywhere.
- Produces: main exposes `sandboxDisabled: boolean` (true when started with `--no-sandbox`) to the status item through the existing extension API (no API surface change unless needed; if it is, run `npm run api:snapshot` and bump `KINETIC_API_VERSION`).

- [ ] **Step 1: failing tests:** verify returns a problem for a fake Windows tree holding the linux esbuild; returns `[]` for a correct fake tree. Contract test: the status item renders nothing when `sandboxDisabled` is false and a warning badge with that label when true.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. `sandboxDisabled = app.commandLine.hasSwitch("no-sandbox")`. Badge click opens `https://github.com/cascadingdynamo/kinetic/blob/main/docs/guide/packaging.md#ubuntu-based` through the app's existing open-external path.
- [ ] **Step 4:** tests PASS; `node scripts/package/verify.mjs apps/desktop/release/out` → no problems; `npm run check` PASS; kit snapshot unchanged.
- [ ] **Step 5:** commit `feat(packaging): AppImage starts on Ubuntu 24.04 and says when the sandbox is off`.

### Task 5: Release workflow: draft → upload → smoke → publish

**Files:**
- Modify: `.github/workflows/release.yml`
- Create: `scripts/package/smoke.sh` (runs inside the smoke jobs), `scripts/test/release-workflow.test.ts`

Jobs (all `if` the version is not `none` and the release does not exist yet):
1. `draft` (ubuntu-latest): compute version, notes (git-cliff as today). If a **draft** release `v$V` already exists (a failed earlier run), delete it, and delete tag `v$V` if it exists and no published release uses it. Then `gh release create v$V --draft --target $GITHUB_SHA --title v$V --notes-file notes.md`. **No `git tag`/push.** Outputs `version`.
2. `package` (ubuntu-24.04, needs draft): install wine from apt (with the i386 architecture if the NSIS step needs 32-bit wine), `npm ci`, `npm run package`, `node scripts/package/verify.mjs`, `gh release upload v$V <3 files> --clobber`.
3. `smoke` (matrix ubuntu-22.04, ubuntu-24.04; needs package; **does not change the AppArmor sysctl**): download assets from the draft, `sudo apt-get install ./kinetic_*.deb`, then `scripts/package/smoke.sh` for the installed `kinetic` and for the AppImage: `xvfb-run` with `KINETIC_SMOKE=1` → ok line; `kinetic render` on `apps/desktop/test/fixtures/ok` copied to `$RUNNER_TEMP/Ünï cödé proj` → exit 0 and an MP4 > 0 bytes. It asserts the `.deb` reports `"sandbox":true` on both, and the AppImage `"sandbox":true` on 22.04 and `"sandbox":false` on 24.04.
4. `publish` (needs smoke): `gh release edit v$V --draft=false --latest`.
5. `workflow_dispatch` dry run: runs only the `package-dry-run` job (read-only token; build + verify, uploads the files as a workflow artifact, no release). The controller runs it **once** before the PR is opened, to prove wine and the Windows build on the real runner.

- [ ] **Step 1: failing test** `release-workflow.test.ts` (parses the YAML): job order `draft → package → smoke → publish`; no step in any job runs `git tag` or `git push`; the draft job deletes an existing draft before creating one; on `workflow_dispatch` only `package` runs and nothing touches releases; smoke matrix is exactly `[ubuntu-22.04, ubuntu-24.04]`; no smoke step mentions `apparmor_restrict_unprivileged_userns`; `ci.yml` and `release-preview.yml` are unchanged in triggers (PR CI never packages).
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** test PASS; `bash -n scripts/package/smoke.sh`; run `smoke.sh` locally against the Deck AppImage (expects `"sandbox":true` on Arch-based); `npm run check` PASS.
- [ ] **Step 5:** commit `ci(release): publish Windows and Linux packages through a smoke-tested draft`.

### Task 6: Docs, ADR, follow-ups

**Files:**
- Create: `docs/guide/packaging.md` (install per OS: Windows SmartScreen step; Ubuntu-based: `.deb` recommended, AppImage works, sandbox badge meaning; Arch-based and others: AppImage; how to build locally; how a release is made), `docs/decisions/0008-packaging-and-release.md` (decisions A–C, draft-first ordering and *why*: immutability → nothing after publish; smoke before publish → no tag on failure)
- Modify: `docs/doc-map.json` (new `packaging` area: `scripts/package/**`, `apps/desktop/electron-builder.config.cjs`, `.github/workflows/release.yml`), `README.md` (Install section → link), `docs/README.md`, spec §5 status line, `CLAUDE.md` Commands (`npm run package`)

- [ ] **Step 1:** write the docs; `npm run docs:check` PASS.
- [ ] **Step 2:** open `idea` issue "Code signing for Windows (and later Linux repos)" with its dependency chain (needs a certificate; only matters once others download releases; SmartScreen reputation).
- [ ] **Step 3:** commit `docs(packaging): install guide, ADR 0008`.

### Final: whole-branch review
- [ ] `npm run check` passes; `/code-review` on the branch; security pass on: `stage.mjs` (npm install in a temp dir, no shell interpolation of paths), the AppImage launcher (only `--no-sandbox` in the one detected case), `smoke.sh` (quoted paths), workflow permissions (`contents: write` only where releases are touched; no untrusted input in `run:`).
- [ ] PR body: no open issue covers packaging, so no `Closes`; list decisions A–C and link ADR 0008. Release-time jobs can't run on the PR; the owner approves the first real release run knowing smoke is the proof for Ubuntu.
