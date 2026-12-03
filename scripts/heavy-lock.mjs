// One machine-wide lock for heavy jobs (check:fast, the Electron integration runs), so several
// worktrees on one machine take turns instead of running the machine out of memory together.
// Usage: node scripts/heavy-lock.mjs <command> [args...]   (runs the command while holding it)
// The lock file does not depend on the checkout or TMPDIR, so every checkout and worktree
// shares it. Skipped in CI. Re-entrant: a command run under the lock sees
// KINETIC_HEAVY_LOCK_HELD and does not lock again. Uses flock(1); without it (Windows) the
// command runs unlocked, with a notice (on Windows by design, see the guide). Waits at most
// KINETIC_HEAVY_LOCK_WAIT_S (default 20 min for a command; 0 waits for ever), repeating who it
// waits for every 30 s.
// Guide: docs/guide/parallel-work.md
import { spawn } from "node:child_process";
import {
  accessSync,
  constants as fsConstants,
  lstatSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { freemem, constants as osConstants, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./is-main.mjs";

/** The checkout this script belongs to (shown to whoever waits for us). */
export const CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const HELD_VAR = "KINETIC_HEAVY_LOCK_HELD";
export const DEFAULT_MIN_MEM_MB = 2400;
/** Default longest wait for the lock, in seconds, for check:fast and the pre-commit hook. */
export const DEFAULT_MAX_WAIT_S = 20 * 60;
/** Exit code when the wait for the lock ran out (EX_TEMPFAIL: try again later). */
export const GAVE_UP = 75;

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

const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
/** What cmd.exe passes on unchanged: no spaces, quotes, commas, %, ^, &, |, <, >, ( or ). */
const CMD_SAFE = /^[\w\-.:/\\=@+]+$/;

/**
 * How the CLI starts `argv` on Windows: { file, args, shell: false } for a program (node gets
 * its arguments exactly as given), or { file: <command line>, shell: true } for a .cmd or .bat
 * shim such as npm, which only cmd.exe can run. cmd.exe re-reads that line, so a shim gets only
 * plain arguments; anything else is refused rather than run as something else. Pure: `exists`
 * says whether a file is there.
 */
export function winSpawn(argv, env = process.env, exists = isFile) {
  const [name, ...args] = argv;
  const exts = (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  // as Windows looks: a name with a PATHEXT extension as it is, else with each extension (the
  // extensionless `npm` next to npm.cmd is a shell script, not something Windows runs)
  const hasExt = exts.some((e) => name.toLowerCase().endsWith(e.toLowerCase()));
  const named = (base) => (hasExt ? [base] : exts.map((e) => base + e)).find((p) => exists(p));
  let found = null;
  if (/[\\/]/.test(name)) found = named(name);
  else {
    for (const entry of (env.PATH ?? "").split(";")) {
      const dir = entry.replace(/^"(.*)"$/, "$1"); // PATH may hold a folder in quotes
      if (dir && win32.isAbsolute(dir)) found = named(win32.join(dir, name));
      if (found) break;
    }
  }
  // a .cmd or .bat named outright but not found still needs cmd.exe (spawn alone gives EINVAL)
  const shim = found ?? (/\.(cmd|bat)$/i.test(name) ? name : null);
  if (!shim || !/\.(cmd|bat)$/i.test(shim)) return { file: found ?? name, args, shell: false };
  const bad = args.find((a) => !CMD_SAFE.test(a));
  if (bad !== undefined)
    throw new Error(
      `cannot pass ${JSON.stringify(bad)} to ${shim} through cmd.exe unchanged (a .cmd or .bat ` +
        "gets only ASCII letters, digits and -._:/\\=@+). Run the command directly instead.",
    );
  return { file: [`"${shim}"`, ...args].join(" "), shell: true };
}

/** Start time of a process (clock ticks since boot, /proc field 22), or null if it is gone. */
export function procStart(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  } catch {
    return null;
  }
}

const isDir = (d) => {
  try {
    return statSync(d).isDirectory();
  } catch {
    return false;
  }
};

/**
 * A lock file shared by the whole machine (one per user), never per checkout, and never under
 * TMPDIR (two shells with different TMPDIRs would silently get two locks). The user's runtime
 * folder (XDG_RUNTIME_DIR, else /run/user/<uid> if it exists), else /tmp/<name>-<uid>.lock.
 * The typecheck hook (local tooling) uses the same rule with the name "kinetic-typecheck".
 */
export function lockFile(
  env = process.env,
  { uid = process.getuid?.(), dirExists = isDir } = {},
  name = "kinetic-heavy",
) {
  if (env.KINETIC_HEAVY_LOCK_FILE) return env.KINETIC_HEAVY_LOCK_FILE;
  if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, `${name}.lock`);
  if (uid !== undefined && dirExists(`/run/user/${uid}`)) return `/run/user/${uid}/${name}.lock`;
  if (uid !== undefined) return `/tmp/${name}-${uid}.lock`;
  return join(tmpdir(), `${name}.lock`); // Windows: no flock, so the lock is never taken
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

const duration = (ms) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
};

/** The line printed while waiting for the lock; with `elapsedMs`, the repeat that says how long. */
export function waitingLine(holder, elapsedMs) {
  const who =
    holder && Number.isInteger(holder.pid) ? ` (pid ${holder.pid}, ${holder.checkout})` : "";
  const line = `waiting for another Kinetic test run${who} to finish`;
  return elapsedMs ? `still ${line} (${duration(elapsedMs)} so far)` : line;
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};

/** The holder record if its process is still the one recorded (alive, same start), else null. */
export function liveHolder(rec, d = { alive: pidAlive, start: procStart }) {
  if (!rec || !Number.isInteger(rec.pid) || !d.alive(rec.pid)) return null;
  if (rec.start && d.start(rec.pid) !== rec.start) return null;
  return rec;
}

const readHolder = (lock) => {
  try {
    return liveHolder(JSON.parse(readFileSync(holderFile(lock), "utf8")));
  } catch {
    return null;
  }
};

/** Refuses a lock path that is a symlink or someone else's file (a shared /tmp). */
function checkLockPath(lock) {
  let st;
  try {
    st = lstatSync(lock);
  } catch {
    return; // not there yet: the holder creates it
  }
  if (st.isSymbolicLink())
    throw new Error(`refusing to use the lock ${lock}: it is a symlink. Remove it and try again.`);
  const uid = process.getuid?.();
  if (uid !== undefined && st.uid !== uid)
    throw new Error(`refusing to use the lock ${lock}: it belongs to another user.`);
}

// The lock holder, a detached sh with the lock on fd 9. It prints "wait" if it has to wait and
// "locked" once it holds the lock ($3: longest wait in seconds, 0 for ever; exit 4 when it runs
// out). It then reads the process group of the command it guards ($pg, from the CLI; empty for
// in-process use) and waits for "done". If our process dies first, stdin closes without "done":
// the command's group gets SIGTERM, then SIGKILL, and only then does the lock go. A holder still
// waiting when we die dies of SIGPIPE on "locked".
const HOLDER_SCRIPT = `exec 9>>"$1" || exit 3
if ! "$2" -n 9; then
  echo wait
  if [ "$3" -gt 0 ]; then "$2" -w "$3" 9 || exit 4; else "$2" 9 || exit 4; fi
fi
echo locked
IFS= read -r pg || pg=
IFS= read -r done || done=
if [ -n "$pg" ] && [ "$done" != done ]; then
  kill -TERM -"$pg" 2>/dev/null
  i=0
  while kill -0 -"$pg" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
  kill -KILL -"$pg" 2>/dev/null
fi`;

/** The longest wait for the lock, in seconds: KINETIC_HEAVY_LOCK_WAIT_S, else `fallback`. */
export function maxWaitS(env = process.env, fallback = DEFAULT_MAX_WAIT_S) {
  const raw = env.KINETIC_HEAVY_LOCK_WAIT_S;
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 0 ? n : fallback;
}

/**
 * Takes the machine-wide lock for this process. Resolves to { mode, release, guard }: `guard(pgid)`
 * hands the holder a process group to kill if this process dies holding the lock. Sets
 * KINETIC_HEAVY_LOCK_HELD in process.env, so children run under it do not lock again. Rejects
 * with `code: "GAVE_UP"` after `maxWait` seconds (0: no limit), with a message that says what
 * to do.
 */
export async function acquireHeavyLock({
  env = process.env,
  command = process.argv.slice(1).join(" "),
  maxWait = maxWaitS(env),
  log = (line) => console.error(line),
} = {}) {
  const flock = process.platform === "win32" ? null : findOnPath("flock", env);
  const plan = lockPlan({ env, platform: process.platform, flock });
  const none = { mode: plan.mode, release: async () => {}, guard: () => {} };
  if (plan.mode === "skip" || plan.mode === "held") return none;
  if (plan.mode === "unlocked") {
    log(plan.notice);
    env[HELD_VAR] = "unlocked"; // nested runs neither lock nor repeat the notice
    return none;
  }
  const lock = lockFile(env);
  checkLockPath(lock);
  const holder = spawn("/bin/sh", ["-c", HOLDER_SCRIPT, "sh", lock, flock, String(maxWait)], {
    stdio: ["pipe", "pipe", "inherit"],
    detached: true, // outlives a kill of our process group, to clean up after us
  });
  const reportMs = (Number(env.KINETIC_HEAVY_LOCK_REPORT_S) || 30) * 1000;
  let timer;
  try {
    await new Promise((ok, fail) => {
      let buf = "";
      holder.on("error", fail);
      holder.on("exit", (code) => {
        const who = waitingLine(readHolder(lock)).replace(/^waiting for /, "");
        fail(
          code === 4
            ? Object.assign(
                new Error(
                  `gave up after ${duration(maxWait * 1000)} waiting for ${who}. Nothing was run. ` +
                    "Wait for that run to end, then try again (KINETIC_HEAVY_LOCK_WAIT_S sets " +
                    "the longest wait, 0 waits for ever).",
                ),
                { code: "GAVE_UP" },
              )
            : new Error(`could not take the lock ${lock} (exit ${code})`),
        );
      });
      holder.stdout.on("data", (d) => {
        buf += d;
        if (buf.includes("wait\n")) {
          buf = buf.replace("wait\n", "");
          const t0 = Date.now();
          log(waitingLine(readHolder(lock)));
          timer = setInterval(() => log(waitingLine(readHolder(lock), Date.now() - t0)), reportMs);
        }
        if (buf.includes("locked\n")) ok();
      });
    });
  } finally {
    clearInterval(timer);
  }
  holder.removeAllListeners("exit");
  const record = {
    pid: process.pid,
    start: procStart(process.pid),
    checkout: CHECKOUT,
    command,
    since: new Date().toISOString(),
  };
  const holderPath = holderFile(lock);
  const tmp = `${holderPath}.${process.pid}.tmp`;
  try {
    unlinkSync(tmp);
  } catch {}
  writeFileSync(tmp, JSON.stringify(record), { flag: "wx" }); // wx: never through a planted link
  renameSync(tmp, holderPath);
  env[HELD_VAR] = String(process.pid);
  // the lock must not keep this process alive; it ends when the process does
  holder.unref();
  holder.stdin.unref?.();
  holder.stdout.destroy();
  let guarded = false;
  // the record goes with the lock, also when this process exits without releasing
  const dropRecord = () => {
    try {
      if (JSON.parse(readFileSync(holderPath, "utf8")).pid === process.pid) unlinkSync(holderPath);
    } catch {}
  };
  process.on("exit", dropRecord);
  return {
    mode: "flock",
    guard: (pgid) => {
      guarded = true;
      holder.stdin.write(`${pgid}\n`);
    },
    /** Lets the lock go; resolves once the holder has been told (before a process.exit). */
    release: () => {
      dropRecord();
      process.off("exit", dropRecord);
      delete env[HELD_VAR];
      return new Promise((r) => holder.stdin.end(guarded ? "done\n" : "\n\n", r));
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

/**
 * Takes the lock, then checks the memory floor. Below it, it lets the lock go while it waits
 * for memory (another worktree's run may be what uses it), then takes the lock again and checks
 * once more, up to `timeoutMs` in all. Resolves { ok: true, lock } or { ok: false, message }.
 */
export async function lockWithMemory({
  floorMb,
  acquire = () => acquireHeavyLock(),
  available = availableMb,
  timeoutMs = 180_000,
  intervalMs = 5000,
  now = Date.now,
  pause = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = (line) => console.error(line),
}) {
  const start = now();
  for (;;) {
    const lock = await acquire();
    const have = available();
    if (floorMb <= 0 || have >= floorMb) return { ok: true, lock, message: `${have} MB available` };
    await lock.release();
    const left = Math.max(0, timeoutMs - (now() - start));
    const r = await waitForMemory({
      floorMb,
      available,
      timeoutMs: left,
      intervalMs,
      log,
      now,
      pause,
    });
    if (!r.ok) return r;
    if (now() - start > timeoutMs) return { ok: false, message: r.message };
  }
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    console.error("usage: node scripts/heavy-lock.mjs <command> [args...]");
    process.exit(2);
  }
  let lock;
  try {
    lock = await acquireHeavyLock({ command: argv.join(" ") });
  } catch (e) {
    console.error(e.message);
    process.exit(e.code === "GAVE_UP" ? GAVE_UP : 1);
  }
  const win = process.platform === "win32";
  // Its own process group, so the holder can end the whole command if we are killed. On
  // Windows, a program directly and a .cmd shim (npm) through cmd.exe (winSpawn).
  let child;
  try {
    if (win) {
      const w = winSpawn(argv);
      child = w.shell
        ? spawn(w.file, { stdio: "inherit", env: process.env, shell: true })
        : spawn(w.file, w.args, { stdio: "inherit", env: process.env });
    } else {
      child = spawn(argv[0], argv.slice(1), { stdio: "inherit", env: process.env, detached: true });
    }
  } catch (e) {
    console.error(e.message);
    await lock.release();
    process.exit(1);
  }
  if (!win && child.pid) lock.guard(child.pid);
  const forward = (s) => {
    try {
      if (win) child.kill(s);
      else process.kill(-child.pid, s);
    } catch {}
  };
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => forward(s));
  child.on("error", (e) => {
    console.error(`could not start ${argv[0]}: ${e.message}`);
    process.exit(1);
  });
  child.on("exit", async (code, sig) => {
    await lock.release();
    if (code !== null) process.exit(code);
    process.exit(128 + (osConstants.signals[sig] ?? 1));
  });
}
