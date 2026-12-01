#!/usr/bin/env node
// The `kinetic` command: runs the CLI (dist/main.cjs) in Electron. `npm run cli` runs this file too.
// Builds the desktop bundles first when they are missing or older than the sources; the build's
// output goes to stderr, so with --json stdout carries nothing but the command's JSON.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(desktop, "..", "..");
const main = join(desktop, "dist", "main.cjs");
const sources = [
  join(desktop, "src"),
  join(desktop, "build.mjs"),
  join(repo, "packages", "engine", "src"),
  join(repo, "packages", "project", "src"),
];

function newest(path) {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  let max = 0;
  for (const name of readdirSync(path)) max = Math.max(max, newest(join(path, name)));
  return max;
}

function stale() {
  if (!existsSync(main)) return true;
  const built = statSync(main).mtimeMs;
  return sources.some((s) => newest(s) > built);
}

if (stale()) {
  // stdout of the build goes to stderr: stdout belongs to the command.
  execFileSync(process.execPath, [join(desktop, "build.mjs")], {
    cwd: desktop,
    stdio: ["ignore", process.stderr, process.stderr],
  });
}

let electron;
try {
  electron = createRequire(import.meta.url)("electron");
} catch {
  electron = undefined;
}
if (typeof electron !== "string" || !existsSync(electron)) {
  process.stderr.write("kinetic: Electron's binary is missing; run `npm run ensure:electron`\n");
  process.exit(2);
}

const child = spawn(electron, [main, ...process.argv.slice(2)], { stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (child.exitCode === null) child.kill(sig);
  });
}
child.on("exit", (code, signal) => {
  if (code !== null) process.exit(code);
  process.exit(signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1);
});
