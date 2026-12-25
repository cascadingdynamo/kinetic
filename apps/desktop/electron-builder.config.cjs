// The "${version}" artifact names are electron-builder macros, not mistakes: biome.json turns
// off noTemplateCurlyInString for this file and its test.
// electron-builder config for the release packages. `npm run package` stages the app folder
// (scripts/package/stage.mjs) and runs electron-builder with this file from the repo root.
// Why each key: docs/superpowers/spikes/2026-12-02-packaging-spike.md.

// Windows file versions are four numbers. For the Windows build `npm run package` sets
// KINETIC_WINDOWS_FILE_VERSION to X.Y.Z.N (0.6.0-42 -> 0.6.0.42, a release 0.6.0 -> 0.6.0.0;
// scripts/package/version.mjs). Kinetic.exe's file and product versions and the installer's
// file version become those four numbers; the full version (0.6.0-42) stays in the file names,
// the installer's product version and the uninstall entry. The Linux build leaves both unset
// (a build number would become the .deb's revision), so electron-builder uses the version as is.
const windowsFileVersion = process.env.KINETIC_WINDOWS_FILE_VERSION || "";

// Kinetic's licence and the third-party notices, next to the executable: the same folder as
// Electron's own LICENSE.electron.txt and LICENSES.chromium.html (verify.mjs checks all four).
// Paths are relative to the repo root, where `npm run package` runs electron-builder.
const LICENCES = [
  { from: "LICENSE", to: "LICENSE" },
  { from: "THIRD_PARTY_NOTICES.md", to: "THIRD_PARTY_NOTICES.md" },
];

module.exports = {
  ...(windowsFileVersion && {
    buildVersion: windowsFileVersion,
    buildNumber: windowsFileVersion.split(".")[3],
  }),
  // APP_ID in apps/desktop/src/main/app-identity.ts: the app sets the same id as its Windows
  // AppUserModelID (a unit test keeps the two equal).
  appId: "io.github.cascadingdynamo.kinetic",
  productName: "Kinetic",
  // The public GitHub handle, as in README.md and THIRD_PARTY_NOTICES.md.
  copyright: "Copyright (C) 2026 cascadingdynamo",
  directories: {
    app: "apps/desktop/release/app",
    // Outside the staged folder, or electron-builder would pack its own output.
    output: "apps/desktop/release/out",
  },
  // Everything staged except stage.mjs's marker file, which only matters to the next stage.
  files: ["**/*", "!.kinetic-stage"],
  // Nothing is unpacked: the component bundler is esbuild-wasm in a process of this executable in
  // Node mode, which loads its file from the archive; main reads esbuild.wasm and sends it (ADR 0019).
  asar: true,
  icon: "apps/desktop/assets/icon.png",
  // Folders the app copies from (resource templates, ADR 0013): `to` is the template's `path`
  // under `resources/`, `from` its DEV_RESOURCE_PATHS entry (apps/desktop/src/main/templates/
  // resource-dir.ts; a unit test keeps them equal). The filter leaves out what creating a project
  // skips anyway (make-resource.ts): the cache folder and project.json backups.
  extraResources: [
    {
      from: "examples/hello-short",
      to: "templates/example",
      filter: ["**/*", "!.kinetic/**", "!project.json.backup*"],
    },
    // the starter fonts and their licences (apps/desktop/src/shared/starter-fonts.ts); Inter
    // Bold is the Example's
    { from: "apps/desktop/assets/fonts", to: "fonts" },
  ],
  // The static AppImage runtime: no libfuse2 needed on the user's machine.
  toolsets: { appimage: "1.0.3" },
  linux: {
    target: ["AppImage", "deb"],
    extraFiles: LICENCES,
    category: "AudioVideo",
    // The deb's AppArmor profile and launcher are named after this.
    executableName: "kinetic",
    syncDesktopName: true,
    // WM_CLASS in app-identity.ts: the window's Wayland app_id / X11 WM_CLASS, so the taskbar
    // matches the running window to this entry and its icon. electron-builder would derive the
    // same from desktopName; written out so verify.mjs and the unit test have one fixed value.
    desktop: { entry: { StartupWMClass: "kinetic" } },
    // The .deb's Maintainer (and Vendor, which defaults to it). License and Homepage come from
    // the staged package.json (stage.mjs).
    maintainer: "cascadingdynamo <cascadingdynamo@users.noreply.github.com>",
    synopsis: "Code-first video editor",
    description: "Kinetic is a code-first, Remotion-like desktop video app.",
  },
  appImage: { artifactName: "Kinetic-${version}-linux-x64.AppImage" },
  deb: {
    artifactName: "kinetic_${version}_amd64.deb",
    // The default after-install template stays: it installs the AppArmor profile.
  },
  // Only so electron-builder writes latest.yml / latest-linux.yml (update metadata for a future
  // updater, issue #27). It never publishes: `npm run package` passes --publish never and the
  // release workflow uploads the files to its draft itself.
  publish: {
    provider: "github",
    owner: "cascadingdynamo",
    repo: "kinetic",
    releaseType: "release",
  },
  // Built only on a Mac (npm run package there), for its own chip; a release carries the
  // Apple silicon one (ADR 0008).
  mac: {
    target: ["dmg"],
    category: "public.app-category.video",
    // in Contents/Resources: a file loose in Contents breaks the app's code signature
    extraResources: LICENCES,
    // shortcut: signed only ad hoc, so macOS blocks a downloaded copy until the user allows it
    // (docs/guide/packaging.md); other users need a Developer ID, hardened runtime, notarization
    identity: "-",
    hardenedRuntime: false,
  },
  dmg: { artifactName: "Kinetic-${version}-mac-${arch}.dmg" },
  win: { target: ["nsis"], extraFiles: LICENCES },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    artifactName: "Kinetic-${version}-windows-x64-setup.exe",
  },
};
