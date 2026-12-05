#!/usr/bin/env node
// The `kinetic` command: runs the CLI (dist/main.cjs) in Electron. `npm run cli` runs this file too.
// Builds the desktop bundles first when they are missing or older than the sources; the build's
// output goes to stderr, so with --json stdout carries nothing but the command's JSON.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RESTART_EXIT } from "./restart-exit.mjs";
import { isStale } from "./stale.mjs";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const main = join(desktop, "dist", "main.cjs");

if (isStale(desktop)) {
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

// "Restart now" in the window exits with RESTART_EXIT (KINETIC_RESTART_BY_PARENT tells it this
// wrapper is waiting): start it again here, so the terminal keeps the app and Ctrl+C still stops
// it. The new run keeps the switches in front (the rule of `userArgs` in
// apps/desktop/src/main/launch-args.ts: leading --no-sandbox) and drops the rest: it reopens the
// project that was open (its last project).
const leadingSwitches = (args) => {
  let i = 0;
  while (args[i] === "--no-sandbox") i++;
  return args.slice(0, i);
};
let child;
const start = (args) => {
  child = spawn(electron, [main, ...args], {
    stdio: "inherit",
    env: { ...process.env, KINETIC_RESTART_BY_PARENT: "1" },
  });
  child.on("exit", (code, signal) => {
    if (code === RESTART_EXIT) return start(leadingSwitches(args));
    if (code !== null) process.exit(code);
    process.exit(signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1);
  });
};
start(process.argv.slice(2));
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (child.exitCode === null) child.kill(sig);
  });
}
