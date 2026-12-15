// One machine-wide lock for heavy jobs (check:fast, the Electron integration runs), so several
// worktrees on one machine take turns instead of running the machine out of memory together.
// Usage: node scripts/heavy-lock.mjs [--kind commit|files|suite|other] [--estimate MIN]
//          [--long "<reason>"] [--needed-by "<what waits on it>"] <command> [args...]
//          (runs the command while holding it)
//        node scripts/heavy-lock.mjs status   (read-only: the holder, its estimate, the queue)
//        node scripts/heavy-lock.mjs extend "<reason>" [--minutes N]   (re-justify a hold)
// The lock file does not depend on the checkout or TMPDIR, so every checkout and worktree
// shares it. Skipped in CI. Re-entrant: a command run under the lock sees
// KINETIC_HEAVY_LOCK_HELD and does not lock again. Uses flock(1) on Linux; elsewhere (Windows,
// macOS) the command runs unlocked, with a notice (by design, see the guide). Waits at most
// KINETIC_HEAVY_LOCK_WAIT_S (default 20 min for a command; 0 waits for ever), repeating who it
// waits for every 30 s and whenever its place in line changes.
// Waiters queue in <lock>.waiters/ and take turns in the order of `orderWaiters`: branches with
// an open pull request first, then the controller's priority list (priorityPath), then the kind
// of job, then arrival. Every hold states an estimate (over 30 min needs a reason); a holder
// that runs in units (the stress runner's runs, the integration runner's files) gives way at
// each unit boundary to waiting work (`giveWayTo`), unless other work needs it.
// Guide: docs/guide/parallel-work.md
import { execFile, execFileSync, spawn } from "node:child_process";
import {
  accessSync,
  appendFileSync,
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
import {
  availableParallelism,
  freemem,
  homedir,
  constants as osConstants,
  tmpdir,
  totalmem,
} from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./is-main.mjs";

/** The checkout this script belongs to (shown to whoever waits for us). */
export const CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const HELD_VAR = "KINETIC_HEAVY_LOCK_HELD";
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

const MIN_MS = 60_000;
/**
 * A hold's estimate when nothing better is known: the kind's typical time. A job run before
 * uses the time it took last (`lastDuration`); a caller may pass its own (`--estimate`).
 */
export const DEFAULT_ESTIMATE_MS = {
  commit: 5 * MIN_MS,
  files: 10 * MIN_MS,
  suite: 15 * MIN_MS,
  other: 30 * MIN_MS,
};
/**
 * An estimate over this needs a reason (`--long`). Only an estimate given outright
 * (`--estimate`) by a job with units is refused without one; an estimate worked out from
 * recorded times, or any job without units, gets a warning instead, so one slow run never locks
 * a job out (it could never record a shorter time).
 */
export const CAP_MS = 30 * MIN_MS;
/** Past its estimate (and extensions) by this much, a hold must re-justify (`extend`). */
export const OVERDUE_GRACE_MS = 10 * MIN_MS;
/** `extend` adds this many minutes unless told otherwise, and at most MAX_EXTEND_MIN. */
export const DEFAULT_EXTEND_MIN = 15;
export const MAX_EXTEND_MIN = 30;

/**
 * A recorded time with room for a slower run: the larger of 1.5 times it and it plus 10 min. An
 * estimate equal to the last time would stop a run that is only a little slower, failing it for
 * a reason that has nothing to do with the code.
 */
export const withMargin = (ms) => Math.max(ms * 1.5, ms + 10 * MIN_MS);

/**
 * The estimate for a job of `kind`: `lastMs` (the last recorded time) with a margin
 * (`withMargin`) if usable, else the kind's typical time.
 */
export function estimateFor(kind, lastMs) {
  if (Number.isFinite(lastMs) && lastMs > 0) return withMargin(lastMs);
  return DEFAULT_ESTIMATE_MS[kind] ?? DEFAULT_ESTIMATE_MS.other;
}

/**
 * What the cap says about a hold: null when it is within the cap or has a reason; else
 * { refuse: true, message } for an estimate given outright by a job with units, or
 * { refuse: false, message } (a warning) for a worked-out estimate or a job without units.
 */
export function capProblem({ estimateMs, longReason, explicit = true, units = true }) {
  if (estimateMs <= CAP_MS || (typeof longReason === "string" && longReason.trim())) return null;
  const min = Math.ceil(estimateMs / MIN_MS);
  if (explicit && units)
    return {
      refuse: true,
      message:
        `this hold's estimate of ${min} min is over the 30 min cap. Say why it needs longer ` +
        'with --long "<reason>" (logged and shown in status), or run less at once.',
    };
  return {
    refuse: false,
    message:
      `heavy-lock: this hold's estimate of ${min} min is over the 30 min cap` +
      `${explicit ? "" : " (worked out from recorded times)"}; it goes ahead. Next time say why ` +
      'with --long "<reason>".',
  };
}

/** The cache folder of the lock's own files (times, log): $XDG_CACHE_HOME/kinetic. */
const cacheDir = (env) => join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "kinetic");

/** The last time each job took: $XDG_CACHE_HOME/kinetic/heavy-lock-times.json. */
export const durationsPath = (env = process.env) => join(cacheDir(env), "heavy-lock-times.json");
/** The log of long holds, needed-by holds, extensions, give-ways and overdue stops. */
export const lockLogPath = (env = process.env) => join(cacheDir(env), "heavy-lock.log");

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** Writes `data` as JSON by a temp file and rename (a reader never sees half of it). */
function writeJsonFile(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    unlinkSync(tmp);
  } catch {}
  writeFileSync(tmp, JSON.stringify(data), { flag: "wx" }); // wx: never through a planted link
  renameSync(tmp, file);
}

/** The times file as a plain object ({} when missing, unreadable or not an object). */
function readTimes(env) {
  const all = readJson(durationsPath(env));
  return all !== null && typeof all === "object" && !Array.isArray(all) ? all : {};
}

/** The time job `key` took when it last ran to the end, in ms, or null. */
export function lastDuration(key, env = process.env) {
  const ms = readTimes(env)[key]?.ms;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** Records the time job `key` took (a lost race between two writers only loses one record). */
export function recordDuration(key, ms, env = process.env) {
  if (!key || !Number.isFinite(ms) || ms <= 0) return;
  try {
    const all = readTimes(env);
    all[key] = { ms: Math.round(ms), at: Date.now() };
    // keep the 200 most recent jobs
    const kept = Object.entries(all)
      .sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0))
      .slice(0, 200);
    writeJsonFile(durationsPath(env), Object.fromEntries(kept));
  } catch {}
}

/** Appends one line to the lock's log. Never fails the job. */
export function logEvent(env, event, fields = {}) {
  try {
    mkdirSync(dirname(lockLogPath(env)), { recursive: true });
    const parts = Object.entries(fields)
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
    appendFileSync(
      lockLogPath(env),
      `${new Date().toISOString()} ${event} ${parts.join(" ")}\n`.replace(/ \n$/, "\n"),
    );
  } catch {}
}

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
 * the priority list (unlisted after every listed one in its group), then a job that gave way
 * between its units (`resumed`: it goes back to the front of its rank), then by kind (KINDS
 * order), then first come, then pid.
 */
export function orderWaiters(waiters, priorityText, openPrs = null) {
  const names = parsePriority(priorityText);
  const group = (w) => (inPrGroup(w, openPrs) ? 0 : 1);
  const rank = (w) => rankIn(names, w);
  const back = (w) => (w.resumed === true ? 0 : 1);
  const kind = (w) => {
    const i = KINDS.indexOf(w.kind);
    return i < 0 ? KINDS.length : i; // a newer script's kind: after every known one
  };
  const since = (w) => (Number.isFinite(w.since) ? w.since : Number.MAX_SAFE_INTEGER);
  return [...waiters].sort(
    (a, b) =>
      group(a) - group(b) ||
      rank(a) - rank(b) ||
      back(a) - back(b) ||
      kind(a) - kind(b) ||
      since(a) - since(b) ||
      a.pid - b.pid,
  );
}

/** Whether a waiter's branch has an open pull request (by the cached list). */
export const inPrGroup = (w, openPrs) => Boolean(openPrs && w.branch && openPrs.has(w.branch));

/** A job's line in the priority list (`names`), or names.length when it is not listed. */
const rankIn = (names, w) => {
  const i = names.indexOf(w.checkout);
  return i < 0 ? names.length : i;
};

/**
 * Whether job `a` ranks above job `b` by priority alone: the open-PR group, then the list. Kind
 * and arrival are tie-breaks for the queue, not priority.
 */
function outranks(a, b, names, openPrs) {
  const ga = inPrGroup(a, openPrs) ? 0 : 1;
  const gb = inPrGroup(b, openPrs) ? 0 : 1;
  return ga < gb || (ga === gb && rankIn(names, a) < rankIn(names, b));
}

/**
 * Why other work depends on a holder, so it does not give way to lower-ranked work, or null.
 * `holder.checkout` is the folder name. Marked with --needed-by, or counted as needed without
 * it: a branch with an open pull request, or the top line of the priority list.
 */
export function holderNeeded(holder, priorityText, openPrs = null) {
  if (typeof holder.neededBy === "string" && holder.neededBy.trim())
    return `needed by "${holder.neededBy}"`;
  if (inPrGroup(holder, openPrs)) return "an open pull request";
  const names = parsePriority(priorityText);
  if (names.length > 0 && names[0] === holder.checkout) return "the top of the priority list";
  return null;
}

/**
 * The waiting jobs a holder lets through at a unit boundary, in queue order: every one that can
 * take a turn, or, when other work needs the holder (`holderNeeded`), only those that rank
 * above it. `order` is the queue from orderWaiters (and markYielding); `availableMb`, the memory
 * available now, lets a waiter marked as waiting for memory through once its need fits (as
 * `eligible`). Pure.
 */
export function giveWayTo(holder, order, priorityText, openPrs = null, availableMb = null) {
  const waiting = eligible(order, availableMb).filter((w) => w.pid !== holder.pid);
  if (!holderNeeded(holder, priorityText, openPrs)) return waiting;
  const names = parsePriority(priorityText);
  return waiting.filter((w) => outranks(w, holder, names, openPrs));
}

/**
 * Marks each waiter that gave way and still waits for a job it let through (`yieldingTo`: that
 * job holds the lock, or waits and can take a turn): it is `yielding`, so not eligible yet.
 * A job it let through that is gone or stopped no longer holds it back. Pure.
 */
export function markYielding(order, holderPid) {
  const turnTakers = new Set(order.filter((w) => !w.stopped).map((w) => w.pid));
  if (Number.isInteger(holderPid)) turnTakers.add(holderPid);
  return order.map((w) => {
    const blocked =
      Array.isArray(w.yieldingTo) && w.yieldingTo.some((p) => p !== w.pid && turnTakers.has(p));
    return blocked ? { ...w, yielding: true } : w;
  });
}

/**
 * A hold's times at `now`: time held (minus time given way to others), the estimate, minutes
 * added by `extend` (`entries`), and its state: "on time", "past estimate" (up to
 * OVERDUE_GRACE_MS past), "overdue" (must re-justify), or null for a record without an
 * estimate (an older script's). Pure.
 */
export function holdTimes(holder, entries, now) {
  const since = Date.parse(holder?.since);
  const heldMs = Number.isFinite(since)
    ? Math.max(0, now - since - (Number(holder.pausedMs) || 0))
    : 0;
  const extendMs = (entries ?? []).reduce((t, e) => t + (Number(e?.minutes) || 0) * MIN_MS, 0);
  const estimateMs = Number(holder?.estimateMs);
  if (!Number.isFinite(estimateMs) || estimateMs <= 0)
    return { heldMs, estimateMs: null, extendMs, dueMs: null, limitMs: null, state: null };
  const dueMs = estimateMs + extendMs;
  const limitMs = dueMs + OVERDUE_GRACE_MS;
  const state = heldMs <= dueMs ? "on time" : heldMs <= limitMs ? "past estimate" : "overdue";
  return { heldMs, estimateMs, extendMs, dueMs, limitMs, state };
}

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
      (r.resumed === undefined || typeof r.resumed === "boolean") &&
      (r.yieldingTo === undefined ||
        (Array.isArray(r.yieldingTo) && r.yieldingTo.every((p) => Number.isInteger(p)))) &&
      (r.procStart === undefined || r.procStart === null || typeof r.procStart === "string");
    const ok = valid && d.alive(r.pid) && (!r.procStart || d.start(r.pid) === r.procStart);
    const state = ok ? d.state?.(r.pid) : null;
    if (!ok || state === "Z") stale.push(r);
    else live.push(state === "T" || state === "t" ? { ...r, stopped: true } : r);
  }
  return { live, stale };
}

/**
 * The waiters that can take a turn now, in order: not stopped, not waiting after giving way, and
 * not waiting for memory it still lacks (one marked `memWait` is eligible again once its need
 * fits in `availableMb`, so the order holds; until then a job that needs less may go first).
 */
export const eligible = (order, availableMb = null) =>
  order.filter(
    (w) =>
      !w.stopped &&
      !w.yielding &&
      (!waitsForMemory(w) || (availableMb !== null && w.memWait.needMb <= availableMb)),
  );

/** With no live holder for this long, every eligible waiter tries too (backstop). */
export const NO_HOLDER_BACKSTOP_MS = 10_000;

/**
 * Whether waiter `pid` tries the lock now, given the queue `order`: the first eligible one
 * does; once this waiter has seen no live holder record for NO_HOLDER_BACKSTOP_MS, every
 * eligible one does (those ahead are stuck in a way the queue cannot see; flock still lets
 * only one in). Pure.
 */
export function turnToTry(order, pid, noHolderMs, availableMb = null) {
  const i = eligible(order, availableMb).findIndex((w) => w.pid === pid);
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
  // macOS: Homebrew's flock(1) exists, but the holder's process checks read /proc, which macOS lacks
  if (platform === "darwin")
    return {
      mode: "unlocked",
      notice: "macOS has no /proc, so heavy Kinetic jobs are not serialized across checkouts",
    };
  if (flock) return { mode: "flock" };
  return {
    mode: "unlocked",
    notice:
      platform === "win32"
        ? "Windows has no flock, so heavy Kinetic jobs are not serialized across checkouts"
        : "flock(1) was not found, so heavy Kinetic jobs are not serialized across checkouts",
  };
}

/** A wait's length as the wait lines say it: `45 s`, `5 min 0 s`. */
export const duration = (ms) => {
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

/**
 * The waiter records in the queue folder: live ones (stale ones are removed on the way, unless
 * `prune` is false: `status` only reads).
 */
function readWaiters(lock, prune = true) {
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
    else if (prune) {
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

/**
 * The holder (if live), the live waiters in the order they get the lock, and the PR set. Never
 * joins the queue; with `prune` false (status) it also leaves stale entries for a waiter to
 * remove.
 */
export function readQueue(env = process.env, { prune = true } = {}) {
  const lock = lockFile(env);
  const { priority, openPrs } = orderInputs(env);
  const holder = readHolder(lock);
  return {
    holder,
    waiters: markYielding(orderWaiters(readWaiters(lock, prune), priority, openPrs), holder?.pid),
    openPrs,
    priority,
  };
}

/** Where `extend` records a hold's extensions (one writer: the holder's own checkout). */
const extendFile = (lock) => `${lock}.extend.json`;

/** The extensions of `holder`'s hold ([] for another hold's file, or none). */
export function readExtends(lock, holder) {
  const x = readJson(extendFile(lock));
  if (!x || !holder || x.pid !== holder.pid || x.start !== holder.start) return [];
  if (!Array.isArray(x.entries)) return [];
  return x.entries.filter(
    (e) => e && Number.isFinite(e.minutes) && e.minutes > 0 && typeof e.reason === "string",
  );
}

/**
 * `extend`: re-justifies the hold of this checkout by `minutes`, with `reason` (logged, shown in
 * status). Resolves { code, message }; refuses when nothing holds the lock, or another
 * checkout does.
 */
export function extendHold(env, { reason, minutes: mins }, now = Date.now()) {
  const lock = lockFile(env);
  const holder = readHolder(lock);
  if (!holder)
    return { code: 1, message: "no job holds the heavy lock, so there is nothing to extend" };
  if (holder.checkout !== CHECKOUT)
    return {
      code: 1,
      message:
        `the heavy lock is held by ${basename(String(holder.checkout))} (pid ${holder.pid}), ` +
        "not by this checkout: run extend from the checkout whose job it is",
    };
  const entries = [...readExtends(lock, holder), { at: now, minutes: mins, reason }];
  writeJsonFile(extendFile(lock), { pid: holder.pid, start: holder.start, entries });
  logEvent(env, "extend", {
    checkout: basename(CHECKOUT),
    pid: holder.pid,
    minutes: `${mins} min`,
    reason,
  });
  const t = holdTimes(holder, entries, now);
  const left =
    t.limitMs === null ? "" : `; it must re-justify again in ${duration(t.limitMs - t.heldMs)}`;
  return { code: 0, message: `extended the hold by ${mins} min (${reason})${left}` };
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
export function queueLines(
  { holder, waiters, openPrs = null, availableMb = null },
  now = Date.now(),
) {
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
  // a memory waiter shows the memory available now (`availableMb`), not what it last saw
  const ready = eligible(waiters, availableMb);
  const memory = waiters.filter(
    (w) => waitsForMemory(w) && !w.stopped && !w.yielding && !ready.includes(w),
  );
  const yielding = waiters.filter((w) => w.yielding && !w.stopped);
  const stopped = waiters.filter((w) => w.stopped);
  for (const [i, w] of [...ready, ...memory, ...yielding, ...stopped].entries()) {
    const waitingFor = memory.includes(w)
      ? `, for memory: ${availableMb ?? w.memWait.haveMb} MB available, needs ${w.memWait.needMb} MB`
      : "";
    rows.push([
      w.stopped
        ? "stopped"
        : w.yielding
          ? "gave way"
          : waitingFor
            ? "memory"
            : placeText(i).replace(/ in line$/, ""),
      String(w.checkout),
      String(w.kind),
      inPrGroup(w, openPrs) ? "PR" : "",
      `waiting ${duration(now - w.since)}${waitingFor}`,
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

const minutes = (ms) => `${Math.round(ms / MIN_MS)} min`;

/**
 * `status` output: the queue table (as --queue), then the holder's details: pid, checkout and
 * branch, command, estimate and extensions, time held and state, the long and needed-by
 * reasons, each extension's reason, and its progress. Pure.
 */
export function statusLines(
  { holder, extendEntries = [], waiters, openPrs = null, priority = "", availableMb = null },
  now,
) {
  const lines = queueLines({ holder, waiters, openPrs, availableMb }, now);
  if (!holder) return lines;
  const name = typeof holder.checkout === "string" ? basename(holder.checkout) : "?";
  const branch = typeof holder.branch === "string" && holder.branch ? ` (${holder.branch})` : "";
  const out = [...lines, "", `holder: pid ${holder.pid}, ${name}${branch}`];
  if (typeof holder.command === "string") out.push(`  command: ${holder.command}`);
  const t = holdTimes(holder, extendEntries, now);
  if (t.state) {
    const ext = t.extendMs > 0 ? ` + ${minutes(t.extendMs)} extended` : "";
    let state = t.state;
    if (state === "overdue")
      state = holder.units
        ? 'overdue: stops at its next unit unless extended (heavy-lock.mjs extend "<reason>")'
        : "overdue (no units: it runs to the end)";
    out.push(`  estimate ${minutes(t.estimateMs)}${ext}, held ${duration(t.heldMs)}: ${state}`);
  } else out.push(`  held ${duration(t.heldMs)} (no estimate: an older copy of the script)`);
  if (holder.longReason) out.push(`  long: ${JSON.stringify(holder.longReason)}`);
  const ranked = { ...holder, checkout: name };
  if (holder.neededBy)
    out.push(
      `  needed by: ${JSON.stringify(holder.neededBy)} (does not give way to lower-ranked work)`,
    );
  else {
    const why = holderNeeded(ranked, priority, openPrs);
    if (why) out.push(`  needed: ${why} (does not give way to lower-ranked work)`);
  }
  for (const e of extendEntries)
    out.push(`  extended ${Number(e.minutes)} min: ${JSON.stringify(String(e.reason))}`);
  if (holder.units === true)
    out.push(`  gives way between units${holder.progress ? `; ${holder.progress}` : ""}`);
  return out;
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
    /** Marks this waiter as waiting for memory ({ haveMb, needMb }), or clears it (null). */
    mark: (memWait) => {
      if (memWait) me.memWait = memWait;
      else delete me.memWait;
      write();
    },
    order: () => {
      const live = readWaiters(lock);
      // our own entry went (removed by hand, or by a reader that saw it half replaced): back in
      if (!live.some((w) => w.pid === me.pid)) {
        write();
        live.push(me);
      }
      const { priority, openPrs } = orderInputs(env);
      return markYielding(orderWaiters(live, priority, openPrs), readHolder(lock)?.pid);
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
// Our process decides when to try (its turn in the queue). Once locked, "unlock" lets the lock
// go and says "unlocked" (a hold giving way between its units), and "try" takes it again. It
// also reads, line by line, the process groups of the work it guards (`<pgid> [<leader
// start>]` to add one, `forget <pgid>` to drop one that has ended), until "done". If our process
// dies first, stdin closes without "done": every group still guarded gets SIGTERM, then
// SIGKILL, and only then does the holder end (and the lock with it). A closed stdin before the
// lock was ever taken, with nothing guarded, ends it with exit 4. Groups 0 and 1 (which would
// mean our own group and every process) are never taken. A group whose number now belongs to
// another process (its leader's start time differs from the one it was told) is never
// signalled, checked before the SIGTERM and again before the SIGKILL: while any member of our
// group lives, Linux gives its number to no one else, so a live leader with another start means
// our group is gone and the number was reused. It ignores SIGPIPE: an owner that dies while
// the holder answers it (a "try" after giving way) closes the pipe the answer goes to, and the
// holder must not die of that before it ends the groups. $3 is the proc folder (a test seam).
// Exported for its tests.
export const HOLDER_SCRIPT = `exec 9>>"$1" || exit 3
trap '' PIPE
proc=\${3:-/proc}
held=
ever=
pgs=" "
while IFS= read -r line; do
  case $line in
    try)
      if "$2" -w 1 9; then held=1; ever=1; echo locked; else echo busy; fi ;;
    unlock)
      "$2" -u 9
      held=
      echo unlocked ;;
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
[ -z "$ever" ] && [ "$pgs" = " " ] && exit 4
ours() {
  want=$2
  [ -n "$want" ] || return 0
  { IFS= read -r st < "$proc/$1/stat"; } 2>/dev/null || return 0
  set -- \${st##*") "}
  [ "\${20}" = "$want" ]
}
mine() {
  live=" "
  for e in $pgs; do ours "\${e%%:*}" "\${e#*:}" && live="$live$e "; done
  pgs=$live
}
mine
[ "$pgs" = " " ] && exit 0
for e in $pgs; do kill -TERM -"\${e%%:*}" 2>/dev/null; done
i=0
while [ $i -lt 50 ]; do
  left=
  for e in $pgs; do kill -0 -"\${e%%:*}" 2>/dev/null && left=1; done
  [ -n "$left" ] || break
  sleep 0.2
  i=$((i + 1))
done
mine
for e in $pgs; do kill -KILL -"\${e%%:*}" 2>/dev/null; done
exit 0`;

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
 * Waits for this process's turn in the queue and takes the lock through `holder` (the sh with
 * the lock file on fd 9). Leaves the queue whatever happens. With `signals`, a signal while
 * waiting leaves the queue, then kills this process with it, as it would have died.
 */
async function waitTurn({
  lock,
  env,
  queue,
  holder,
  next,
  exited,
  maxWait,
  log,
  signals,
  need = null,
  what = "this job",
  memory = memoryNow,
}) {
  const reportMs = (Number(env.KINETIC_HEAVY_LOCK_REPORT_S) || 30) * 1000;
  const sigs = ["SIGINT", "SIGTERM", "SIGHUP"];
  const onSignal = (s) => {
    queue.leave();
    for (const x of sigs) process.off(x, onSignal);
    process.kill(process.pid, s);
  };
  if (signals) for (const s of sigs) process.on(s, onSignal);
  const t0 = Date.now();
  try {
    let lastPlace = null;
    let lastReport = 0;
    let holderSeen = Date.now();
    // while this job's turn has come but memory has not: when that wait began, and the last line
    let memSince = null;
    let memReport = 0;
    let memHave = 0;
    /** Short of memory on its turn: marks this job in the queue and says so (every reportMs). */
    const noteShort = (have) => {
      const now = Date.now();
      memHave = have;
      if (memSince === null || now - memReport >= reportMs) {
        queue.mark({ haveMb: have, needMb: need.needMb });
        log(
          memoryWaitLine({
            haveMb: have,
            need,
            what,
            elapsedMs: memSince === null ? 0 : now - t0,
            biggest: biggestProcesses(),
          }),
        );
        memSince ??= now;
        memReport = now;
      }
    };
    for (;;) {
      const holderNow = readHolder(lock);
      if (holderNow) holderSeen = Date.now();
      const availNow = memory().available;
      const needMb = need?.needMb ?? 0;
      // Memory is judged only with no live holder: a running job's use is what is missing now,
      // and this job waits for it in its place. A marked job that fits again, or sees a holder,
      // drops its mark (#217).
      if (memSince !== null && (holderNow || availNow >= needMb)) {
        queue.mark(null);
        memSince = null;
        lastPlace = null; // back in line: say so again
      }
      // this job's own mark does not take it out of its own turn: it looks again
      const order = queue
        .order()
        .map((w) => (w.pid === process.pid && w.memWait ? { ...w, memWait: undefined } : w));
      // the place among those who can take a turn (a stopped waiter is passed over); none
      // while this job waits for the jobs it gave way to
      const found = eligible(order, availNow).findIndex((w) => w.pid === process.pid);
      const place = found < 0 ? undefined : found;
      let waited = false;
      let myTurn = turnToTry(order, process.pid, Date.now() - holderSeen, availNow);
      // its turn with no holder but not the memory it needs: it stays marked in the queue
      // (passed over until its need fits, so a job that needs less goes first) and says so
      if (!holderNow && needMb > 0 && availNow < needMb && (myTurn || memSince !== null)) {
        myTurn = false;
        noteShort(availNow);
      }
      if (myTurn) {
        waited = true;
        holder.stdin.write("try\n");
        const line = await next();
        if (line === "locked") {
          // the lock came free during the try (the holder just ended): judge memory now, and
          // short of it, let the lock go again and wait marked
          const have = needMb > 0 ? memory().available : null;
          if (have === null || have >= needMb) return;
          holder.stdin.write("unlock\n");
          if ((await next()) !== "unlocked") {
            const why = await exited;
            throw new Error(`could not let the lock ${lock} go (${why?.message ?? `exit ${why}`})`);
          }
          noteShort(have);
        } else if (line !== "busy") {
          const why = await exited;
          throw new Error(`could not take the lock ${lock} (${why?.message ?? `exit ${why}`})`);
        }
      }
      const now = Date.now();
      if (memSince !== null) {
        // the memory line said it
      } else if (lastPlace === null) {
        log(waitingLine(readHolder(lock), undefined, place));
        lastReport = now;
      } else if (place !== lastPlace || now - lastReport >= reportMs) {
        log(waitingLine(readHolder(lock), now - t0, place));
        lastReport = now;
      }
      if (memSince === null) lastPlace = place;
      refreshPrCache(env); // only a job that has to wait looks for open pull requests
      if (maxWait > 0 && now - t0 >= maxWait * 1000) {
        if (memSince !== null)
          throw Object.assign(
            new Error(memoryGiveUp({ haveMb: memHave, need, what, waitedMs: now - t0 })),
            { code: "GAVE_UP" },
          );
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
  } finally {
    for (const s of sigs) process.off(s, onSignal);
    queue.leave();
  }
}

/** A reason given on the command line or in the environment: trimmed text, or undefined. */
const reasonText = (r) => (typeof r === "string" && r.trim() ? r.trim() : undefined);

/** The job key the CLI records its time under: kind and command, the checkout path left out. */
export const cliJobKey = (kind, command) => `cli ${kind} ${command.split(CHECKOUT).join(".")}`;

/**
 * Takes the machine-wide lock for this process. Resolves to { mode, release, guard, unguard,
 * boundary, recordTime, watchOverdue }: `guard(pgid)` hands the holder a process group to end
 * if this process dies holding the lock, `unguard(pgid)` takes back one that has ended (its
 * number may be reused). Start children with `spawnGuarded`, which guards them before they run.
 * Sets KINETIC_HEAVY_LOCK_HELD in process.env, so children run under it do not lock again.
 * Waits in the queue as a job of `kind` (KINDS); only the first in line tries the lock. Rejects
 * with `code: "GAVE_UP"` after `maxWait` seconds (0: no limit), with a message that says what
 * to do.
 *
 * Every hold states an estimate: `estimateMs` (given outright, as --estimate), else
 * KINETIC_HEAVY_LOCK_ESTIMATE_MIN, else `typicalMs` (a caller's worked-out estimate), else the
 * last recorded time of job `key` with a margin, else the kind's typical time
 * (DEFAULT_ESTIMATE_MS). Over CAP_MS without `longReason`, a job with `units` and an estimate
 * given outright rejects with `code: "NEEDS_LONG"` before joining the queue; any other only gets
 * a warning (capProblem). `neededBy` says what waits on this hold, so it does not give way to lower-ranked
 * work. Both also come from KINETIC_HEAVY_LOCK_LONG and KINETIC_HEAVY_LOCK_NEEDED_BY, and are
 * logged. A holder with `units` calls `boundary()` between them (see there).
 *
 * Before it starts, an integration run waits until the memory it needs is available (#217):
 * `memoryMb`, its peak (default: `jobMemoryMb(kind)`), plus the out-of-memory killer's room
 * (`memoryNeed`). It waits in its place in the queue, passed over meanwhile, so a job that needs
 * less goes first; the time counts towards `maxWait`. `what` names the job in the wait line.
 * Where waiting would slow work without saving a run (`memoryGate`: a commit check, other jobs
 * such as packaging, and anything on Windows), short memory is one line and the job goes on.
 * Not in CI, and not for a job run under an outer one's lock.
 */
export async function acquireHeavyLock({
  env = process.env,
  command = process.argv.slice(1).join(" "),
  kind = "other",
  since = Date.now(),
  maxWait = maxWaitS(env),
  log = (line) => console.error(line),
  key = undefined,
  estimateMs = undefined,
  typicalMs = undefined,
  longReason = env.KINETIC_HEAVY_LOCK_LONG,
  neededBy = env.KINETIC_HEAVY_LOCK_NEEDED_BY,
  units = false,
  now = Date.now,
  memoryMb = undefined,
  what = jobName(kind),
  memory = () => memoryNow(env),
  gate = memoryGate(kind, process.platform),
} = {}) {
  if (!KINDS.includes(kind)) throw new Error(`unknown kind of job ${kind} (${KINDS.join(", ")})`);
  const flock = process.platform === "win32" ? null : findOnPath("flock", env);
  const plan = lockPlan({ env, platform: process.platform, flock });
  const none = {
    mode: plan.mode,
    release: async () => {},
    guard: async (pgid) => isGroup(pgid),
    unguard: async () => {},
    decide: () => ({ action: "go" }),
    giveWay: async () => {},
    boundary: async () => ({ go: true, gaveWay: false }),
    recordTime: () => {},
    watchOverdue: () => {},
  };
  if (plan.mode === "skip" || plan.mode === "held") return none;
  const mem = memory();
  const judged = memoryNeed({ jobMb: memoryMb ?? jobMemoryMb(kind), totalMb: mem.total, env });
  // a job that does not wait says once that memory is short, and goes on
  if (gate === "warn" && judged.needMb > 0 && mem.available < judged.needMb)
    log(memoryShortLine({ haveMb: mem.available, need: judged, what }));
  const need = gate === "wait" ? judged : null;
  if (plan.mode === "unlocked") {
    log(plan.notice);
    if (need) {
      const m = await waitForMemory({ need, what, maxWaitS: maxWait, memory, log });
      if (!m.ok) throw Object.assign(new Error(m.message), { code: "GAVE_UP" });
    }
    env[HELD_VAR] = "unlocked"; // nested runs neither lock nor repeat the notice
    return none;
  }
  const jobKey = key ?? cliJobKey(kind, command);
  const envMin = Number(env.KINETIC_HEAVY_LOCK_ESTIMATE_MIN);
  const given = estimateMs ?? (Number.isFinite(envMin) && envMin > 0 ? envMin * MIN_MS : null);
  const estimate = given ?? typicalMs ?? estimateFor(kind, lastDuration(jobKey, env));
  const long = reasonText(longReason);
  const needed = reasonText(neededBy);
  const cap = capProblem({
    estimateMs: estimate,
    longReason: long,
    explicit: given !== null,
    units: units === true,
  });
  if (cap?.refuse) throw Object.assign(new Error(cap.message), { code: "NEEDS_LONG" });
  if (cap) {
    log(cap.message);
    logEvent(env, "over-cap", { checkout: basename(CHECKOUT), kind, estimate: minutes(estimate) });
  }
  const lock = lockFile(env);
  checkLockPath(lock);
  const me = {
    pid: process.pid,
    procStart: procStart(process.pid),
    checkout: basename(CHECKOUT),
    kind,
    branch: currentBranch(env),
    since,
  };
  const queue = joinQueue(lock, me, env);
  const holder = spawn(
    "/bin/sh",
    ["-c", HOLDER_SCRIPT, "sh", lock, flock, env.KINETIC_TEST_PROC_ROOT || "/proc"],
    {
      stdio: ["pipe", "pipe", "inherit"],
      detached: true, // outlives a kill of our process group, to clean up after us
    },
  );
  const exited = new Promise((r) => {
    holder.on("exit", (code) => r(code));
    holder.on("error", (e) => r(e));
  });
  holder.stdin.on("error", () => {}); // a holder that already exited: its exit says why
  const next = lineReader(holder.stdout);
  try {
    await waitTurn({
      lock,
      env,
      queue,
      holder,
      next,
      exited,
      maxWait,
      log,
      signals: true,
      need,
      what,
      memory,
    });
  } catch (e) {
    holder.stdin.end();
    throw e;
  }
  const record = {
    pid: process.pid,
    start: procStart(process.pid),
    checkout: CHECKOUT,
    branch: me.branch,
    kind,
    command,
    since: new Date(now()).toISOString(),
    estimateMs: estimate,
    pausedMs: 0,
    units: units === true,
    ...(long ? { longReason: long } : {}),
    ...(needed ? { neededBy: needed } : {}),
  };
  const holderPath = holderFile(lock);
  const writeRecord = () => writeJsonFile(holderPath, record);
  writeRecord();
  if (long || needed)
    logEvent(env, "hold", {
      checkout: basename(CHECKOUT),
      kind,
      estimate: minutes(estimate),
      long,
      neededBy: needed,
      command,
    });
  env[HELD_VAR] = String(process.pid);
  // the lock must not keep this process alive; it ends when the process does
  holder.unref();
  holder.stdin.unref?.();
  holder.stdout.unref?.();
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
  let released = false;
  let overdueTimer = null;
  const ranked = () => ({ ...record, checkout: basename(CHECKOUT) });

  /** Lets the lock go to `to` (waiting jobs), waits until they have had their turn, takes it back. */
  const handOver = async (to, say) => {
    const pausedAt = now();
    logEvent(env, "give-way", {
      checkout: basename(CHECKOUT),
      kind,
      to: to.map((w) => `${w.checkout} ${w.kind}`).join(", "),
    });
    dropRecord();
    // the holder's answers must keep this process alive while it waits (a runner that gave
    // way may have nothing else going)
    holder.stdout.ref?.();
    try {
      if (!(await tell("unlock")) || (await next()) !== "unlocked")
        throw new Error(`the heavy lock's holder is gone, so ${basename(CHECKOUT)} cannot go on`);
      const yieldingTo = to.map((w) => w.pid);
      const back = joinQueue(lock, { ...me, resumed: true, yieldingTo }, env);
      await waitTurn({ lock, env, queue: back, holder, next, exited, maxWait: 0, log: say });
    } finally {
      holder.stdout.unref?.();
    }
    record.pausedMs += Math.max(0, now() - pausedAt);
    writeRecord();
    say("heavy-lock: took the lock back; going on");
  };

  const lockApi = {
    mode: "flock",
    /**
     * Tells the holder a group to end if this process dies. Resolves true once it has been
     * told (the work may start then), false if it could not be: the holder is gone, the lock
     * was released, or `pgid` is not a group.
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
    /**
     * What to do at a unit boundary, without doing it: { action: "stop", message } when the
     * hold is OVERDUE_GRACE_MS past its estimate and extensions (the job stops there, keeping
     * what it has), { action: "giveWay", to } when waiting work should go first (`giveWayTo`),
     * else { action: "go" }. `progress` (such as "run 2/3 done") is shown in status.
     */
    decide: ({ progress } = {}) => {
      if (released) return { action: "go" };
      if (progress !== undefined) {
        record.progress = progress;
        writeRecord();
      }
      const t = holdTimes(record, readExtends(lock, record), now());
      if (t.state === "overdue") {
        const extra = t.extendMs > 0 ? ` and ${minutes(t.extendMs)} of extensions` : "";
        logEvent(env, "overdue-stop", { checkout: basename(CHECKOUT), kind, command });
        return {
          action: "stop",
          message:
            `stopped: this hold is ${minutes(OVERDUE_GRACE_MS)} past its estimate of ` +
            `${minutes(t.estimateMs)}${extra} and was not re-justified. What finished is kept. ` +
            'To go longer, run node scripts/heavy-lock.mjs extend "<reason>" [--minutes N] ' +
            "before that point.",
        };
      }
      const { priority, openPrs } = orderInputs(env);
      const order = markYielding(orderWaiters(readWaiters(lock), priority, openPrs), process.pid);
      const to = giveWayTo(ranked(), order, priority, openPrs, memoryNow(env).available);
      return to.length === 0 ? { action: "go" } : { action: "giveWay", to };
    },
    /**
     * Lets the lock go to the jobs `to` (from decide), with nothing of this job running, waits
     * until they have had their turn, then takes it back (at the front of its rank). The
     * guarded groups stay guarded all along.
     */
    giveWay: async (to, say = log) => {
      if (released || to.length === 0) return;
      const n = to.length;
      say(
        `heavy-lock: giving way to ${n} waiting job${n === 1 ? "" : "s"} ` +
          `(${to.map((w) => `${w.checkout} ${w.kind}`).join(", ")}); this run goes on after ` +
          `${n === 1 ? "it" : "them"}`,
      );
      await handOver(to, say);
    },
    /**
     * A unit boundary (between the stress runner's runs, with nothing of this job running):
     * decide, and give way if so. Resolves { go: false, message } to stop, else { go: true,
     * gaveWay }.
     */
    boundary: async ({ progress, log: say = log } = {}) => {
      const d = lockApi.decide({ progress });
      if (d.action === "stop") return { go: false, message: d.message };
      if (d.action === "go") return { go: true, gaveWay: false };
      await lockApi.giveWay(d.to, say);
      return { go: true, gaveWay: true };
    },
    /** Records the time held (minus time given way) as job `key`'s, for its next estimate. */
    recordTime: () => recordDuration(jobKey, holdTimes(record, [], now()).heldMs, env),
    /**
     * For a hold without units: says once, when it becomes overdue (estimate, extensions and
     * OVERDUE_GRACE_MS), that it should re-justify; status shows it as overdue too.
     */
    watchOverdue: () => {
      const check = () => {
        if (released) return;
        const t = holdTimes(record, readExtends(lock, record), now());
        if (t.state === "overdue") {
          log(
            `heavy-lock: this hold is now ${minutes(OVERDUE_GRACE_MS)} past its estimate of ` +
              `${minutes(t.estimateMs)}; it has no units to stop at, so it runs to the end. ` +
              'Re-justify it: node scripts/heavy-lock.mjs extend "<reason>" [--minutes N]',
          );
          logEvent(env, "overdue", { checkout: basename(CHECKOUT), kind, command });
          return;
        }
        overdueTimer = setTimeout(check, Math.max(1000, t.limitMs - t.heldMs + 1000));
        overdueTimer.unref?.();
      };
      check();
    },
    /** Lets the lock go; resolves once the holder has been told (before a process.exit). */
    release: () => {
      released = true;
      if (overdueTimer) clearTimeout(overdueTimer);
      dropRecord();
      process.off("exit", dropRecord);
      delete env[HELD_VAR];
      return new Promise((r) => {
        if (holder.stdin.writableEnded) r();
        else holder.stdin.end("done\n", r);
      });
    },
  };
  return lockApi;
}

// ---- Memory (#217) ----
// An integration run waits for memory before it starts, in the queue (waitTurn), and opens only
// as many test apps at once as fit (workerCap): below what it needs, the system's out-of-memory
// killer (earlyoom on the dev machine) ends the process with the highest oom_score, a Chromium
// renderer of some test app, and that test fails for nothing in the code (#197, #212). Other jobs
// only warn, and Windows (no such killer) neither waits nor caps. The figures are measured, not guessed: docs/guide/parallel-work.md,
// "Memory".

/**
 * What heavy jobs use at their peak, in MB of proportional memory (PSS: shared pages split among
 * the processes that share them), measured on the dev machine (2026-12-05, a full suite and a
 * one-file run, sampled every 2 s). The one place these numbers live.
 */
export const MEMORY_MB = {
  /**
   * One Electron test app (main, GPU, utility and renderer processes), as the apps open at a
   * run's peak use it on average: what counts when a run opens several (340). One app alone can
   * peak higher: measured after #260 (a full run, 463 apps), the average with 3 or more open was
   * 237 MB (most samples) to 357 MB, while single apps peaked at 270 MB (half of them) to 567 MB,
   * and app-drag's at 2259x1271 at 628 MB. Plus its test file's own display (a kwin of its own,
   * about 80: own-display.ts; 2026-12-06).
   */
  app: 420,
  /** The rest of an integration run: vitest and its workers, the build, the virtual display. */
  run: 380,
  /** The most test apps a run has open at once (vitest's workers, and one quitting). */
  maxApps: 8,
  /** A commit check (check:fast: typecheck, lint, unit tests). */
  commit: 800,
};
/**
 * The share of memory the out-of-memory killer keeps free: earlyoom's default acts once less
 * than 10% of memory (and of swap) is available. A job must fit above that line.
 */
export const OOM_RESERVE_SHARE = 0.1;

/**
 * What a job needs at its peak, in MB, before the OOM killer's room: a commit check, an
 * integration run of `files` test files (a `files` run opens at most that many apps at once),
 * a full suite, or anything else (a stress run's runs, packaging) as a full suite. Pure.
 */
export function jobMemoryMb(kind, { files } = {}) {
  if (kind === "commit") return MEMORY_MB.commit;
  const apps =
    kind === "files" && Number.isInteger(files) && files > 0
      ? Math.min(files, MEMORY_MB.maxApps)
      : MEMORY_MB.maxApps;
  return MEMORY_MB.run + apps * MEMORY_MB.app;
}

/** MemAvailable and MemTotal from /proc/meminfo text, in MB (null for one not there). */
export function meminfoMb(meminfo) {
  const mb = (key) => {
    const m = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, "m").exec(meminfo ?? "");
    return m ? Math.floor(Number(m[1]) / 1024) : null;
  };
  return { available: mb("MemAvailable"), total: mb("MemTotal") };
}

/** MemAvailable from /proc/meminfo text, in MB, or null. */
export const memAvailableMb = (meminfo) => meminfoMb(meminfo).available;

/**
 * The memory available now and in all, in MB: MemAvailable on Linux (what can be had without
 * swapping), else the OS's free memory (Windows, macOS). KINETIC_TEST_MEMINFO points it at a fake
 * meminfo file, for the lock's own tests.
 */
export function memoryNow(env = process.env) {
  try {
    const m = meminfoMb(readFileSync(env.KINETIC_TEST_MEMINFO || "/proc/meminfo", "utf8"));
    if (m.available !== null && m.total !== null) return m;
  } catch {}
  return { available: Math.floor(freemem() / 2 ** 20), total: Math.floor(totalmem() / 2 ** 20) };
}

/** Whether memoryNow reads /proc/meminfo (true) or falls back to os.freemem(), which reads low. */
export function memoryMeasured(env = process.env) {
  try {
    const m = meminfoMb(readFileSync(env.KINETIC_TEST_MEMINFO || "/proc/meminfo", "utf8"));
    return m.available !== null && m.total !== null;
  } catch {
    return false;
  }
}

/** The memory available now, in MB. */
export const availableMb = () => memoryNow().available;

/**
 * What a job must find available before it starts, in MB: { needMb, jobMb, reserveMb } (0 when
 * the check is off). Its peak (`jobMb`) plus the OOM killer's room (`OOM_RESERVE_SHARE` of
 * `totalMb`). KINETIC_MIN_MEM_MB sets the whole need outright (0 turns the check off). Pure.
 */
export function memoryNeed({ jobMb, totalMb, env = process.env, platform = process.platform }) {
  const raw = env.KINETIC_MIN_MEM_MB;
  if (raw !== undefined && raw !== "") {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0)
      throw new Error(
        `KINETIC_MIN_MEM_MB needs a number of MB (0 turns the check off), got ${raw}`,
      );
    return { needMb: n, jobMb: n, reserveMb: 0, set: true };
  }
  const reserveMb = oomReserveMb(totalMb, platform);
  return { needMb: jobMb + reserveMb, jobMb, reserveMb, set: false };
}

/**
 * The memory kept free for the out-of-memory killer, in MB: `OOM_RESERVE_SHARE` of `totalMb`;
 * none on Windows, which has no such killer (a job there pages instead of losing a process).
 */
export const oomReserveMb = (totalMb, platform = process.platform) =>
  platform === "win32" ? 0 : Math.ceil(totalMb * OOM_RESERVE_SHARE);

/**
 * Whether a job of `kind` waits for its memory ("wait") or only says it is short ("warn"). Only
 * an integration run waits: below its need the out-of-memory killer ends a test app and a test
 * fails for nothing in the code, and a wait saves that. A commit check's own processes are not
 * what the killer picks (a renderer is), packaging and other jobs were never measured, and
 * Windows has no killer: a wait there would slow work without saving a run. Pure.
 */
export function memoryGate(kind, platform = process.platform) {
  if (platform !== "linux") return "warn"; // only Linux measures what is available (MemAvailable)
  return kind === "files" || kind === "suite" ? "wait" : "warn";
}

/**
 * The most test apps an integration run should have open at once for the memory available now:
 * what is left after the OOM killer's room and the run's own processes, in whole apps, at least
 * 1 and at most `defaultWorkers` (vitest's own). Null when the check is off (KINETIC_MIN_MEM_MB
 * set outright). The runner passes it to vitest as maxWorkers, so a run on short memory runs
 * fewer files at once instead of waiting for, or losing, memory it lacks. Pure.
 */
export function workerCap({
  availableMb,
  totalMb,
  defaultWorkers,
  env = process.env,
  platform = process.platform,
}) {
  const raw = env.KINETIC_MIN_MEM_MB;
  if (raw !== undefined && raw !== "") return null;
  const room = availableMb - oomReserveMb(totalMb, platform) - MEMORY_MB.run;
  return Math.max(1, Math.min(defaultWorkers, Math.floor(room / MEMORY_MB.app)));
}

/**
 * How many more test apps fit now, in a run that is already going: the whole apps above the
 * out-of-memory killer's room (the run's own processes, and the apps it has open, are already in
 * the reading). The integration runner asks it before each test file starts (lock-gate.mjs), so
 * memory that other work takes mid-run holds new files back instead of losing a test app to the
 * killer. Null where the run's start check is off: KINETIC_MIN_MEM_MB set outright, or Windows
 * (no such killer). Pure.
 */
export function appsThatFit({
  availableMb,
  totalMb,
  env = process.env,
  platform = process.platform,
}) {
  const raw = env.KINETIC_MIN_MEM_MB;
  if ((raw !== undefined && raw !== "") || platform === "win32") return null;
  const room = availableMb - oomReserveMb(totalMb, platform);
  return Math.max(0, Math.floor(room / MEMORY_MB.app));
}

/** The one line a job that does not wait for memory prints when it is short. Pure. */
export function memoryShortLine({ haveMb, need, what }) {
  return (
    `memory is short: ${haveMb} MB available, ${what} needs ${need.needMb} MB; going on ` +
    "without waiting"
  );
}

/** Whether a waiter's record says it waits for memory: { haveMb, needMb }. */
export const waitsForMemory = (w) =>
  Boolean(w?.memWait) && Number.isFinite(w.memWait.haveMb) && Number.isFinite(w.memWait.needMb);

/**
 * The processes using the most memory now (Linux; [] elsewhere): { pid, name, mb } by resident
 * size, largest first. Named in the memory wait line, so whoever reads it sees what to close.
 */
export function biggestProcesses(n = 3, procRoot = "/proc") {
  const out = [];
  let names;
  try {
    names = readdirSync(procRoot).filter((d) => /^\d+$/.test(d));
  } catch {
    return [];
  }
  for (const d of names) {
    try {
      const status = readFileSync(join(procRoot, d, "status"), "utf8");
      const kb = /^VmRSS:\s+(\d+)\s+kB/m.exec(status)?.[1];
      if (!kb) continue;
      const name = /^Name:\s+(.*)$/m.exec(status)?.[1] ?? "?";
      out.push({ pid: Number(d), name, mb: Math.round(Number(kb) / 1024) });
    } catch {}
  }
  return out.sort((a, b) => b.mb - a.mb).slice(0, n);
}

/**
 * The line printed while a job waits for memory (and repeated as the lock's waiting line is):
 * what it waits for, available against needed, and what uses the most now. Pure.
 */
export function memoryWaitLine({ haveMb, need, what, elapsedMs, biggest = [] }) {
  const parts = need.set
    ? "KINETIC_MIN_MEM_MB"
    : `${need.jobMb} for the job, ${need.reserveMb} kept free for the out-of-memory killer`;
  const most = biggest.length
    ? `; using the most: ${biggest.map((p) => `${p.name} (pid ${p.pid}) ${p.mb} MB`).join(", ")}`
    : "";
  const so = elapsedMs ? `, ${duration(elapsedMs)} so far` : "";
  return (
    `${elapsedMs ? "still " : ""}waiting for memory${so}: ${haveMb} MB available, ${what} needs ` +
    `${need.needMb} MB (${parts})${most}`
  );
}

/** What the wait lines call a job of `kind`. */
export function jobName(kind, files) {
  if (kind === "commit") return "a commit check";
  if (kind === "files")
    return Number.isInteger(files) && files > 0
      ? `an integration run of ${files} file${files === 1 ? "" : "s"}`
      : "an integration run";
  if (kind === "suite") return "a full integration run";
  return "this job";
}

/**
 * Waits (up to `maxWaitS`, 0: for ever) until `memoryNow()` has `need.needMb` available,
 * printing the wait line once and then every `reportMs`. For a job that runs without the queue
 * (Windows, no flock). Resolves { ok, message }.
 */
export async function waitForMemory({
  need,
  what,
  maxWaitS: limitS = DEFAULT_MAX_WAIT_S,
  memory = memoryNow,
  biggest = () => biggestProcesses(),
  reportMs = 30_000,
  intervalMs = 2000,
  log = (line) => console.error(line),
  now = Date.now,
  pause = (ms) => new Promise((r) => setTimeout(r, ms)),
  stop = () => false,
}) {
  if (need.needMb <= 0) return { ok: true, message: "memory check off" };
  const start = now();
  let lastReport = null;
  for (;;) {
    // a signal (Ctrl-C) asks the wait to end: it does, before another reading or pause
    if (stop())
      return { ok: false, stopped: true, message: `stopped waiting for memory for ${what}` };
    const have = memory().available;
    if (have >= need.needMb) return { ok: true, message: `${have} MB available` };
    const t = now();
    if (lastReport === null || t - lastReport >= reportMs) {
      log(
        memoryWaitLine({
          haveMb: have,
          need,
          what,
          elapsedMs: t - start,
          biggest: biggest(),
        }),
      );
      lastReport = t;
    }
    if (limitS > 0 && t - start >= limitS * 1000)
      return {
        ok: false,
        message: memoryGiveUp({ haveMb: have, need, what, waitedMs: t - start }),
      };
    await pause(intervalMs);
  }
}

/**
 * `status`'s memory line: what is available now against what an integration run waits for (its
 * own processes and one test app), how many apps it would open at once now (`workerCap`, of
 * `defaultWorkers`), and what a commit check needs before it warns (`mem`: memoryNow()). Pure.
 */
export function memoryStatusLine(
  mem,
  env = process.env,
  platform = process.platform,
  defaultWorkers = vitestWorkers(),
) {
  const need = (kind, files) =>
    memoryNeed({ jobMb: jobMemoryMb(kind, { files }), totalMb: mem.total, env, platform });
  const one = need("files", 1);
  if (one.set)
    return `memory: ${mem.available} MB available; every job needs ${one.needMb} MB (KINETIC_MIN_MEM_MB)`;
  const apps = workerCap({
    availableMb: mem.available,
    totalMb: mem.total,
    defaultWorkers,
    env,
    platform,
  });
  const wait = memoryGate("suite", platform) === "wait" ? "waits for" : "warns below";
  return (
    `memory: ${mem.available} MB available of ${mem.total} MB; an integration run ${wait} ` +
    `${one.needMb} MB (its own processes and one test app, with ${one.reserveMb} MB kept free ` +
    `for the out-of-memory killer) and opens ${apps} of ${defaultWorkers} test apps at once now; ` +
    `a commit check warns below ${need("commit").needMb} MB`
  );
}

/** vitest's own most workers at once in a run: all but one of the machine's cores. */
export const vitestWorkers = () => Math.max(1, availableParallelism() - 1);

/** The give-up message after a memory wait ran out. Pure. */
export function memoryGiveUp({ haveMb, need, what, waitedMs }) {
  return (
    `gave up after ${duration(waitedMs)} waiting for memory: ${haveMb} MB available, ${what} ` +
    `needs ${need.needMb} MB. Nothing was run. Close what uses the most memory (another ` +
    "session's test runs, editors' language servers), then try again; KINETIC_MIN_MEM_MB=N " +
    "sets the need outright (0 turns the check off)."
  );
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
 * while this process holds the lock (`lock` from acquireHeavyLock: the one held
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
    if (code === 0) lock.recordTime();
    await lock.release();
    if (code !== null) process.exit(code);
    process.exit(128 + (osConstants.signals[sig] ?? 1));
  });
  if (await run.started) lock.watchOverdue();
}

/**
 * Reads one hold flag at `argv[i]` (`--estimate N`, `--long R`, `--needed-by R`, or the
 * `--flag=value` form): { name, value, next } (next: the index after it), or null for anything
 * else. Throws a message naming a flag without a usable value.
 */
function holdFlagAt(argv, i) {
  const arg = argv[i];
  const eq = arg.indexOf("=");
  const name = eq < 0 ? arg : arg.slice(0, eq);
  if (!["--estimate", "--long", "--needed-by"].includes(name)) return null;
  const raw = eq < 0 ? argv[i + 1] : arg.slice(eq + 1);
  const next = eq < 0 ? i + 2 : i + 1;
  if (name === "--estimate") {
    const n = Number(raw);
    if (!raw || !Number.isInteger(n) || n < 1)
      throw new Error(
        `--estimate needs a whole number of minutes of at least 1, got ${raw ?? "nothing"}`,
      );
    return { name: "estimateMin", value: n, next };
  }
  if (typeof raw !== "string" || !raw.trim())
    throw new Error(
      name === "--long"
        ? '--long needs a reason: --long "<why it needs over 30 min>"'
        : '--needed-by needs what waits on this hold: --needed-by "<what>"',
    );
  return { name: name === "--long" ? "longReason" : "neededBy", value: raw.trim(), next };
}

/**
 * Takes the hold's flags (--estimate, --long, --needed-by, anywhere) out of a runner's
 * arguments: { flags, rest }. Throws a message for a flag without a usable value.
 */
export function parseHoldFlags(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; ) {
    const f = holdFlagAt(argv, i);
    if (f) {
      flags[f.name] = f.value;
      i = f.next;
    } else rest.push(argv[i++]);
  }
  return { flags, rest };
}

/**
 * The CLI's arguments: { mode: "status" | "queue" }, { mode: "extend", reason, minutes }, or
 * { mode: "run", kind, [estimateMin, longReason, neededBy,] command }; { error } when they make
 * no sense. Hold flags come before the command (the command's own arguments are its own).
 */
export function parseCli(argv) {
  if (argv[0] === "--queue")
    return argv.length === 1 ? { mode: "queue" } : { error: "--queue takes nothing more" };
  if (argv[0] === "status")
    return argv.length === 1 ? { mode: "status" } : { error: "status takes nothing more" };
  if (argv[0] === "extend") {
    let reason;
    let mins = DEFAULT_EXTEND_MIN;
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i];
      const eq = a.indexOf("=");
      const name = a.startsWith("--") ? (eq < 0 ? a : a.slice(0, eq)) : null;
      const value = name ? (eq < 0 ? argv[++i] : a.slice(eq + 1)) : a;
      if (name === "--minutes") {
        mins = Number(value);
        if (!Number.isInteger(mins) || mins < 1 || mins > MAX_EXTEND_MIN)
          return { error: `--minutes needs a whole number from 1 to ${MAX_EXTEND_MIN}` };
      } else if (name === "--reason" || name === null) {
        if (reason !== undefined) return { error: "extend takes one reason" };
        reason = value;
      } else return { error: `extend does not know ${name}` };
    }
    if (typeof reason !== "string" || !reason.trim())
      return { error: 'extend needs a reason: extend "<why the hold needs longer>"' };
    return { mode: "extend", reason: reason.trim(), minutes: mins };
  }
  let kind = "other";
  const flags = {};
  let i = 0;
  try {
    while (i < argv.length) {
      if (argv[i] === "--kind") {
        kind = argv[i + 1];
        if (!KINDS.includes(kind)) return { error: `--kind needs one of ${KINDS.join(", ")}` };
        i += 2;
        continue;
      }
      const f = holdFlagAt(argv, i);
      if (!f) break;
      flags[f.name] = f.value;
      i = f.next;
    }
  } catch (e) {
    return { error: e.message };
  }
  const command = argv.slice(i);
  if (command.length === 0) return { error: "no command to run" };
  return { mode: "run", kind, ...flags, command };
}

if (isMain(import.meta.url)) {
  const usage =
    "usage: node scripts/heavy-lock.mjs [--kind commit|files|suite|other] [--estimate MIN]\n" +
    '         [--long "<reason>"] [--needed-by "<what waits on it>"] <command> [args...]\n' +
    "       node scripts/heavy-lock.mjs status\n" +
    '       node scripts/heavy-lock.mjs extend "<reason>" [--minutes N]';
  const parsed = parseCli(process.argv.slice(2));
  if (parsed.error) {
    console.error(`${parsed.error}\n${usage}`);
    process.exit(2);
  }
  if (parsed.mode === "queue" || parsed.mode === "status") {
    const q = {
      ...readQueue(process.env, { prune: parsed.mode === "queue" }),
      availableMb: memoryNow().available,
    };
    const lines =
      parsed.mode === "queue"
        ? queueLines(q)
        : statusLines(
            { ...q, extendEntries: readExtends(lockFile(process.env), q.holder) },
            Date.now(),
          );
    if (parsed.mode === "status") lines.push("", memoryStatusLine(memoryNow()));
    for (const line of lines) console.log(line);
    process.exit(0);
  }
  if (parsed.mode === "extend") {
    const r = extendHold(process.env, parsed);
    (r.code === 0 ? console.log : console.error)(r.message);
    process.exit(r.code);
  }
  const { command: argv, kind, estimateMin, longReason, neededBy } = parsed;
  let lock;
  try {
    lock = await acquireHeavyLock({
      command: argv.join(" "),
      kind,
      ...(estimateMin ? { estimateMs: estimateMin * 60_000 } : {}),
      ...(longReason ? { longReason } : {}),
      ...(neededBy ? { neededBy } : {}),
    });
  } catch (e) {
    console.error(e.message);
    process.exit(e.code === "GAVE_UP" ? GAVE_UP : e.code === "NEEDS_LONG" ? 2 : 1);
  }
  await runCommand(argv, lock);
}
