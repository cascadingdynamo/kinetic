// Builds the release packages into apps/desktop/release/out.
// Usage: npm run package [-- --linux] [-- --win] [-- --version <x.y.z>]   (default: both)
// The version comes from --version, then KINETIC_VERSION, then the latest git tag (without its
// "v"), then 0.0.0-dev. The release workflow passes the version it is about to publish.
// Windows needs wine on PATH (electron-builder runs the NSIS uninstaller generator under it);
// without wine it is skipped with one line saying why.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { realPath, stage, within } from "./stage.mjs";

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
};

/**
 * Deletes the previous build's packages, update metadata and unpacked trees for `targets` from
 * `dir`, so verify.mjs never sees an old version next to the new one. Another target's files
 * and anything else stay. `dir` must really be `root`'s apps/desktop/release/out (`root` is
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
  const kinds = targets.flatMap((t) => BUILD_OUTPUT[t] ?? []);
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

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The version to build: `--version <v>`, then KINETIC_VERSION, then the latest tag without its
 * "v" (the same rule as apps/desktop/build.mjs), then 0.0.0-dev. A given value must be semver.
 */
export function packageVersion(args, env, describeTag) {
  const i = args.indexOf("--version");
  const given = i >= 0 ? (args[i + 1] ?? "") : env.KINETIC_VERSION;
  if (given !== undefined && given !== "") {
    if (!SEMVER.test(given)) throw new Error(`"${given}" is not a version (x.y.z)`);
    return given;
  }
  if (i >= 0) throw new Error('"" is not a version (x.y.z)');
  try {
    const v = describeTag().trim().replace(/^v/, "");
    return SEMVER.test(v) ? v : "0.0.0-dev";
  } catch {
    return "0.0.0-dev";
  }
}

const gitDescribe = () =>
  execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

async function build(target, version) {
  // build.mjs bakes KINETIC_VERSION into the bundle, so the app shows the version it ships as.
  process.env.KINETIC_VERSION = version;
  await stage({ target, out: staged, version });
  const cli = join(repo, "node_modules/electron-builder/cli.js");
  const args = [
    cli,
    target === "win" ? "--win" : "--linux",
    "--x64",
    "--config",
    "apps/desktop/electron-builder.config.cjs",
    "--publish",
    "never",
  ];
  const env = { ...process.env };
  // Windows from Linux/macOS: use the wine already on PATH (the bundled wine is not relied on).
  if (target === "win" && process.platform !== "win32") env.USE_SYSTEM_WINE = "true";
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
  const wantLinux = args.includes("--linux");
  const wantWin = args.includes("--win");
  const both = !wantLinux && !wantWin;
  const version = packageVersion(args, process.env, gitDescribe);
  console.log(`Packaging Kinetic ${version}`);
  const targets = [];
  if (both || wantLinux) targets.push("linux");
  if (both || wantWin) {
    if (process.platform !== "win32" && !onPath("wine")) {
      console.log(
        "Skipping the Windows installer: wine is not on PATH (needed to build NSIS off Windows).",
      );
    } else {
      targets.push("win");
    }
  }
  // Only the targets being built: a Linux-only build keeps an earlier Windows installer.
  const cleared = await clearOutput(output, { targets });
  if (cleared.length > 0) console.log(`Cleared the old build output: ${cleared.join(", ")}`);
  for (const target of targets) await build(target, version);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
