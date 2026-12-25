# Installing Kinetic, and how packages are made

Every Kinetic release comes for Windows and Linux (64-bit Intel or AMD only) and for Macs with Apple silicon. Get the files from the [Releases page](https://github.com/cascadingdynamo/kinetic/releases): open the newest release and look under **Assets**.

| Your computer | Download | |
|---|---|---|
| Windows | `Kinetic-<version>-windows-x64-setup.exe` | [Windows](#windows) |
| Mac with Apple silicon (M1 or later) | `Kinetic-<version>-mac-arm64.dmg` | [macOS](#macos) |
| Ubuntu-based Linux (Ubuntu, Linux Mint, Pop!_OS...) | `kinetic_<version>_amd64.deb` | [Ubuntu-based](#ubuntu-based) |
| Arch-based and other Linux (Manjaro, EndeavourOS, Fedora, a Steam Deck...) | `Kinetic-<version>-linux-x64.AppImage` | [Arch-based and other distros](#arch-based-and-other-distros) |

<!-- docs-check: ignore-next-line -->
Every package carries Kinetic's licence (`LICENSE`, GPL-3.0-or-later) and `THIRD_PARTY_NOTICES.md`, next to Electron's `LICENSE.electron.txt` and `LICENSES.chromium.html`. All four sit in the folder that holds the Kinetic program:

| Package | Folder |
|---|---|
| Windows installer | the install folder, next to `Kinetic.exe` (by default `%LOCALAPPDATA%\Programs\Kinetic`) |
| Mac app | Kinetic.app/Contents/Resources (a file loose in `Contents` would break the signature) |
| `.deb` | /opt/Kinetic |
| AppImage | its top level, next to `AppRun` (`./Kinetic-<version>-linux-x64.AppImage --appimage-extract LICENSE` copies one out into `squashfs-root`) |

Your settings and recent projects live outside the app (`%APPDATA%\Kinetic` on Windows, `~/.config/Kinetic` on Linux, `~/Library/Application Support/Kinetic` on macOS), so they stay when you update or reinstall.

## macOS
The Mac app is for Macs with Apple silicon (M1 or later) and macOS 13 or later. There is no file for Intel Macs; on one, [build it yourself](#build-the-packages-yourself).

1. Download `Kinetic-<version>-mac-arm64.dmg` and double-click it.
2. Drag **Kinetic** onto the **Applications** folder next to it. Then eject the disk image.
3. Open Kinetic from Applications. macOS blocks it the first time: Kinetic isn't signed with an Apple certificate or checked by Apple ("notarized"), so macOS can't tell who made it. Close the message with **Done**, not **Move to Trash**.
4. Choose **Apple menu > System Settings**, click **Privacy & Security**, scroll down to **Security** and click **Open Anyway**. The button is there for about an hour after you tried to open the app.
5. Confirm, and enter your login password if asked. From then on Kinetic opens like any other app.

Apple's own pages: [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/mh40616/mac) and [Safely open apps on your Mac](https://support.apple.com/102445).

To update, quit Kinetic, download the newer file and do the same again, replacing the old app; macOS may ask again, as it can't tell that both come from the same maker. That is also so if you [downloaded it in Kinetic](settings.md#automatic-update-checks): Kinetic has checked that the file is the published release, and marks it as downloaded from the internet, as a browser does, so that macOS still does its own check. If macOS blocks the app, follow steps 3 to 5 again. To remove Kinetic, drag it from Applications to the Trash.

**No Mac file on the newest release?** It is added some time after the release comes out, and GitHub sometimes has no Mac free to build it. [Add the Mac file again](#the-mac-file) says what to do then.

## Windows
1. Double-click `Kinetic-<version>-windows-x64-setup.exe`. If Edge or Chrome first says the file "isn't commonly downloaded", open the download's **...** menu and choose **Keep** (Edge may hide it under **Show more**).
2. Windows may show a blue box: "Windows protected your PC". Kinetic isn't signed with a paid certificate yet, so Windows doesn't recognise it. Click **More info**, then **Run anyway**.
3. When the installer asks who to install for, keep **Only for me** (already selected). It installs into your own user folder, so Windows doesn't ask for an administrator password. ("Anyone who uses this computer" also works, but asks for one.)
4. Choose a folder or keep the suggested one, then finish. Kinetic appears in the Start menu and on the desktop.

To update, run the newer setup file; it replaces the old version. The blue box may appear again, also if you [downloaded it in Kinetic](settings.md#automatic-update-checks): Kinetic has checked that the file is the published release, and marks it as downloaded from the internet, as a browser does, so that Windows still does its own check. Follow step 2 again. To remove Kinetic, open **Settings > Apps > Installed apps** (Windows 11) or **Settings > Apps > Apps & features** (Windows 10), find Kinetic and choose **Uninstall**.

## Ubuntu-based
Use the `.deb` file. It's the recommended way on Ubuntu 22.04, 24.04 and the distros built on them.

1. Double-click `kinetic_<version>_amd64.deb`. Your software app opens (App Center on Ubuntu 24.04, Ubuntu Software on 22.04).
2. Click **Install** and enter your password when asked.
3. Kinetic appears in your app menu.

If the software app doesn't open the file, this terminal command does the same thing (run it in the folder with the download):

```bash
sudo apt install ./kinetic_*_amd64.deb
```

To update, install the newer `.deb` the same way. To remove it, uninstall Kinetic from the software app, or run `sudo apt remove kinetic`.

**Why the `.deb` and not the AppImage?** Kinetic, like other apps built on Chromium (the engine inside Google Chrome), runs its windows inside a *sandbox*: a safety wall that limits what a window can do to the rest of your computer. Ubuntu 24.04 blocks the system feature that this sandbox needs, unless an app comes with a permission file (an *AppArmor profile*). The `.deb` installs that file, so the sandbox stays on.

The AppImage also runs on Ubuntu, but on 24.04 it has to start with the sandbox **off**. When that happens, the status bar shows a shield with an exclamation mark. Hover it to read "Sandbox off", or click it to come back to this page. Kinetic still works; it's just less protected. To turn the sandbox back on, remove the AppImage and install the `.deb` instead. On Ubuntu 22.04 the AppImage keeps its sandbox on.

## Arch-based and other distros
Use the AppImage. An AppImage is the whole app in one file: there's nothing to install, and you can keep it anywhere (a folder like `~/Applications` works well).

1. Allow the file to run: right-click it, open **Properties**, and turn on **Allow executing file as program** (GNOME) or **Is executable** (KDE, on the Permissions tab).
2. Double-click it to start Kinetic.

If the status bar shows a shield with an exclamation mark, your system blocks the sandbox (a hardened kernel, for example). Kinetic still works; the tooltip's advice to install the `.deb` applies only to Ubuntu-based systems.

An AppImage doesn't add itself to your app menu. The easiest way to add it is **Gear Lever**: install it from your software store (Discover, GNOME Software, or Flathub), open it, and drag the AppImage onto it. Gear Lever also helps with updates.

Without Gear Lever, you can add a menu entry yourself:

1. Rename the download to `Kinetic.AppImage` (or use its full name in `Exec` below).
2. For the icon, take the logo out of the AppImage: in a terminal in its folder, run `./Kinetic.AppImage --appimage-extract usr/share/icons/hicolor/1024x1024/apps/kinetic.png`, then move `kinetic.png` from the new `squashfs-root` folder next to the AppImage and delete `squashfs-root`.
3. Save this as `~/.local/share/applications/kinetic.desktop`, with `Exec` and `Icon` pointing to where you keep the files. `StartupWMClass=kinetic` lets the taskbar show the Kinetic icon for the running window.

```ini
[Desktop Entry]
Type=Application
Name=Kinetic
Exec=/home/you/Applications/Kinetic.AppImage
Icon=/home/you/Applications/kinetic.png
StartupWMClass=kinetic
Categories=AudioVideo;
```

To update, replace the file with the newer one (keep the same name, and a menu entry keeps working). To remove Kinetic, delete the file.

If double-clicking does nothing, the AppImage may be missing `fusermount`, which almost every desktop already has. Install your distro's `fuse3` package, or start it with `--appimage-extract-and-run`.

## Build the packages yourself
<!-- docs-check: ignore-next-line -->
`npm run package` builds all three files into `apps/desktop/release/out/`. It first deletes the previous build's packages, `latest*.yml` files and unpacked folders there (nothing else), so an old version never sits next to the new one. It clears only the platforms it builds: `-- --linux` (or a run without wine, which skips Windows) keeps an earlier Windows installer, and `-- --win` keeps the Linux packages. It also clears electron-builder's `builder-debug.yml` log. A kept file may be an older version, which `verify.mjs` then reports. Add `-- --linux` or `-- --win` to build only one platform. On a Mac it builds the Mac app only, for the Mac's own chip (Apple silicon or Intel): `Kinetic.app` in the mac-arm64 folder there (mac on Intel) and the disk image beside it. An app you built yourself opens without the block above. `-- --mac` anywhere else stops with an error, as the app is signed and packed with macOS's own tools. `verify.mjs` knows only the Windows and Linux packages; `bash scripts/package/smoke-mac.sh apps/desktop/release/out` checks the Apple silicon one.

**Versions** follow [the build-version rule](../VERSIONING.md#build-versions): a package you build is `<next>-<N>`, where `<next>` is what `npm run version:next` prints and `N` a plain number. Locally `N` is 0, so with v0.5.0 the latest tag and a `feat` commit since, `npm run package` makes `Kinetic-0.6.0-0-linux-x64.AppImage`. `-- --run 7` picks another number; `-- --version 0.6.0-7` is checked against the rule, never just taken. Give one of the two, not both (they would both choose the number). Only the release workflow's `package` job (which runs after CI passes on `main`) and the [Mac workflow](#the-mac-file) pass `--release` for the plain `0.6.0`; anywhere else `--release` stops with an error. After building, `npm run package` checks the new files' versions and fails if one doesn't fit.

- Windows packages build on Linux too, but electron-builder needs `wine` on PATH to make the uninstaller. Without wine, a plain `npm run package` skips the Windows build with a one-line note and still builds Linux; `-- --win` stops with an error instead of building nothing.
- Windows wants four numbers in a file version, each at most 65535 (a larger one stops the Windows build), so for `0.6.0-42` the Windows build stamps `0.6.0.42` into `Kinetic.exe` and the installer's file version (a release gets `0.6.0.0`); the full `0.6.0-42` stays in the file names, the installer's product version, the uninstall entry and the app. The `.deb` states `0.6.0~42`: Debian's `~` sorts before the release, so installing the release `0.6.0` over a build counts as an upgrade.
- A package build runs React's production build: the stager (`scripts/package/stage.mjs`, which `npm run package` runs and which also runs on its own) builds the app with `KINETIC_PACKAGE_BUILD=1`, and `apps/desktop/build-defines.mjs` then defines `process.env.NODE_ENV` as `production` for the browser bundles (UI, render host page, render worker). Without it esbuild picks `development` for an unminified browser bundle, and the packaged UI shipped React's development build (issue #40). Dev and test builds stay `development`, so React's warnings keep helping the tests. The package build stays in the desktop app's dist folder afterwards; `apps/desktop/build.mjs` records its mode in build-mode.json there (left out of the package, as is an integration run's claim file `.in-use-<pid>.json`: `shipsFromDist` in `scripts/package/stage.mjs`), so the next run of the dev launcher or the `kinetic` CLI sees the mismatch and rebuilds for development (issue #75). The bundles are not minified, packaged ones included: crash reports carry the raw `Error.stack` of the UI, which Chromium does not map through the source map, so readable names and lines are worth more than the size.
- A package build is also lenient about UI text (`strictStrings` in `apps/desktop/build-defines.mjs`, recorded in build-mode.json too): the app it builds shows a message with a missing value as its placeholder instead of failing (dev and test builds fail loudly; see [strings](strings.md)).
- How it works: `scripts/package/stage.mjs` puts the built app into a small staging folder together with esbuild-wasm (Kinetic bundles project components with it at run time; it is the same on every platform, and there is no native esbuild binary in a package). Everything stays in the app's archive: main reads `esbuild.wasm` and starts the bundler (bundler-worker.cjs, beside main.cjs) as a process of Kinetic's own executable in Node mode, which loads it from the archive (so the RunAsNode fuse must stay on) ([ADR 0019](../decisions/0019-bundler-project-boundary.md)). Then electron-builder packs it using `apps/desktop/electron-builder.config.cjs`. The stager deletes what it wrote there before (only those names, never the folder or anything else), so it accepts only a folder that is safe to reuse: in the repo, a folder inside the gitignored `release` build folder of `apps/desktop`, other than the build output itself; elsewhere, a folder that doesn't exist yet, is empty, or holds an earlier stage (marked by the `.kinetic-stage` file the stager writes, which stays out of the package). A folder holding any file the stager didn't write is refused, and it checks again right before deleting, after the app build. It compares real paths, so a link can't route around this, and it never takes your home or temp folder, or a folder holding them or the repo. Run on its own (`node scripts/package/stage.mjs`), it takes the version flags of `npm run package` (`--run`, `--version`, `--release`) and checks them the same way, and it refuses a flag it doesn't know (`--target`, `--out` and those three are all it takes) or one given without a value.
- One app id, so taskbars show the Kinetic icon: `apps/desktop/src/main/app-identity.ts` sets the Windows AppUserModelID to the installer's `appId` (a pinned shortcut and the running window share one button) and the Linux app id (the Wayland app_id and X11 WM_CLASS): `kinetic` in a packaged build, `kinetic-dev` in an unpackaged run (the dev launcher, `npm run desktop:dev`, the tests). Each id is also the file name of its `.desktop` entry (kinetic.desktop, the dev launcher's kinetic-dev.desktop), which says the same `StartupWMClass`: KDE's Wayland title bar finds a window's icon only through the entry of that file name, and a dev run never takes over an installed package's entry.
- `node scripts/package/verify.mjs apps/desktop/release/out --kind build` checks the output (`--kind release` in the release job): every package's file name and the `version:` in `latest*.yml` fit the build-version rule and agree, every file is there, each package's archive holds esbuild.wasm and the bundler's worker and no native esbuild, the sound encoder and the notices are the expected ones, the AppImage only turns the sandbox off where the OS blocks it, the Linux packages' `.desktop` entry carries the app id (`StartupWMClass=kinetic`) and icon, the `.deb` control file says `Version: X.Y.Z~N` for build `X.Y.Z-N` (`X.Y.Z` for a release) and `License: GPL-3.0-or-later`, every package (and the `win-unpacked` / `linux-unpacked` folders) has the four licence files next to the executable, no test files, TypeScript build cache (`.tsbuildinfo`) or test-run claim on dist (`.in-use-<pid>.json`, written by an integration run; see the [parallel work guide](parallel-work.md)) slipped in, and the packaged UI bundle is not React's development build (it holds none of React's dev-only text).
- The licence files: `LICENSE` and `THIRD_PARTY_NOTICES.md` from the repo root go in through electron-builder's `extraFiles`, so they land next to the executable, beside the two licence files that Electron brings.
- `bash scripts/package/smoke.sh --sandbox true -- <launcher>` starts a built package, checks that it opens and opens Settings in its own window (see `KINETIC_SMOKE` in the [diagnostics guide](diagnostics.md)) and renders a test project to MP4. If the package ships a language besides English (its smoke line lists `languages`), it starts the package again for each of them, with a profile set to it and `KINETIC_SMOKE_KEYS` naming up to 5 of the file's keys that have plain text (any keys, so a file of differences only, like en-GB, is checked too), and compares the line's `texts` (what the window shows for those keys) with the repo's file: the language file was read from inside the package. Then `scripts/package/smoke-mcp.mjs` uses the package's [MCP server](mcp.md) as an AI app does: it starts exactly what `kinetic mcp . --config` prints, with only the few variables an AI app passes on and the setup's own, in a project folder with spaces and non-ASCII letters; it reads the project, changes it, looks in project.json for the change, and closes the input. The server must then end by itself with exit code 0, and nothing but the protocol may have been on its standard output. A process it leaves behind is noticed only while it holds that output open. On Windows, Electron's helper processes may not. A detached one is not looked for. On Linux it also starts it with a screen that is gone, as after a new login: it must say how to make a new setup. After the export, even a passing one, it prints the last lines of each launch's output. When a step fails it prints those too, plus every crash report and the end of every session log the app wrote into that run's fresh profiles. It needs `jq`, `node`, and `xvfb-run` or a running desktop session. On a Mac, `scripts/package/smoke-mac.sh` runs it.
- The Windows package has no `kinetic` command. A `kinetic.cmd` beside `Kinetic.exe` was tried by hand and worked, but isn't shipped: the folder isn't on PATH, so it would be typed in full just the same, and piping the output already works ([the guide](mcp.md#connect-claude-code)).
- `npm run package:icons` re-renders `apps/desktop/assets/icon.png` from `apps/desktop/assets/icon.svg`.

## How a release is made
A merge into `main` releases automatically (`.github/workflows/release.yml`), but only after CI has passed on that exact commit. The release doesn't start on the merge itself: it waits for the CI run on `main` to finish, and starts only if that run succeeded. If CI fails, nothing is drafted, built or published; fix the problem and merge again (or re-run the failed CI jobs: a green re-run starts the release). The release builds the commit CI tested, not whatever `main` points at by then. If a newer commit has reached `main` in the meantime, the older one is skipped and the newer commit's own CI run decides. Versions come from the commit labels; see [VERSIONING.md](../VERSIONING.md).

1. **Draft:** the workflow works out the version and creates a *draft* release with the changelog. A draft is invisible to the public, and GitHub doesn't create the version tag yet.
2. **Package:** one Ubuntu machine first leaves out the same unpublished tags the draft did (`scripts/package/release-tags.sh`, shared by both jobs; it stops if GitHub's release list can't be read, or if more than 5 tags in a row have no published release), then builds all three files (with wine for Windows) as a release (plain version, checked against `npm run version:next`), runs `scripts/package/verify.mjs --kind release`, makes the archive with [the sound encoder's source](#the-sound-encoders-source), and uploads them to the draft (`.github/actions/build-packages/`). This is the only job that builds a release.
3. **Smoke test:** on fresh Ubuntu 22.04 and 24.04 machines it installs the `.deb`, starts it, renders a project, reads and changes one through its MCP server, and does the same with the AppImage (`.github/actions/smoke-packages/`, which runs `scripts/package/smoke.sh`). It also checks the sandbox: on for the `.deb` everywhere, on for the AppImage on 22.04, off on 24.04. On a Windows machine it installs the Windows installer silently for the current user and starts it (`.github/actions/smoke-windows/`, which runs `scripts/package/smoke-windows.ps1`): the sandbox on, and Settings opened in its own window. It uses the MCP server there too, once as installed and once from a copy in a folder with spaces and non-ASCII letters: on Windows the setup starts a go-between inside Kinetic, which needs Electron's Node mode (the RunAsNode fuse) and its place in app.asar. Every start, on both systems, must open Settings' window and see it drawn (`settingsWindow` in the smoke line).
4. **Publish** checks the package bytes against the build and every smoke job, downloads the source archive from the draft and checks it, adds the [attested manifest](#update-files), checks the draft and its files again, then publishes that draft by ID. GitHub creates the tag now.
5. **Mac file:** the release starts a second workflow, which adds the Mac app ([below](#the-mac-file)). The release is done by then and doesn't wait for it.

If anything fails, the draft stays unpublished and no tag exists. Fix the problem and merge again: the same version is worked out again, and the old draft is replaced.

**Dry run:** to test the build on GitHub without releasing anything, open the repo's **Actions** tab, pick **Release** and click **Run workflow**. Only the `package-dry-run`, `smoke-dry-run` and `smoke-windows-dry-run` jobs run. They build and verify the files, keep them for 3 days as a download named `kinetic-packages`, and smoke-test the `.deb` and AppImage on both Ubuntu versions, 22.04 and 24.04, exactly as a release does: `smoke-dry-run` uses the same smoke action as the release's `smoke` job, on the packages from the download. The Windows installer is smoke-tested on Windows too (`smoke-windows-dry-run`), as a release's is. Its packages are builds numbered by the run: the 42nd run with `0.6.0` next makes `Kinetic-0.6.0-42-windows-x64-setup.exe`. It uses Actions minutes, so run it only when the packaging itself changed.

### The sound encoder's source
Every package has the worker file of `@mediabunny/aac-encoder` in its archive (named in `AAC_ADD_ON` in `apps/desktop/build-defines.mjs`), exactly as published. It contains FFmpeg's AAC encoder (LGPL-2.1-or-later). [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) has the notice, the licence texts and how to replace it. Parts of Emscripten's runtime and of musl, its C library, are in the file too. The npm package lacks their texts, so the notices have them from Emscripten's repository at the version that Mediabunny's build notes name (`emscripten` in `AAC_ENCODER`, with their checksums).

The licence also asks for the source it was built from, so every release has `Kinetic-<version>-aac-encoder-source.tar.gz` (about 21 MB): all of FFmpeg and Mediabunny at the commits that file was built from, and the build steps. `scripts/package/aac-source.mjs` holds both commits and all checksums (`AAC_ENCODER`):

- **Making it:** the package job fetches both commits from their official GitHub repositories, compares git's own hash of all their files, and packs them. Left out are Mediabunny's tests (about 80 code files and their media), its development pages and its website's media: the build uses none of them, and the hash still covers their place. A fetch gets 3 minutes and three tries, with pauses of 20 and 60 seconds. The dry run makes and checks the archive too, but doesn't keep it.
- **What stops a release:** `scripts/package/verify.mjs` refuses a package whose encoder isn't byte for byte the pinned version's, or whose notices aren't the repo's or lack one of Emscripten's texts (on a Mac `scripts/package/smoke-mac.sh` does, and the Mac workflow adds no app to a release that should have the archive and doesn't). The publish job refuses a draft without the archive, and one whose archive has a changed, missing or extra file or other build steps.
- **What ties source and file together:** Mediabunny's own build notes, in the archive, name the FFmpeg commit and the checksum of the WebAssembly they give. A unit test takes the WebAssembly out of the packaged file and compares it. Nobody has built the source again to compare the bytes: that needs Emscripten.
- **A new version of the add-on** fails the unit tests until every value in `AAC_ENCODER` is its own. Pin it together with `mediabunny`.
- **If one of the two repositories can't be reached**, the package job fails, names it, and no release goes out. Re-run the failed jobs later.
- **If one is gone for good:** the archive of any earlier release with the same `AAC_ENCODER` has the same source: point the two `url`s at a copy made from it, with the same commits.

### The Mac file
GitHub has few Macs: a job can wait an hour and then be dropped. So the Mac app has a workflow of its own (`.github/workflows/release-mac.yml`, **Release Mac app**), and the release neither waits for it nor fails with it.

1. **Build** (`scripts/package/build-mac.sh`), on an Apple silicon Mac: it checks out the release's tag and builds the disk image with exactly that version.
2. **Smoke test** (`scripts/package/smoke-mac.sh`), on the same Mac: it copies the app out of the disk image, checks its version, signature, licence files, Example template and starter fonts (each with its licence), starts it, opens Settings, renders a project and uses the MCP server, as on Linux.
3. **Upload** rechecks the tagged commit and the smoke-tested bytes on Linux. `scripts/package/upload-mac.sh` adds a missing DMG. The workflow checks GitHub's copy before attesting the Mac manifest. It never overwrites a published file.
4. **Report** opens an issue if the build, upload or attestation fails. It links the run, names the tag and is assigned to the repo's owner. A failed rerun opens one too, even if an earlier Mac file is still there. If the release couldn't even start this workflow, its own run shows a warning.

**Add the Mac file again:** if a release has no Mac file, start this workflow by hand. Running the whole **Release** workflow again doesn't help: it sees that the version is already out and stops. Open the **Actions** tab, pick **Release Mac app**, click **Run workflow**, keep the branch `main` and type the release's tag, such as `v1.2.3`. Or run `gh workflow run release-mac.yml -f tag=v1.2.3`. Then close the issue.

- The build and smoke test scripts come from the release's tag. So this works only for releases whose tag contains `scripts/package/build-mac.sh`, and a bug in those scripts can't be fixed for a release that is already out; the next release gets the fix.
- If the upload failed after the DMG appeared, rerun the failed job while the original workflow artifact is available. It can finish a missing proof for those exact bytes. A different DMG or an existing verification bundle stops the upload. Check the published files before retrying.
- If the build says the version doesn't fit or there is nothing to release, look for a version tag without a published release, on an older commit or on the release's own commit. It makes the version come out wrong: delete it, then start the build again.

**Dry run:** the same with the tag left empty. It builds a numbered build from the branch you pick, smoke-tests it and keeps it for 3 days as a download named `kinetic-mac`. It never touches a release.

Why the release works this way: [decision 0008](../decisions/0008-packaging-and-release.md).

## Update files

Each [update manifest](../superpowers/specs/2026-12-18-verified-updates.md) records the stable tag, tested commit and each package's exact name, platform, architecture, byte count and SHA-256. The corresponding Sigstore bundle covers the bytes of the manifest.

| Workflow on `main` | Manifest | Verification bundle | Packages |
|---|---|---|---|
| [release.yml](../../.github/workflows/release.yml) | Kinetic-release.json | Kinetic-release.sigstore.json | Windows x64 installer, Linux x64 AppImage and `.deb` |
| [release-mac.yml](../../.github/workflows/release-mac.yml) | Kinetic-mac.json | Kinetic-mac.sigstore.json | Apple silicon DMG |

`scripts/package/release-manifest.mjs` compares each build with its smoke observations. Both Ubuntu runs must match both Linux files. Windows must match the installer. `scripts/package/release-evidence.mjs` checks GitHub's asset sizes and SHA-256 digests against those observations. The primary manifest records `workflow_run.head_sha`, the commit CI tested. Only the publish and tagged Mac upload jobs can [attest](https://github.com/actions/attest/blob/v4.2.2/README.md). Those two jobs pin every action they use to a commit. Dry runs compare the numbered files without creating release proofs.

The Mac helper comes from the workflow revision so releases that predate it can still receive a missing DMG. A Mac offer requires both proofs for the same tag and commit, including the primary proof that older releases lack. The editor checks for a verified newer release once a day and on request, and shows a badge. When the user chooses Download, it saves the package for that install in Downloads and checks it against the manifest; it never opens or installs it ([settings](settings.md#automatic-update-checks)).

<!-- docs-check: ignore-next-line -->
Each release also carries `latest.yml` (for Windows) and `latest-linux.yml` (for the AppImage). They name the newest version and its file, size and checksum. Nothing reads them yet: they are there so a future built-in updater ([issue #27](https://github.com/cascadingdynamo/kinetic/issues/27)) can update from every release made from now on.
