// One machine-wide lock for heavy jobs (check:fast, the Electron integration runs), so several
// worktrees on one machine take turns instead of running the machine out of memory together.
// Usage: node scripts/heavy-lock.mjs [--kind commit|files|suite|other] <command> [args...]
//          (runs the command while holding it)
//        node scripts/heavy-lock.mjs --queue   (prints the holder and the waiters, in order)
// The lock file does not depend on the checkout or TMPDIR, so every checkout and worktree
// shares it. Skipped in CI. Re-entrant: a command run under the lock sees
// KINETIC_HEAVY_LOCK_HELD and does not lock again. Uses flock(1); without it (Windows) the
// command runs unlocked, with a notice (on Windows by design, see the guide). Waits at most
// KINETIC_HEAVY_LOCK_WAIT_S (default 20 min for a command; 0 waits for ever), repeating who it
// waits for every 30 s and whenever its place in line changes.
// Waiters queue in <lock>.waiters/ and take turns in the order of `orderWaiters`: branches with
// an open pull request first, then the controller's priority list (priorityPath), then the kind
// of job, then arrival.
// Guide: docs/guide/parallel-work.md
import { execFile, execFileSync, spawn } from "node:child_process";
import {
  accessSync,
  constants as fsConstants,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { freemem, homedir, constants as osConstants, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve, win32 } from "node:path";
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

/** A process's state letter (/proc field 3: R, S, D, T, t, Z...), or null if unknown. */
export function procState(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0] || null;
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
const waitersDir = (lock) => `${lock}.waiters`;

/**
 * The controller's priority list: KINETIC_HEAVY_LOCK_PRIORITY, else
 * $XDG_CONFIG_HOME/kinetic/heavy-lock-priority (~/.config by default). Not beside the lock: the
 * runtime folder is emptied on every reboot.
 */
export function priorityPath(env = process.env) {
  if (env.KINETIC_HEAVY_LOCK_PRIORITY) return env.KINETIC_HEAVY_LOCK_PRIORITY;
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "kinetic", "heavy-lock-priority");
}

/** The cache of open pull requests' branches: $XDG_CACHE_HOME/kinetic/open-prs.json. */
export function prCachePath(env = process.env) {
  return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "kinetic", "open-prs.json");
}

/** A cache older than this gives no PR floor (order by the list alone). */
export const PR_CACHE_MAX_AGE_MS = 60 * 60 * 1000;
/** A waiter refreshes the cache in the background at most this often (across all waiters). */
export const PR_REFRESH_MS = 5 * 60 * 1000;

/**
 * The branches with an open pull request, from the cache's text, or null (no floor) when the
 * cache is missing, unreadable or older than PR_CACHE_MAX_AGE_MS.
 */
export function openPrBranches(cacheText, now = Date.now()) {
  let c;
  try {
    c = JSON.parse(cacheText);
  } catch {
    return null;
  }
  if (!c || !Number.isFinite(c.fetchedAt) || !Array.isArray(c.branches)) return null;
  if (now - c.fetchedAt > PR_CACHE_MAX_AGE_MS || c.fetchedAt > now + 60_000) return null;
  return new Set(c.branches.filter((b) => typeof b === "string"));
}

/** Whether the cache is old enough to refresh (fetched PR_REFRESH_MS ago, or never). */
export function prCacheDue(cacheText, now = Date.now()) {
  let c = null;
  try {
    c = JSON.parse(cacheText);
  } catch {}
  const last = Number(c?.fetchedAt) || 0;
  return now - last >= PR_REFRESH_MS || last > now + 60_000;
}

/** Same-repository open pull requests' head branches, from `gh pr list --json` output. */
export function prBranchesFromGh(out) {
  const list = JSON.parse(out);
  if (!Array.isArray(list)) throw new Error("not a list");
  return list
    .filter((p) => p && p.isCrossRepository === false && typeof p.headRefName === "string")
    .map((p) => p.headRefName);
}

/**
 * Kinds of job, shortest first: a commit check (check:fast, the pre-commit hook), an
 * integration run of named test files, a full integration run, anything else. Among waiters of
 * equal priority the shorter kind goes first (the controller's default tie-break; dropping it
 * means emptying this rule in `orderWaiters`).
 */
export const KINDS = ["commit", "files", "suite", "other"];

/** The checkout folder names in a priority file, top first (blank lines and # comments out). */
export function parsePriority(text) {
  const names = [];
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const name = raw.replace(/#.*/, "").trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * The waiters in the order they get the lock: those whose branch has an open pull request
 * first (`openPrs`, a Set of branch names; null: no such floor), then by the checkout's line in
 * the priority list (unlisted after every listed one in its group), then by kind (KINDS order),
 * then first come, then pid.
 */
export function orderWaiters(waiters, priorityText, openPrs = null) {
  const names = parsePriority(priorityText);
  const group = (w) => (inPrGroup(w, openPrs) ? 0 : 1);
  const rank = (w) => {
    const i = names.indexOf(w.checkout);
    return i < 0 ? names.length : i;
  };
  const kind = (w) => {
    const i = KINDS.indexOf(w.kind);
    return i < 0 ? KINDS.length : i; // a newer script's kind: after every known one
  };
  const since = (w) => (Number.isFinite(w.since) ? w.since : Number.MAX_SAFE_INTEGER);
  return [...waiters].sort(
    (a, b) =>
      group(a) - group(b) ||
      rank(a) - rank(b) ||
      kind(a) - kind(b) ||
      since(a) - since(b) ||
      a.pid - b.pid,
  );
}

/** Whether a waiter's branch has an open pull request (by the cached list). */
export const inPrGroup = (w, openPrs) => Boolean(openPrs && w.branch && openPrs.has(w.branch));

/**
 * Splits waiter records into those whose process is still the one recorded (alive, same start)
 * and stale ones (gone, reused pid, a zombie, or not a valid record). A stopped process (state T
 * or t: Ctrl-Z, a debugger) stays in line but is marked `stopped`: it cannot take a turn, so
 * the turn passes over it (`eligible`). Pure: `d` says what is alive, its start and its state.
 */
export function liveWaiters(records, d = { alive: pidAlive, start: procStart, state: procState }) {
  const live = [];
  const stale = [];
  for (const r of records) {
    const valid =
      r !== null &&
      typeof r === "object" &&
      Number.isInteger(r.pid) &&
      r.pid > 0 &&
      typeof r.checkout === "string" &&
      typeof r.kind === "string" && // a kind this copy does not know ranks last, not out
      Number.isFinite(r.since) &&
      (r.branch === undefined || typeof r.branch === "string") &&
      (r.procStart === undefined || r.procStart === null || typeof r.procStart === "string");
    const ok = valid && d.alive(r.pid) && (!r.procStart || d.start(r.pid) === r.procStart);
    const state = ok ? d.state?.(r.pid) : null;
    if (!ok || state === "Z") stale.push(r);
    else live.push(state === "T" || state === "t" ? { ...r, stopped: true } : r);
  }
  return { live, stale };
}

/** The waiters that can take a turn now (not stopped), in queue order. */
export const eligible = (order) => order.filter((w) => !w.stopped);

/** With no live holder for this long, every eligible waiter tries too (backstop). */
export const NO_HOLDER_BACKSTOP_MS = 10_000;

/**
 * Whether waiter `pid` tries the lock now, given the queue `order`: the first eligible one
 * does; once this waiter has seen no live holder record for NO_HOLDER_BACKSTOP_MS, every
 * eligible one does (those ahead are stuck in a way the queue cannot see; flock still lets
 * only one in). Pure.
 */
export function turnToTry(order, pid, noHolderMs) {
  const i = eligible(order).findIndex((w) => w.pid === pid);
  return i === 0 || (i > 0 && noHolderMs >= NO_HOLDER_BACKSTOP_MS);
}

/** "1st in line", "2nd in line", ... from a 0-based place. */
export function placeText(index) {
  const n = index + 1;
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${suffix} in line`;
}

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

/**
 * The line printed while waiting for the lock; with `elapsedMs`, the repeat that says how long;
 * with `place` (0-based), the waiter's place in line.
 */
export function waitingLine(holder, elapsedMs, place) {
  const who =
    holder && Number.isInteger(holder.pid) ? ` (pid ${holder.pid}, ${holder.checkout})` : "";
  const line = `waiting for another Kinetic test run${who} to finish`;
  const notes = [
    elapsedMs ? `${duration(elapsedMs)} so far` : "",
    Number.isInteger(place) ? placeText(place) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const tail = notes ? ` (${notes})` : "";
  return elapsedMs ? `still ${line}${tail}` : `${line}${tail}`;
}

// pid 0 or less is never a process: kill(0) and kill(-1) test our own group and every process
const pidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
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

/** Refuses a queue folder that is a symlink, not a folder, or someone else's; makes it if missing. */
function ensureWaitersDir(dir) {
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (e) {
    if (e?.code !== "EEXIST") throw e;
  }
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory())
    throw new Error(`refusing to use the lock queue ${dir}: it is not a plain folder. Remove it.`);
  const uid = process.getuid?.();
  if (uid !== undefined && st.uid !== uid)
    throw new Error(`refusing to use the lock queue ${dir}: it belongs to another user.`);
}

/** The waiter records in the queue folder: live ones (stale ones are removed on the way). */
function readWaiters(lock) {
  const dir = waitersDir(lock);
  let names;
  try {
    names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n));
  } catch {
    return [];
  }
  const live = [];
  for (const n of names) {
    let r;
    try {
      r = JSON.parse(readFileSync(join(dir, n), "utf8"));
    } catch {
      r = null; // written by rename, so a bad file is junk, not half written
    }
    const one = liveWaiters([r]);
    if (one.live.length > 0) live.push(one.live[0]);
    else {
      try {
        unlinkSync(join(dir, n)); // by its own name: junk records may look alike
      } catch {}
    }
  }
  return live;
}

const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

/** The order inputs read fresh: the priority list and the open-PR set (null: no floor). */
const orderInputs = (env) => ({
  priority: readText(priorityPath(env)),
  openPrs: openPrBranches(readText(prCachePath(env))),
});

/** The holder (if live), the live waiters in the order they get the lock, and the PR set. */
export function readQueue(env = process.env) {
  const lock = lockFile(env);
  const { priority, openPrs } = orderInputs(env);
  return {
    holder: readHolder(lock),
    waiters: orderWaiters(readWaiters(lock), priority, openPrs),
    openPrs,
  };
}

/**
 * Starts a background refresh of the open-PR cache when it is due (at most every
 * PR_REFRESH_MS, across all waiters): `gh pr list`, 10 s at most. Never waits for it and never
 * fails: without gh, a login or the network the cache just ages out (no PR floor).
 */
function refreshPrCache(env) {
  const file = prCachePath(env);
  const text = readText(file);
  if (!prCacheDue(text)) return;
  if (!claimRefresh(`${file}.claim`)) return;
  const write = (data) => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        unlinkSync(tmp);
      } catch {}
      writeFileSync(tmp, JSON.stringify(data), { flag: "wx" });
      renameSync(tmp, file);
    } catch {}
  };
  const gh = findOnPath(process.platform === "win32" ? "gh.exe" : "gh", env);
  if (!gh) return;
  try {
    const child = execFile(
      gh,
      [
        "pr",
        "list",
        "--state",
        "open",
        "--limit",
        "200",
        "--json",
        "headRefName,isCrossRepository",
      ],
      { cwd: CHECKOUT, timeout: 10_000, env: gitFreeEnv(env), windowsHide: true },
      (err, out) => {
        if (err) return;
        try {
          write({ fetchedAt: Date.now(), branches: prBranchesFromGh(out) });
        } catch {}
      },
    );
    // the job must not wait for gh to end
    child.unref();
    child.stdout?.unref?.();
    child.stderr?.unref?.();
    child.stdin?.unref?.();
    child.on("error", () => {});
  } catch {}
}

/**
 * Claims this round of the PR refresh for this process: creates `marker` exclusively (O_EXCL),
 * so of the waiters that find the cache due at once only one runs gh. The marker stays as the
 * time of the last attempt (failed ones too); one older than PR_REFRESH_MS is replaced. False
 * when another process has the round.
 */
function claimRefresh(marker) {
  try {
    mkdirSync(dirname(marker), { recursive: true });
  } catch {}
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(marker, String(process.pid), { flag: "wx" });
      return true;
    } catch (e) {
      if (e?.code !== "EEXIST") return false;
    }
    try {
      if (Date.now() - lstatSync(marker).mtimeMs < PR_REFRESH_MS) return false;
      unlinkSync(marker);
    } catch {
      return false;
    }
  }
  return false;
}

/** `env` without git's per-repo variables (a hook's GIT_DIR would point git -C elsewhere). */
const gitFreeEnv = (env) =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/.test(k)));

/** The branch checked out in this checkout, or "" (detached, or no git). */
function currentBranch(env) {
  try {
    return execFileSync("git", ["-C", CHECKOUT, "branch", "--show-current"], {
      encoding: "utf8",
      timeout: 5000,
      env: gitFreeEnv(env),
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
  } catch {
    return "";
  }
}

/** `--queue` output: the holder, then each waiter in order (checkout, kind, how long). */
export function queueLines({ holder, waiters, openPrs = null }, now = Date.now()) {
  const rows = [];
  if (holder) {
    const since = Date.parse(holder.since);
    rows.push([
      "running",
      typeof holder.checkout === "string" ? basename(holder.checkout) : "?",
      typeof holder.kind === "string" ? holder.kind : "unknown",
      "",
      Number.isFinite(since) ? `for ${duration(now - since)}` : "",
    ]);
  }
  const stopped = waiters.filter((w) => w.stopped);
  for (const [i, w] of [...eligible(waiters), ...stopped].entries()) {
    rows.push([
      w.stopped ? "stopped" : placeText(i).replace(/ in line$/, ""),
      String(w.checkout),
      String(w.kind),
      inPrGroup(w, openPrs) ? "PR" : "",
      `waiting ${duration(now - w.since)}`,
    ]);
  }
  if (rows.length === 0) return ["no heavy job is running or waiting"];
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => r[c].length)));
  return rows.map((r) =>
    r
      .map((cell, c) => cell.padEnd(widths[c]))
      .filter((_, c) => widths[c] > 0) // no PR column when no waiter has one
      .join("  ")
      .trimEnd(),
  );
}

/** Registers this process as a waiter; `order()` re-reads the queue, `leave()` unregisters. */
function joinQueue(lock, me, env) {
  const dir = waitersDir(lock);
  ensureWaitersDir(dir);
  const file = join(dir, `${me.pid}.json`);
  const write = () => {
    const tmp = join(dir, `.${me.pid}.tmp`);
    try {
      unlinkSync(tmp);
    } catch {}
    writeFileSync(tmp, JSON.stringify(me), { flag: "wx" }); // wx: never through a planted link
    renameSync(tmp, file);
  };
  const leave = () => {
    process.off("exit", leave);
    try {
      if (JSON.parse(readFileSync(file, "utf8")).pid === me.pid) unlinkSync(file);
    } catch {}
  };
  write();
  process.on("exit", leave);
  return {
    order: () => {
      const live = readWaiters(lock);
      // our own entry went (removed by hand, or by a reader that saw it half replaced): back in
      if (!live.some((w) => w.pid === me.pid)) {
        write();
        live.push(me);
      }
      const { priority, openPrs } = orderInputs(env);
      return orderWaiters(live, priority, openPrs);
    },
    leave,
  };
}

/** Reads `stream` line by line: `next()` resolves to the next line, or null once it has ended. */
function lineReader(stream) {
  let buf = "";
  let ended = false;
  const lines = [];
  let waiting = null;
  const flush = () => {
    if (waiting && (lines.length > 0 || ended)) {
      const w = waiting;
      waiting = null;
      w(lines.length > 0 ? lines.shift() : null);
    }
  };
  stream.on("data", (d) => {
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      lines.push(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
    flush();
  });
  stream.on("end", () => {
    ended = true;
    flush();
  });
  stream.on("close", () => {
    ended = true;
    flush();
  });
  return () =>
    new Promise((r) => {
      waiting = r;
      flush();
    });
}

// The lock holder, a detached sh with the lock file on fd 9. For each "try" on its stdin it
// waits up to 1 s for the lock: "busy" if another process kept it, else it says "locked" and
// keeps it. Waiting in flock (not polling with -n) gives the first in line the same chance as a
// waiter still on the old script, which blocks in flock and is woken the moment the lock goes.
// Our process decides when to try (its turn in the queue); a closed stdin or anything else while
// waiting ends the holder without the lock (exit 4). Once locked it reads, line by line, the
// process groups of the work it guards (`<pgid> [<leader start>]` to add one, `forget <pgid>` to
// drop one that has ended) until "done". If our process dies first, stdin closes without "done":
// every group still guarded gets SIGTERM, then SIGKILL, and only then does the lock go. Groups 0
// and 1 (which would mean our own group and every process) are never taken. A group whose number
// now belongs to another process (its leader's start time differs from the one it was told) is
// never signalled: while any member of our group lives, Linux gives its number to no one else,
// so a live leader with another start means our group is gone and the number was reused.
const HOLDER_SCRIPT = `exec 9>>"$1" || exit 3
while :; do
  IFS= read -r cmd || exit 4
  [ "$cmd" = try ] || exit 4
  "$2" -w 1 9 && break
  echo busy
done
echo locked
pgs=" "
while IFS= read -r line; do
  case $line in
    done) exit 0 ;;
    "forget "*)
      n=\${line#forget }
      kept=" "
      for e in $pgs; do [ "\${e%%:*}" = "$n" ] || kept="$kept$e "; done
      pgs=$kept ;;
    *[!0-9\\ ]*) ;;
    *)
      p=\${line%% *}
      t=\${line#"$p"}
      t=\${t# }
      case $p in ""|0|1) ;; *) pgs="$pgs$p:$t " ;; esac ;;
  esac
done
ours() {
  want=$2
  [ -n "$want" ] || return 0
  { IFS= read -r st < "/proc/$1/stat"; } 2>/dev/null || return 0
  set -- \${st##*") "}
  [ "\${20}" = "$want" ]
}
live=" "
for e in $pgs; do ours "\${e%%:*}" "\${e#*:}" && live="$live\${e%%:*} "; done
pgs=$live
[ "$pgs" = " " ] && exit 0
for p in $pgs; do kill -TERM -"$p" 2>/dev/null; done
i=0
while [ $i -lt 50 ]; do
  left=
  for p in $pgs; do kill -0 -"$p" 2>/dev/null && left=1; done
  [ -n "$left" ] || break
  sleep 0.2
  i=$((i + 1))
done
for p in $pgs; do kill -KILL -"$p" 2>/dev/null; done`;

/** How often a waiter not first in line re-reads the queue (the first waits in flock, 1 s). */
const POLL_MS = 1000;

/** The longest wait for the lock, in seconds: KINETIC_HEAVY_LOCK_WAIT_S, else `fallback`. */
export function maxWaitS(env = process.env, fallback = DEFAULT_MAX_WAIT_S) {
  const raw = env.KINETIC_HEAVY_LOCK_WAIT_S;
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** A process group the holder may be told to end: a whole number above 1. */
const isGroup = (pgid) => Number.isInteger(pgid) && pgid > 1;

/**
 * Takes the machine-wide lock for this process. Resolves to { mode, release, guard, unguard }:
 * `guard(pgid)` hands the holder a process group to end if this process dies holding the lock,
 * `unguard(pgid)` takes back one that has ended (its number may be reused). Start children with
 * `spawnGuarded`, which guards them before they run. Sets
 * KINETIC_HEAVY_LOCK_HELD in process.env, so children run under it do not lock again. Waits in
 * the queue as a job of `kind` (KINDS); only the first in line tries the lock. Rejects with
 * `code: "GAVE_UP"` after `maxWait` seconds (0: no limit), with a message that says what to do.
 */
export async function acquireHeavyLock({
  env = process.env,
  command = process.argv.slice(1).join(" "),
  kind = "other",
  since = Date.now(),
  maxWait = maxWaitS(env),
  log = (line) => console.error(line),
} = {}) {
  if (!KINDS.includes(kind)) throw new Error(`unknown kind of job ${kind} (${KINDS.join(", ")})`);
  const flock = process.platform === "win32" ? null : findOnPath("flock", env);
  const plan = lockPlan({ env, platform: process.platform, flock });
  const none = {
    mode: plan.mode,
    release: async () => {},
    guard: async (pgid) => isGroup(pgid),
    unguard: async () => {},
  };
  if (plan.mode === "skip" || plan.mode === "held") return none;
  if (plan.mode === "unlocked") {
    log(plan.notice);
    env[HELD_VAR] = "unlocked"; // nested runs neither lock nor repeat the notice
    return none;
  }
  const lock = lockFile(env);
  checkLockPath(lock);
  const queue = joinQueue(
    lock,
    {
      pid: process.pid,
      procStart: procStart(process.pid),
      checkout: basename(CHECKOUT),
      kind,
      branch: currentBranch(env),
      since,
    },
    env,
  );
  const holder = spawn("/bin/sh", ["-c", HOLDER_SCRIPT, "sh", lock, flock], {
    stdio: ["pipe", "pipe", "inherit"],
    detached: true, // outlives a kill of our process group, to clean up after us
  });
  const exited = new Promise((r) => {
    holder.on("exit", (code) => r(code));
    holder.on("error", (e) => r(e));
  });
  holder.stdin.on("error", () => {}); // a holder that already exited: its exit says why
  const next = lineReader(holder.stdout);
  const reportMs = (Number(env.KINETIC_HEAVY_LOCK_REPORT_S) || 30) * 1000;
  // a signal while waiting: leave the queue, then die of it as we would have
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const onSignal = (s) => {
    queue.leave();
    for (const x of signals) process.off(x, onSignal);
    process.kill(process.pid, s);
  };
  for (const s of signals) process.on(s, onSignal);
  const t0 = Date.now();
  try {
    let lastPlace = null;
    let lastReport = 0;
    let holderSeen = Date.now();
    for (;;) {
      const order = queue.order();
      if (readHolder(lock)) holderSeen = Date.now();
      // the place among those who can take a turn (a stopped waiter is passed over)
      const place = eligible(order).findIndex((w) => w.pid === process.pid);
      let waited = false;
      if (turnToTry(order, process.pid, Date.now() - holderSeen)) {
        waited = true;
        holder.stdin.write("try\n");
        const line = await next();
        if (line === "locked") break;
        if (line !== "busy") {
          const why = await exited;
          throw new Error(`could not take the lock ${lock} (${why?.message ?? `exit ${why}`})`);
        }
      }
      const now = Date.now();
      if (lastPlace === null) {
        log(waitingLine(readHolder(lock), undefined, place));
        lastReport = now;
      } else if (place !== lastPlace || now - lastReport >= reportMs) {
        log(waitingLine(readHolder(lock), now - t0, place));
        lastReport = now;
      }
      lastPlace = place;
      refreshPrCache(env); // only a job that has to wait looks for open pull requests
      if (maxWait > 0 && now - t0 >= maxWait * 1000) {
        const who = waitingLine(readHolder(lock)).replace(/^waiting for /, "");
        throw Object.assign(
          new Error(
            `gave up after ${duration(maxWait * 1000)} waiting for ${who}. Nothing was run. ` +
              "Wait for that run to end, then try again (KINETIC_HEAVY_LOCK_WAIT_S sets " +
              "the longest wait, 0 waits for ever).",
          ),
          { code: "GAVE_UP" },
        );
      }
      if (!waited) await new Promise((r) => setTimeout(r, POLL_MS));
    }
  } catch (e) {
    holder.stdin.end();
    throw e;
  } finally {
    for (const s of signals) process.off(s, onSignal);
    queue.leave();
  }
  holder.removeAllListeners("exit");
  const record = {
    pid: process.pid,
    start: procStart(process.pid),
    checkout: CHECKOUT,
    kind,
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
  const tell = (line) =>
    new Promise((r) => {
      if (holder.stdin.writableEnded) r(false);
      else holder.stdin.write(`${line}\n`, (err) => r(!err));
    });
  // the record goes with the lock, also when this process exits without releasing
  const dropRecord = () => {
    try {
      if (JSON.parse(readFileSync(holderPath, "utf8")).pid === process.pid) unlinkSync(holderPath);
    } catch {}
  };
  process.on("exit", dropRecord);
  return {
    mode: "flock",
    /**
     * Tells the holder a group to end if this process dies. Resolves true once it has been
     * told (the work may start then), false if it could not be: the holder is gone, the lock
     * was released (a memory wait lets it go and takes a new one), or `pgid` is not a group.
     * `start` is the leader's start time (procStart, read now), so the holder never signals a
     * process that has the number later.
     */
    guard: (pgid, start = procStart(pgid)) => {
      if (!isGroup(pgid)) return Promise.resolve(false);
      return tell(/^\d+$/.test(start ?? "") ? `${pgid} ${start}` : String(pgid));
    },
    /** Takes back a group that has ended, so a later process given its number is never hit. */
    unguard: async (pgid) => {
      if (isGroup(pgid)) await tell(`forget ${pgid}`);
    },
    /** Lets the lock go; resolves once the holder has been told (before a process.exit). */
    release: () => {
      dropRecord();
      process.off("exit", dropRecord);
      delete env[HELD_VAR];
      return new Promise((r) => {
        if (holder.stdin.writableEnded) r();
        else holder.stdin.end("done\n", r);
      });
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

// Starts a POSIX command behind a gate: sh waits for "go" on fd 3, then execs the command (same
// pid, so its process group is known before it runs). The owner says "go" only once the lock's
// holder knows that group; if the owner dies first, fd 3 closes and the command never runs.
const GATE_SCRIPT = `IFS= read -r go <&3 && [ "$go" = go ] || exit 1
exec 3<&-
command -v "$1" >/dev/null || { echo "could not start $1: not found" >&2; exit 127; }
exec "$@"`;

let guardedSpawns = 0;
/**
 * Test seam: KINETIC_TEST_STOP_BEFORE_GUARD=N stops this process (SIGSTOP) at its Nth guarded
 * start, after the spawn and before the guard, so a test can kill it at that exact moment.
 */
const STOP_VAR = "KINETIC_TEST_STOP_BEFORE_GUARD";
function testStop() {
  guardedSpawns++;
  if (Number(process.env[STOP_VAR]) === guardedSpawns) process.kill(process.pid, "SIGSTOP");
}

/** `env` without the test seam: it stops only the owner it was set for, never its children. */
const withoutTestStop = (env) => {
  const { [STOP_VAR]: _stop, ...rest } = env;
  return rest;
};

/** `stdio` as spawn takes it, with fd 3 a pipe for the gate. */
function gateStdio(stdio = "pipe") {
  const three = typeof stdio === "string" ? [stdio, stdio, stdio] : [...stdio];
  if (three.length !== 3) throw new Error("spawnGuarded takes stdin, stdout and stderr only");
  return [...three, "pipe"];
}

/**
 * Starts a child of a lock owner so that it never runs unguarded: `spawn(file, args, opts)`, but
 * while this process holds the lock (`lock` from acquireHeavyLock or lockWithMemory: the one held
 * now, not one let go) the child runs in its own process group and starts only once the lock's
 * holder has been told that group. A kill of this process at any moment, SIGKILL included, then
 * ends the child too before the lock goes, or keeps it from starting. Returns { child, group,
 * started }: `group` is the child's process group when it leads its own (signal it with
 * `signalGuarded`), else null; `started` resolves true once it may run, false if the holder could
 * not be told (it then exits 1 without running, and says why). Without the lock here (CI, an
 * outer owner holds it, Windows) it is a plain spawn: an outer owner's guard covers it, and
 * Windows has no lock. `beforeGuard` runs between the spawn and the guard (tests stop there).
 */
export function spawnGuarded(lock, file, args, opts = {}, { beforeGuard = testStop } = {}) {
  if (lock.mode !== "flock" || process.platform === "win32") {
    const child = spawn(file, args, { ...opts, env: withoutTestStop(opts.env ?? process.env) });
    const group = opts.detached && process.platform !== "win32" ? (child.pid ?? null) : null;
    return { child, group, started: Promise.resolve(true) };
  }
  const child = spawn("/bin/sh", ["-c", GATE_SCRIPT, "sh", file, ...args], {
    ...opts,
    env: withoutTestStop(opts.env ?? process.env),
    stdio: gateStdio(opts.stdio),
    detached: true,
  });
  const gate = child.stdio[3];
  gate?.on("error", () => {}); // a gate already gone: its exit says why
  if (!child.pid) return { child, group: null, started: Promise.resolve(false) };
  beforeGuard();
  const started = lock.guard(child.pid).then((guarded) => {
    if (guarded) gate?.end("go\n");
    else {
      // nothing could end it if we died, and the lock may be gone with its holder: never run
      console.error(`could not start ${file}: the heavy lock's holder is gone, so it was not run`);
      gate?.end();
    }
    return guarded;
  });
  return { child, group: child.pid, started };
}

/** Sends `sig` to a child from spawnGuarded: its whole group when it leads one. Never throws. */
export function signalGuarded({ child, group }, sig) {
  try {
    if (group) process.kill(-group, sig);
    else child.kill(sig);
  } catch {}
}

/**
 * Runs `argv` while holding `lock` (from acquireHeavyLock), as the CLI does, and exits with its
 * exit code. On POSIX the command runs in its own process group, and only after the lock's
 * holder has been told that group (spawnGuarded), so a kill of this process at any moment
 * (SIGKILL included) ends the command too, or keeps it from starting. `beforeGuard` runs after
 * the spawn and before the guard (tests use it to stop this process at that moment).
 */
export async function runCommand(argv, lock, { beforeGuard } = {}) {
  const win = process.platform === "win32";
  // On Windows, a program directly and a .cmd shim (npm) through cmd.exe (winSpawn).
  let run;
  try {
    if (win) {
      const w = winSpawn(argv);
      run = w.shell
        ? spawnGuarded(lock, w.file, [], { stdio: "inherit", env: process.env, shell: true })
        : spawnGuarded(lock, w.file, w.args, { stdio: "inherit", env: process.env });
    } else {
      run = spawnGuarded(
        lock,
        argv[0],
        argv.slice(1),
        // its own process group either way, so the holder can end the whole command
        { stdio: "inherit", env: process.env, detached: true },
        beforeGuard ? { beforeGuard } : {},
      );
    }
  } catch (e) {
    console.error(e.message);
    await lock.release();
    process.exit(1);
  }
  const { child } = run;
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => signalGuarded(run, s));
  child.on("error", (e) => {
    console.error(`could not start ${argv[0]}: ${e.message}`);
    process.exit(1);
  });
  child.on("exit", async (code, sig) => {
    await lock.release();
    if (code !== null) process.exit(code);
    process.exit(128 + (osConstants.signals[sig] ?? 1));
  });
  await run.started;
}

if (isMain(import.meta.url)) {
  const usage =
    "usage: node scripts/heavy-lock.mjs [--kind commit|files|suite|other] <command> [args...]\n" +
    "       node scripts/heavy-lock.mjs --queue";
  let argv = process.argv.slice(2);
  if (argv[0] === "--queue" && argv.length === 1) {
    for (const line of queueLines(readQueue())) console.log(line);
    process.exit(0);
  }
  let kind = "other";
  if (argv[0] === "--kind") {
    kind = argv[1];
    argv = argv.slice(2);
    if (!KINDS.includes(kind)) {
      console.error(usage);
      process.exit(2);
    }
  }
  if (argv.length === 0) {
    console.error(usage);
    process.exit(2);
  }
  let lock;
  try {
    lock = await acquireHeavyLock({ command: argv.join(" "), kind });
  } catch (e) {
    console.error(e.message);
    process.exit(e.code === "GAVE_UP" ? GAVE_UP : 1);
  }
  await runCommand(argv, lock);
}
