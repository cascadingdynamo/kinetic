// Builds the release packages into apps/desktop/release/out.
// Usage: npm run package [-- --linux] [-- --win]   (default: both)
// Windows needs wine on PATH (electron-builder runs the NSIS uninstaller generator under it);
// without wine it is skipped with one line saying why.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { stage } from "./stage.mjs";

const run = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const config = join(repo, "apps/desktop/electron-builder.config.cjs");
const staged = join(repo, "apps/desktop/release/app");

function onPath(name) {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  return (process.env.PATH ?? "")
    .split(delimiter)
    .some((dir) => dir && exts.some((e) => existsSync(join(dir, name + e))));
}

async function build(target, version) {
  await stage({ target, out: staged, version });
  const builder = join(
    repo,
    "node_modules/.bin",
    process.platform === "win32" ? "electron-builder.cmd" : "electron-builder",
  );
  const args = [
    target === "win" ? "--win" : "--linux",
    "--x64",
    "--config",
    config,
    "--publish",
    "never",
  ];
  const env = { ...process.env };
  // Windows from Linux/macOS: use the wine already on PATH (the bundled wine is not relied on).
  if (target === "win" && process.platform !== "win32") env.USE_SYSTEM_WINE = "true";
  const { stdout, stderr } = await run(builder, args, {
    cwd: repo,
    env,
    shell: process.platform === "win32",
    maxBuffer: 64 * 1024 * 1024,
  });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
}

const args = process.argv.slice(2);
const wantLinux = args.includes("--linux");
const wantWin = args.includes("--win");
const both = !wantLinux && !wantWin;
const version = JSON.parse(await readFile(join(repo, "package.json"), "utf8")).version ?? "0.0.0";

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
