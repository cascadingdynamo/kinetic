// One machine-wide lock for heavy jobs (check:fast, the Electron integration runs), so several
// worktrees on one machine take turns instead of running the machine out of memory together.
// Usage: node scripts/heavy-lock.mjs <command> [args...]   (runs the command while holding it)
// The lock file does not depend on the checkout, so every checkout and worktree shares it.
// Skipped in CI. Re-entrant: a command run under the lock sees KINETIC_HEAVY_LOCK_HELD and does
// not lock again. Uses flock(1); without it (Windows) the command runs unlocked, with a notice.
// Guide: docs/guide/parallel-work.md
import { spawn } from "node:child_process";
import {
  accessSync,
  constants as fsConstants,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { freemem, constants as osConstants, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./is-main.mjs";

/** The checkout this script belongs to (shown to whoever waits for us). */
export const CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const HELD_VAR = "KINETIC_HEAVY_LOCK_HELD";
export const DEFAULT_MIN_MEM_MB = 2400;

const isExecutable = (p) => {
  try {
    accessSync(p, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
};
/** Only absolute PATH entries count: a relative one (`.`) would run whatever sits in the cwd. */
export function findOnPath(name, env = process.env, exists = isExecutable) {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (dir && isAbsolute(dir) && exists(join(dir, name))) return join(dir, name);
  }
  return null;
}

/** The lock file: one per machine (per user runtime folder), never per checkout. */
export function lockFile(env = process.env, tmp = tmpdir()) {
  return env.KINETIC_HEAVY_LOCK_FILE || join(env.XDG_RUNTIME_DIR || tmp, "kinetic-heavy.lock");
}
const holderFile = (lock) => `${lock}.holder.json`;

/** How to run: "skip" (CI), "held" (an outer run holds it), "flock", or "unlocked" + notice. */
export function lockPlan({ env, platform, flock }) {
  if (env.CI) return { mode: "skip" };
  if (env[HELD_VAR]) return { mode: "held" };
  if (flock) return { mode: "flock" };
  return {
    mode: "unlocked",
    notice:
      platform === "win32"
        ? "Windows has no flock, so heavy Kinetic jobs are not serialized across checkouts"
        : "flock(1) was not found, so heavy Kinetic jobs are not serialized across checkouts",
  };
}

/** The one line printed while waiting for the lock. */
export function waitingLine(holder) {
  return holder && Number.isInteger(holder.pid)
    ? `waiting for another Kinetic test run (pid ${holder.pid}, ${holder.checkout}) to finish`
    : "waiting for another Kinetic test run to finish";
}

const readHolder = (lock) => {
  try {
    return JSON.parse(readFileSync(holderFile(lock), "utf8"));
  } catch {
    return null;
  }
};

// Holds the lock on fd 9 for as long as its stdin stays open: says "wait" if it has to wait,
// "locked" once it holds it. When our process dies its end of the pipe closes, cat exits, and the
// lock goes with it; a holder still waiting then dies of SIGPIPE on "locked".
const HOLDER_SCRIPT =
  'exec 9>>"$1" || exit 3; if ! "$2" -n 9; then echo wait; "$2" 9 || exit 4; fi; echo locked; exec cat >/dev/null';

/**
 * Takes the machine-wide lock for this process. Resolves to { mode, release }. Sets
 * KINETIC_HEAVY_LOCK_HELD in process.env, so children run under it do not lock again.
 */
export async function acquireHeavyLock({
  env = process.env,
  command = process.argv.slice(1).join(" "),
  log = (line) => console.error(line),
} = {}) {
  const flock = process.platform === "win32" ? null : findOnPath("flock", env);
  const plan = lockPlan({ env, platform: process.platform, flock });
  const none = { mode: plan.mode, release: () => {} };
  if (plan.mode === "skip" || plan.mode === "held") return none;
  if (plan.mode === "unlocked") {
    log(plan.notice);
    return none;
  }
  const lock = lockFile(env);
  const holder = spawn("/bin/sh", ["-c", HOLDER_SCRIPT, "sh", lock, flock], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  await new Promise((ok, fail) => {
    let buf = "";
    holder.on("error", fail);
    holder.on("exit", (code) => fail(new Error(`could not take the lock ${lock} (exit ${code})`)));
    holder.stdout.on("data", (d) => {
      buf += d;
      if (buf.includes("wait\n")) {
        buf = buf.replace("wait\n", "");
        log(waitingLine(readHolder(lock)));
      }
      if (buf.includes("locked\n")) ok();
    });
  });
  holder.removeAllListeners("exit");
  const record = { pid: process.pid, checkout: CHECKOUT, command, since: new Date().toISOString() };
  const tmp = `${holderFile(lock)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(record));
  renameSync(tmp, holderFile(lock));
  env[HELD_VAR] = String(process.pid);
  // the lock must not keep this process alive; it ends when the process does
  holder.unref();
  holder.stdin.unref?.();
  holder.stdout.destroy();
  return {
    mode: "flock",
    release: () => {
      holder.stdin.end();
      delete env[HELD_VAR];
    },
  };
}

/** MemAvailable from /proc/meminfo text, in MB, or null. */
export function memAvailableMb(meminfo) {
  const m = /^MemAvailable:\s+(\d+)\s+kB/m.exec(meminfo ?? "");
  return m ? Math.floor(Number(m[1]) / 1024) : null;
}

/** The memory available now, in MB (MemAvailable on Linux, free memory elsewhere). */
export function availableMb() {
  try {
    const mb = memAvailableMb(readFileSync("/proc/meminfo", "utf8"));
    if (mb !== null) return mb;
  } catch {}
  return Math.floor(freemem() / 2 ** 20);
}

/** The floor for an Electron run: KINETIC_MIN_MEM_MB, else 2400. 0 turns the check off. */
export function memoryFloorMb(env = process.env) {
  const raw = env.KINETIC_MIN_MEM_MB;
  if (raw === undefined || raw === "") return DEFAULT_MIN_MEM_MB;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0)
    throw new Error(`KINETIC_MIN_MEM_MB needs a number of MB (0 turns the check off), got ${raw}`);
  return n;
}

/**
 * Waits (up to `timeoutMs`) until `available()` MB reaches `floorMb`, saying once that it waits.
 * Resolves { ok, message }. Below the floor the out-of-memory killer ends test processes (or
 * the owner's other work), and the failures say nothing about the code.
 */
export async function waitForMemory({
  floorMb,
  available = availableMb,
  timeoutMs = 180_000,
  intervalMs = 5000,
  log = (line) => console.error(line),
  now = Date.now,
  pause = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (floorMb <= 0) return { ok: true, message: "memory check off" };
  const start = now();
  let have = available();
  if (have >= floorMb) return { ok: true, message: `${have} MB available` };
  log(
    `waiting for memory: ${have} MB available, the floor is ${floorMb} MB (up to ${Math.round(timeoutMs / 1000)} s)`,
  );
  while (now() - start < timeoutMs) {
    await pause(intervalMs);
    have = available();
    if (have >= floorMb) return { ok: true, message: `${have} MB available` };
  }
  return {
    ok: false,
    message:
      `not enough free memory to start the Electron tests: ${have} MB available, the floor is ` +
      `${floorMb} MB (waited ${Math.round(timeoutMs / 1000)} s). Close other apps or test runs, ` +
      "or set KINETIC_MIN_MEM_MB=N (0 turns the check off).",
  };
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    console.error("usage: node scripts/heavy-lock.mjs <command> [args...]");
    process.exit(2);
  }
  await acquireHeavyLock({ command: argv.join(" ") });
  const child = spawn(argv[0], argv.slice(1), {
    stdio: "inherit",
    env: process.env,
    shell: process.platform === "win32", // npm is npm.cmd there
  });
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => child.kill(s));
  child.on("error", (e) => {
    console.error(`could not start ${argv[0]}: ${e.message}`);
    process.exit(1);
  });
  child.on("exit", (code, sig) => {
    if (code !== null) process.exit(code);
    process.exit(128 + (osConstants.signals[sig] ?? 1));
  });
}
