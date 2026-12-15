// Builds the release packages into apps/desktop/release/out.
// Usage: npm run package [-- --linux] [-- --win] [-- --mac] [-- --run <N>]
//        [-- --release --version <x.y.z>]
// (default: Linux and Windows; on a Mac, the Mac app only, as it can be built nowhere
// else). The version follows docs/VERSIONING.md "Build versions" (version.mjs):
// a build is <next>-<N> (N = --run, 0 by default; the dry run passes the GitHub run number), a
// release (--release, only the release workflow's package job) is the plain next version.
// --version is checked against that rule, never trusted. After building, each package's version
// is checked again (verify.mjs versionProblems).
// Windows needs wine on PATH (electron-builder runs the NSIS uninstaller generator under it).
// Without wine, the default run skips it with one line saying why; `--win` fails.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../is-main.mjs";
import { realPath, stage, within } from "./stage.mjs";
import { versionProblems } from "./verify.mjs";
import { buildVersion, gitVersions, packageArgs, windowsFileVersion } from "./version.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const staged = join(repo, "apps/desktop/release/app");
const output = join(repo, "apps/desktop/release/out");

// electron-builder's unpacked trees: x64 has no arch in the name, other arches add theirs.
const unpacked = (os) => new RegExp(`^${os}(-(ia32|arm64|armv7l|universal))?-unpacked$`);

/** What electron-builder writes into the output folder for each target. */
const BUILD_OUTPUT = {
  linux: [
    /^Kinetic-.+-linux-x64\.AppImage$/,
    /^kinetic_.+_amd64\.deb$/,
    /^latest-linux(-[a-z0-9]+)?\.yml$/,
    unpacked("linux"),
  ],
  win: [
    /^Kinetic-.+-windows-x64-setup\.exe(\.blockmap)?$/,
    /^latest\.yml$/,
    unpacked("win"),
    // electron-builder's scratch folder for the converted Windows icon.
    /^\.icon-ico$/,
  ],
  mac: [/^Kinetic-.+-mac-(arm64|x64)\.dmg(\.blockmap)?$/, /^latest-mac\.yml$/, unpacked("mac")],
};
/** electron-builder's log of the effective config, rewritten by every build of any target. */
const BUILD_LOG = /^builder-debug\.yml$/;

/**
 * Deletes the previous build's packages, update metadata and unpacked trees for `targets` from
 * `dir` (and builder-debug.yml), so verify.mjs never sees an old version next to the new one.
 * Another target's files and anything else stay. `dir` must really be `root`'s apps/desktop/release/out (`root` is
 * this repo unless a test passes its own): compared as real paths, so neither the folder nor
 * any folder between it and `root` may be a link. Returns the names it removed.
 */
export async function clearOutput(dir, { root = repo, targets = ["linux", "win"] } = {}) {
  const d = realPath(dir);
  const expected = join(realPath(root), "apps", "desktop", "release", "out");
  if (!(within(d, expected) && within(expected, d))) {
    throw new Error(`refusing to clear ${resolve(dir)}: only ${expected}`);
  }
  if (!existsSync(d)) return [];
  if ((await lstat(resolve(dir))).isSymbolicLink()) {
    throw new Error(`refusing to clear ${resolve(dir)}: it is a link`);
  }
  const kinds = [...targets.flatMap((t) => BUILD_OUTPUT[t] ?? []), BUILD_LOG];
  const removed = (await readdir(d)).filter((n) => kinds.some((p) => p.test(n)));
  for (const n of removed) await rm(join(d, n), { recursive: true, force: true });
  return removed;
}

function onPath(name) {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  return (process.env.PATH ?? "")
    .split(delimiter)
    .some((dir) => dir && exts.some((e) => existsSync(join(dir, name + e))));
}

/** CI build-number variables electron-builder would otherwise append to the version. */
const CI_BUILD_NUMBERS = [
  "BUILD_NUMBER",
  "TRAVIS_BUILD_NUMBER",
  "APPVEYOR_BUILD_NUMBER",
  "CIRCLE_BUILD_NUM",
  "BUILD_BUILDNUMBER",
  "CI_PIPELINE_IID",
];

/**
 * electron-builder's environment for `target`: KINETIC_VERSION (build.mjs bakes it into the app,
 * so the app shows the version it ships as), and for Windows the four-number file version
 * (electron-builder.config.cjs reads KINETIC_WINDOWS_FILE_VERSION). No CI build number leaks in.
 */
export function builderEnv(env, target, version, platform = process.platform) {
  const out = { ...env, KINETIC_VERSION: version };
  for (const k of CI_BUILD_NUMBERS) delete out[k];
  delete out.KINETIC_WINDOWS_FILE_VERSION;
  if (target === "win") {
    out.KINETIC_WINDOWS_FILE_VERSION = windowsFileVersion(version);
    // From Linux/macOS: use the wine already on PATH (the bundled wine is not relied on).
    if (platform !== "win32") out.USE_SYSTEM_WINE = "true";
  }
  return out;
}

/**
 * The targets to build. Both by default (Windows skipped, with a note, when wine is missing off
 * Windows); `--linux` / `--win` for one. An explicit `--win` without wine is an error, not a
 * run that builds nothing.
 */
export function chooseTargets(args, { platform = process.platform, hasWine }) {
  const wantLinux = args.includes("--linux");
  const wantWin = args.includes("--win");
  const wantMac = args.includes("--mac");
  if (wantMac && platform !== "darwin") {
    throw new Error("--mac needs a Mac: the Mac app is signed and packed with macOS's own tools");
  }
  // A Mac builds only the Mac app: the Linux and Windows packages come from Linux (ADR 0008).
  if (platform === "darwin" && !wantLinux && !wantWin) return { targets: ["mac"], skipped: null };
  const both = !wantLinux && !wantWin;
  const targets = wantMac ? ["mac"] : [];
  let skipped = null;
  if (both || wantLinux) targets.push("linux");
  if (both || wantWin) {
    if (platform === "win32" || hasWine) targets.push("win");
    else if (wantWin) {
      throw new Error(
        "--win needs wine on PATH to build the Windows installer off Windows (install wine, or build on Windows)",
      );
    } else {
      skipped =
        "Skipping the Windows installer: wine is not on PATH (needed to build NSIS off Windows).";
    }
  }
  return { targets, skipped };
}

/**
 * What build.mjs (run by stage) reads from the environment for a package build: KINETIC_VERSION,
 * baked into the app. stage() itself adds KINETIC_PACKAGE_BUILD (stageBuildEnv in stage.mjs).
 */
export function packageBuildEnv(version) {
  return { KINETIC_VERSION: version };
}

async function build(target, version) {
  const env = builderEnv(process.env, target, version);
  Object.assign(process.env, packageBuildEnv(version));
  await stage({ target, out: staged, version });
  const cli = join(repo, "node_modules/electron-builder/cli.js");
  const args = [
    cli,
    `--${target}`,
    // the Mac app is built for the Mac's own chip; the others are x64 only
    target === "mac" ? `--${process.arch}` : "--x64",
    "--config",
    "apps/desktop/electron-builder.config.cjs",
    "--publish",
    "never",
  ];
  // Node runs electron-builder's JS entry directly: no shell, so no path is ever re-parsed.
  await new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, args, { cwd: repo, env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code, signal) =>
      code === 0
        ? resolveRun()
        : reject(new Error(`electron-builder ${target} failed (${signal ?? `exit ${code}`})`)),
    );
  });
}

async function main() {
  const args = process.argv.slice(2);
  const { kind, run, given } = packageArgs(args);
  const { next, latest } = gitVersions(repo);
  const version = buildVersion({ kind, next, latest, run, given });
  console.log(`Packaging Kinetic ${version} (${kind})`);
  const { targets, skipped } = chooseTargets(args, { hasWine: onPath("wine") });
  if (skipped) console.log(skipped);
  // Refuse a Windows file version that can't be stamped before anything is cleared or built.
  if (targets.includes("win")) windowsFileVersion(version);
  // Only the targets being built: a Linux-only build keeps an earlier Windows installer.
  const cleared = await clearOutput(output, { targets });
  if (cleared.length > 0) console.log(`Cleared the old build output: ${cleared.join(", ")}`);
  for (const target of targets) await build(target, version);
  // shortcut: the Mac app is not version-checked (verify.mjs knows only the release packages),
  // add it to verify.mjs's PACKAGES when the release builds it
  const checked = targets.filter((t) => t !== "mac");
  const problems = await versionProblems(output, { kind, next, latest }, checked);
  if (problems.length > 0) {
    throw new Error(`the packages do not carry ${version}:\n${problems.join("\n")}`);
  }
}

if (isMain(import.meta.url)) {
  try {
    await main();
  } catch (e) {
    console.error(`npm run package: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
