// Builds the release packages into apps/desktop/release/out.
// Usage: npm run package [-- --linux] [-- --win]   (default: both)
// Windows needs wine on PATH (electron-builder runs the NSIS uninstaller generator under it);
// without wine it is skipped with one line saying why.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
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

async function build(target, version) {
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
