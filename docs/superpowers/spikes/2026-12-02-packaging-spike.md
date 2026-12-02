# Packaging spike: electron-builder 26.18.1 behaviour

Date: 2026-12-01. Machine: Arch-based Linux (Steam Deck), no wine, no dpkg, `ar` present.
Scratch project: a temporary folder outside the repo (hello-world app, `electron@45.5.0`, `electron-builder@26.18.1`, config in `eb.yml`). Nothing was installed into the repo.
Config used: `toolsets: {appimage: "1.0.3"}`, `files: [main.js, package.json]`, a 512 px `build/icon.png`.
Note: without `files`, electron-builder packed the output `dist/` folder into the next build (1.7 GB). Real config must exclude the output dir (the app lives under `apps/desktop`, so keep `directories.output` outside the packaged `files`).

## Verdict summary

| Step | Verdict |
|---|---|
| 1. Static AppImage runtime | matches plan, with one exact key: `toolsets.appimage: "1.0.3"` (default `0.0.0` is the legacy runtime) |
| 2. NSIS on Linux without wine | contradicts plan: icon and version resources need no wine, but the NSIS uninstaller step runs the installer under wine and fails without it |
| 3. `.deb` AppArmor profile | matches plan (partly): a profile is installed by the default `postinst`, but it is a bare `flags=(unconfined)` + `userns` profile; our `afterInstall` replaces the whole script, so it must re-include everything |
| 4. `.deb` build here | contradicts plan: the `.deb` builds fine locally (fpm is bundled and `ar` exists), so no CI-only carve-out is needed on this machine |
| 5. Draft release + `--target` creates no tag | unconfirmed: GitHub docs do not state it; needs a throwaway-repo test or a fallback |

## Step 1: static AppImage runtime

Option, from `node_modules/app-builder-lib/scheme.json` (`ToolsetConfig.appimage`):

```
enum "0.0.0" | "1.0.2" | "1.0.3", default "0.0.0"
0.0.0 - legacy toolset (appimage)
1.0.2 - Runtime 20251108
1.0.3 - Runtime 20251108 (Resolves GH issue #9598)
```

Build: `npx electron-builder --linux AppImage -c eb.yml` (log: `downloaded label=appimage-tools-runtime-20251108.tar.gz`).

```
$ file "dist/Hello Spike-1.2.3.AppImage"
ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), static-pie linked, ... stripped
$ readelf -d ...      # no NEEDED entries at all (only INIT/FINI/RELA/FLAGS BIND_NOW)
$ readelf -l ... | grep -i interp     # (empty: no dynamic interpreter)
$ strings new.AppImage | grep -c "libfuse.so.2"       -> 0
$ ./new.AppImage --appimage-version
AppImage runtime version: https://github.com/AppImage/type2-runtime/commit/dd6cebe
```

Same app with the default legacy toolset (`0.0.0`):

```
ELF 64-bit LSB executable ... dynamically linked, interpreter /lib64/ld-linux-x86-64.so.2
NEEDED: libdl.so.2 libpthread.so.0 libz.so.1 libc.so.6
strings | grep -c "libfuse.so.2"  -> 6   (the legacy runtime dlopen()s libfuse.so.2)
```

Caveats: the static runtime still needs a `fusermount` binary on PATH to mount (strings: `Error: No suitable fusermount binary found on the $PATH`, `FUSERMOUNT_PROG`). That ships with fuse3 on current distros; `APPIMAGE_EXTRACT_AND_RUN=1` or `--appimage-extract-and-run` is the fallback (it launched Electron here). 1.0.2/1.0.3 are labelled "Betas" in the schema text.

## Step 2: NSIS for Windows on Linux, no wine

Command: `npx electron-builder --win nsis -c eb.yml`.

- Icon and version resources: done without wine. `winPackager.signAndEditResources` uses the in-process `util/resEdit.js` (comment: "Mirror rcedit"). The produced `win-unpacked/Hello Spike.exe` is a PE32+ GUI exe and contains UTF-16 `FileDescription`, `ProductName`, `ProductVersion`, `FileVersion`, `InternalName` and `1.2.3.0`; `.icon-ico/` was generated from the PNG.
- NSIS compile: native `makensis` (nsis-3.0.4.1 + nsis-resources-3.4.1 downloaded) produced `Hello Spike Setup 1.2.3.exe` (172 KB stub) and `hello-1.2.3-x64.nsis.7z`.
- Failure: `computeScriptAndSignUninstaller` (`targets/nsis/NsisTarget.js` ~line 483) builds an intermediate installer and then runs it with `WineVmManager` to make the uninstaller; on non-macOS it has no alternative path:

```
⨯ wine process failed ENOENT ... Exit code: ENOENT. spawn wine ENOENT
```

- Wine is therefore required for exactly one piece: generating the NSIS uninstaller (not for resources, not for signing in this test). With `signAndEditExecutable: false` the resource edit is skipped, but that does not remove the wine need.
- Bundled wine option: `toolsets.wine: "1.0.1"` (Wine 11 bundle, `wine-11.0-linux-x86_64.tar.xz`, downloaded to `~/.cache/electron-builder/wine@1.0.1`, 219 MB). On this machine it failed to start: `wine: failed to load .../lib/wine/x86_64-unix/ntdll.dll error c0000135` / `failed to start wineboot`. Root cause not investigated (could be this Deck or the bundle); do not rely on it locally. Other knobs: env `USE_SYSTEM_WINE=true` (use `wine` on PATH), `ELECTRON_BUILDER_WINE_TOOLSET_DIR`.
- CI's ubuntu runner: `wine` is not on the GitHub ubuntu runner images by default (not verified here, no network access to the image manifest). Task 6 should either `sudo apt-get install -y wine64` before building, or set `toolsets.wine: "1.0.1"` and verify in CI. A real Windows runner avoids all of this (on `win32` the installer is executed directly).

Later tasks should: treat the Windows NSIS build as CI-only (or native Windows); locally `npm run package` on this machine should build the unpacked Windows dir at most, and skip NSIS with a one-line note.

## Step 3: `.deb` and AppArmor

Source: `node_modules/app-builder-lib/templates/linux/{after-install.tpl,apparmor-profile.tpl,after-remove.tpl}` and `out/targets/FpmTarget.js` (copies the profile to `resources/apparmor-profile`; `deb.appArmorProfile` overrides the template).

Built deb `hello_1.2.3_amd64.deb`, extracted with `ar x` + `tar`:

```
data: ./opt/Hello Spike/resources/apparmor-profile   ./opt/Hello Spike/chrome-sandbox   ./usr/share/applications/hello.desktop
ctl/postinst line 39: if apparmor_status --enabled > /dev/null 2>&1; then ... cp -f profile /etc/apparmor.d/<exe> ... apparmor_parser --replace ...

# resources/apparmor-profile
abi <abi/4.0>,
include <tunables/global>
profile "hello" "/opt/Hello Spike/hello" flags=(unconfined) {
  userns,
  include if exists <local/hello>
}
```

Also in `postinst`: `chmod 4755 chrome-sandbox` only when user namespaces are unavailable, else `0755`. So the default deb does install an Ubuntu 24.04 profile (skipped when `apparmor_parser` does not support abi/4.0, i.e. 22.04). The `postrm` unloads and removes it.

Options in `DebOptions`: `afterInstall`, `afterRemove`, `appArmorProfile` (also `depends`, `recommends`, `maintainer`, `packageName`, `description`).
Gotchas for our config: the profile name and path derive from the executable name and `productName` (`/opt/<productName>/<executable>`); `description` is empty unless set (control showed a blank `Description:`); `Depends` lists libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libsecret-1-0. If we supply our own `afterInstall` it replaces `after-install.tpl` entirely, so prefer `appArmorProfile` (custom profile file) and leave `afterInstall` unset unless we need extra steps. Not verified: loading the profile on a real Ubuntu 24.04 (no such system here).

## Step 4: `.deb` on this machine

`npx electron-builder --linux deb -c eb.yml` succeeded: `dist/hello_1.2.3_amd64.deb` (101 MB). electron-builder downloads its own fpm (`fpm@2.1.4`, ruby 3.4.3, `fpm-1.17.0-ruby-3.4.3-linux-amd64.7z`), and the system `ar` is present (`/usr/bin/ar`); `dpkg`/`dpkg-deb` are not needed. `ar t` shows `debian-binary control.tar.xz data.tar.xz`. So a local `.deb` build works here and the "skip locally" fallback is unnecessary (requires network on first run to fetch fpm; in an offline or `ar`-less environment skip with a one-line note).

## Step 5: draft releases and tags (docs only)

Nothing was created on any repo. Findings:

- REST "Create a release": `target_commitish` = "Specifies the commitish value that determines where the Git tag is created from. Unused if the Git tag already exists." `draft` = "true to create a draft (unpublished) release". (https://docs.github.com/en/rest/releases/releases#create-a-release)
- `gh release create --target`: "Target branch or full commit SHA (default [main branch])"; `--draft`: "Save the release as a draft instead of publishing it"; `--verify-tag`: "Abort in case the git tag doesn't already exist in the remote repository"; "If a matching git tag does not yet exist, one will automatically get created from the latest state of the default branch. Use `--target` to point to a different branch or commit for the automatic tag creation." (https://cli.github.com/manual/gh_release_create)
- Neither page states that a draft creates no tag until published. Third-party reports (jdx/usage PRs #508/#510) describe drafts carrying `untagged-*` placeholder names, which is consistent with "no tag yet", but is not a primary source.
- Conclusion: Decision C is plausible but not confirmed by docs. Cheapest confirmation: one throwaway private repo test (`gh release create vX --draft --target <sha>` then `git ls-remote --tags`), not done here by instruction. Fallback if tags do appear: push no tag until publish by creating the release only at publish time, or delete the tag if a draft is discarded.

## Notes for Task 4: `--no-sandbox` only when AppArmor restricts user namespaces

With `toolsets.appimage: "1.0.3"`, electron-builder generates its own `AppRun` (`out/targets/appimage/appImageUtil.js`, `generateAppRunScript`). It already contains:

```
if [ $HAVE_NO_SANDBOX -eq 0 ] && ! unshare -Ur true 2>/dev/null ; then NO_SANDBOX=(--no-sandbox); fi
exec "$BIN" "${NO_SANDBOX[@]}" "${args[@]}"
```

and `AppImageTarget.js` drops the legacy default `executableArgs: ["--no-sandbox"]` for non-legacy toolsets. So on Ubuntu 24.04 with `apparmor_restrict_unprivileged_userns=1`, `unshare -Ur true` fails for an unconfined process and `--no-sandbox` is added automatically; elsewhere the sandbox stays on. This was only read, not run on Ubuntu 24.04 (this machine has no `/proc/sys/kernel/apparmor_restrict_unprivileged_userns`).

If we want the exact sysctl check instead of the `unshare` heuristic: AppRun cannot be templated (`AppImageOptions` has only artifactName, category, compression, description, desktop, executableArgs, license, mimeTypes, publish, synopsis; `executableArgs` only edits the `.desktop` Exec line). The hook is `afterPack` (top-level, runs before the AppImage stage): rename the Electron binary (e.g. `hello` to `hello.bin`) and write a shell wrapper under the original name, which AppRun runs via `BIN="$APPDIR/<ExecutableName>"`:

```
#!/bin/sh
d="$(dirname "$(readlink -f "$0")")"
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then set -- --no-sandbox "$@"; fi
exec "$d/hello.bin" "$@"
```

Do this only for the Linux AppImage target (check `context.electronPlatformName === 'linux'` and the targets), not the `.deb` (which has the AppArmor profile instead). Other hooks available: `beforePack`, `afterExtract`, `afterSign`, `afterAllArtifactBuild`, `beforeBuild`.
