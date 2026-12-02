// Builds the release packages into apps/desktop/release/out.
// Usage: npm run package [-- --linux] [-- --win] [-- --version <x.y.z>]   (default: both)
// The version comes from --version, then KINETIC_VERSION, then the latest git tag (without its
// "v"), then 0.0.0-dev. The release workflow passes the version it is about to publish.
// Windows needs wine on PATH (electron-builder runs the NSIS uninstaller generator under it);
// without wine it is skipped with one line saying why.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stage } from "./stage.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const staged = join(repo, "apps/desktop/release/app");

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

  if (both || wantLinux) await build("linux", version);
  if (both || wantWin) {
    if (process.platform !== "win32" && !onPath("wine")) {
      console.log(
        "Skipping the Windows installer: wine is not on PATH (needed to build NSIS off Windows).",
      );
    } else {
      await build("win", version);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
