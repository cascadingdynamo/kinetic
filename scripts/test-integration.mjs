// Runs the integration tests on an invisible virtual display where one can be made, so test
// windows never flash on the developer's screen. Falls back to a plain vitest run otherwise.
// Usage: node scripts/test-integration.mjs [--estimate MIN] [--long "<reason>"]
//          [--needed-by "<what waits on it>"] [vitest args]
// The hold flags are the heavy lock's (#176), taken out before vitest sees the rest. Each test
// file asks the runner before it starts (lock-gate.mjs), so between files the runner can give
// the lock way to waiting work, or stop a hold 10 min past its estimate.
// CI runs it with KINETIC_VDISPLAY=xvfb (see ci.yml), so CI and local xvfb use the same server.
import { randomBytes } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { connect as netConnect } from "node:net";
import { constants as osConstants, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  acquireHeavyLock,
  estimateFor,
  findOnPath,
  GAVE_UP,
  jobMemoryMb,
  jobName,
  lastDuration,
  logEvent,
  memoryNeed,
  memoryNow,
  parseHoldFlags,
  procStart,
  signalGuarded,
  spawnGuarded,
  vitestWorkers,
  waitForMemory,
  workerCap,
} from "./heavy-lock.mjs";
import { isMain } from "./is-main.mjs";
import { GATE_VAR, serveGate } from "./lock-gate.mjs";
import { RUN_NOTES_VAR } from "./test/run-notes.mjs";
import {
  ALONE_SUFFIX,
  balancedShard,
  expandBalancedShard,
  INTEGRATION_DIR,
  listIntegrationFiles,
  PASS_VAR,
  readDurations,
} from "./test-shards.mjs";

export { findOnPath, procStart };

// Larger than the biggest test windows (2259x1271 wide, 1280x1600 tall), with room to spare:
// with no window manager a window as tall as the screen has no margin at all.
const WIDTH = 2600;
const HEIGHT = 1700;

/**
 * Xvfb server arguments (xvfb-run -s). -noreset: by default the X server resets when its last
 * client leaves, and the reset drops a client that is mid-connect, so an Electron launching
 * just then exits with "The platform failed to initialize" (tests quit and launch Electron
 * all the time). See docs/guide/rendering.md, Tests.
 */
export const XVFB_SERVER_ARGS = `-screen 0 ${WIDTH}x${HEIGHT}x24 -noreset`;

/**
 * Is the runtime folder (`stat` of it, or null) the user's own and closed to everyone else? The
 * reaper trusts the run records it finds there, so another user must not be able to plant one.
 */
export function runtimeIsPrivate(stat, uid) {
  return !!stat && uid !== undefined && stat.uid === uid && (stat.mode & 0o077) === 0;
}

const statOrNull = (p) => {
  try {
    return p ? statSync(p) : null;
  } catch {
    return null;
  }
};

/** Writes a run record by temp file and rename, so a reader never sees half of one. */
export function writeState(
  path,
  state,
  fs = { write: writeFileSync, rename: renameSync, pid: process.pid },
) {
  const tmp = `${path}.${fs.pid}.tmp`;
  fs.write(tmp, JSON.stringify(state));
  fs.rename(tmp, path);
}

/**
 * Pure choice of how to run. `tools` maps "kwin" / "xvfb" to a path or null; `runtimePrivate`
 * says whether XDG_RUNTIME_DIR is the user's own (`runtimeIsPrivate`).
 * Returns { mode: "kwin" | "xvfb" | "direct" | "fail", notice? }. KINETIC_VDISPLAY=xvfb asks
 * for xvfb (CI sets it); without xvfb-run that is "fail", never a quiet run without a display.
 */
export function chooseDisplay({ platform, env, tools, runtimePrivate }) {
  if (platform !== "linux") return { mode: "direct" };
  if (env.KINETIC_VDISPLAY_ACTIVE) return { mode: "direct" };
  if (env.KINETIC_VDISPLAY === "xvfb") {
    return tools.xvfb
      ? { mode: "xvfb" }
      : { mode: "fail", notice: "KINETIC_VDISPLAY=xvfb, but xvfb-run was not found on PATH" };
  }
  if (env.CI || env.KINETIC_VDISPLAY === "0") return { mode: "direct" };
  const shared = tools.kwin && env.XDG_RUNTIME_DIR && !runtimePrivate;
  if (tools.kwin && env.XDG_RUNTIME_DIR && runtimePrivate) return { mode: "kwin" };
  if (tools.xvfb) return { mode: "xvfb" };
  // never a quiet run on the real screen (issue #154): only KINETIC_VDISPLAY=0 asks for that
  return {
    mode: "fail",
    notice: `${
      shared
        ? "the runtime folder (XDG_RUNTIME_DIR) is not private to you, so no virtual display can be made"
        : "no virtual display tool (kwin_wayland, xvfb-run) found"
    }: their windows would open on your screen. Install xvfb (xvfb-run), or set KINETIC_VDISPLAY=0 to run them on the real display (KINETIC_VDISPLAY=fallback does not cover this: it only applies when a private display was found but failed to start).`,
  };
}

/**
 * The marks the test run gets from this runner (display-guard.ts in the integration tests reads
 * them): it was started here (`KINETIC_TEST_RUNNER`), and on Linux, when it runs on the real
 * display, that this was asked for (`KINETIC_VDISPLAY_REAL`: KINETIC_VDISPLAY=0, or =fallback
 * after the private display failed). Without them the tests refuse to open a window.
 */
export function runnerMarks(realDisplay = false) {
  return { KINETIC_TEST_RUNNER: "1", ...(realDisplay ? { KINETIC_VDISPLAY_REAL: "1" } : {}) };
}

/**
 * Env for the test run on the private Wayland socket: no path back to the real display. `kwin`:
 * the compositor's path, with which each test file starts a private display of its own for its
 * apps (apps/desktop/test/integration/own-display.ts: files running at once never share a window
 * manager, so one app's window can't take the system's focus from another's).
 */
export function kwinEnv(env, socket, kwin) {
  const { DISPLAY: _d, ...rest } = env;
  const { WAYLAND_SOCKET: _s, ...clean } = rest;
  return {
    ...clean,
    WAYLAND_DISPLAY: socket,
    XDG_SESSION_TYPE: "wayland",
    ELECTRON_OZONE_PLATFORM_HINT: "wayland",
    KINETIC_VDISPLAY_ACTIVE: "1",
    ...ownDisplayMarks("kwin", kwin),
  };
}

/** Env for the test run under xvfb-run; `xvfb`: the Xvfb server's path, for each test file's own
    display (as `kwinEnv`), or null (then every app shares xvfb-run's). */
export function xvfbEnv(env, xvfb) {
  const { WAYLAND_DISPLAY: _w, WAYLAND_SOCKET: _s, ...rest } = env;
  return {
    ...rest,
    KINETIC_VDISPLAY_ACTIVE: "1",
    XDG_SESSION_TYPE: "x11",
    ELECTRON_OZONE_PLATFORM_HINT: "x11",
    ...ownDisplayMarks("xvfb", xvfb),
  };
}

/** What a test file needs to start a private display of its own (own-display.ts). */
const ownDisplayMarks = (kind, tool) =>
  tool
    ? {
        KINETIC_VDISPLAY_KIND: kind,
        KINETIC_VDISPLAY_TOOL: tool,
        KINETIC_VDISPLAY_SIZE: `${WIDTH}x${HEIGHT}`,
      }
    : {};

function vitestArgs(extra) {
  const require = createRequire(import.meta.url);
  const pkgPath = require.resolve("vitest/package.json");
  const bin = join(dirname(pkgPath), require(pkgPath).bin.vitest);
  return [bin, "run", "--project", "integration", ...extra];
}

/**
 * Signals that reach the runner's children through it: a guarded child runs in its own process
 * group (spawnGuarded), so the terminal's Ctrl-C or hangup reaches only the runner.
 */
const FORWARDED =
  process.platform === "win32" ? ["SIGINT", "SIGTERM"] : ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * The runner's one signal owner: what SIGINT, SIGTERM and SIGHUP do now. Each way of running
 * (kwin, xvfb, direct) sets it for the child it has; a switch (kwin failing over to the real
 * display) replaces it, so a signal always reaches the child that is running.
 */
let onSignal = (sig) => process.exit(128 + osConstants.signals[sig]);
/** The signal that asked the run to end, once one has: no further attempt starts (runWithOomRetry). */
let ending = null;
export const signalOwner = (fn) => {
  onSignal = (sig) => {
    ending ??= sig;
    fn(sig);
  };
};
/** What a forwarded signal does now (the signal owner's handler). */
export const handleSignal = (sig) => onSignal(sig);
/** Tests only: forgets a signal a test sent, and gives the default owner back. */
export function resetSignalsForTest() {
  ending = null;
  onSignal = (sig) => process.exit(128 + osConstants.signals[sig]);
}
function takeSignals() {
  for (const s of FORWARDED) process.on(s, () => onSignal(s));
}

/**
 * Ends the run with `code` once each guarded group it started is gone: the holder forgets
 * those groups first, so it never signals their numbers after this process exits (#170).
 */
async function exitRun(lock, runs, code, retried = false) {
  for (const r of runs) if (r?.group && !groupAlive(r.group)) await lock.unguard(r.group);
  // an attempt cut short (a signal) leaves its notes: summed up here
  const losses = process.env[LOSSES_VAR];
  if (losses) for (const line of rendererLossSummary(readOr(losses))) console.error(`\n${line}`);
  removeScratch();
  if (recordsTime({ code, retried })) lock.recordTime();
  process.exit(code);
}

/** Whether anything in process group `pgid` is left (POSIX). */
function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

async function runDirect(lock, extra, shard, env = process.env, realDisplay = false) {
  const runs = [];
  const launch = (args, vars) =>
    new Promise((resolve) => {
      const run = spawnGuarded(lock, process.execPath, vitestArgs(args), {
        stdio: "inherit",
        env: { ...env, ...vars, ...runnerMarks(realDisplay) },
      });
      runs.push(run);
      signalOwner((s) => signalGuarded(run, s));
      run.child.on("exit", (code, sig) => {
        // whatever the tests left in its group goes with it
        if (run.group) signalGuarded(run, "SIGKILL");
        resolve(exitCodeFor(code, sig));
      });
    });
  const { code, retried } = await runPasses(launch, extra, lock.mode, { shard });
  exitRun(lock, runs, code, retried);
}

/** Exit code for a child that ended by a signal (128 + signal number, as a shell reports it). */
export function exitCodeFor(code, sig) {
  if (code !== null && code !== undefined) return code;
  return sig ? 128 + (osConstants.signals[sig] ?? 2) : 1;
}

/** Process group id (/proc field 5), or null. */
function procPgid(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
  } catch {
    return null;
  }
}

function procCmdline(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
  } catch {
    return null;
  }
}

/** Pids of processes whose environment has WAYLAND_DISPLAY=<socket> (ours: only we set that name). */
function pidsByEnv(socket) {
  const found = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      if (
        readFileSync(`/proc/${name}/environ`, "utf8")
          .split("\0")
          .includes(`WAYLAND_DISPLAY=${socket}`)
      ) {
        found.push(Number(name));
      }
    } catch {}
  }
  return found;
}

const RUN_PREFIX = "kinetic-test-";
/**
 * A run record's file name: `<socket>.json`, or `<socket>.json.<writer pid>.tmp` when its writer
 * was killed between writeState's write and its rename (a full record or half of one). Returns
 * the writer's pid for a temp file (null for the record itself), or undefined for anything else.
 */
export function recordFile(f) {
  if (!f.startsWith(RUN_PREFIX)) return undefined;
  if (f.endsWith(".json")) return null;
  const m = /\.json\.(\d+)\.tmp$/.exec(f);
  return m ? Number(m[1]) : undefined;
}
/** Signals `pid`; a process that is already gone (ESRCH) or not ours to signal is no error. */
const killQuietly = (pid, sig = "SIGKILL", kill = process.kill) => {
  try {
    kill(pid, sig);
  } catch {}
};
const realDeps = () => ({
  hasProc: existsSync("/proc/self/stat"),
  list: (dir) => readdirSync(dir),
  read: (path) => readFileSync(path, "utf8"),
  remove: (path) => rmSync(path, { force: true }),
  start: procStart,
  pgid: procPgid,
  cmdline: procCmdline,
  byEnv: pidsByEnv,
  kill: (pid, sig) => process.kill(pid, sig),
  self: process.pid,
  parent: process.ppid,
});

/** A pid we may ever signal: an integer above 1, and not this process or its parent. */
export const validPid = (n, d) => Number.isInteger(n) && n > 1 && n !== d.self && n !== d.parent;

/** Is `rec` ({pid, start}) still the same process, and does its command line contain `needle`? */
function same(rec, needle, d) {
  if (!rec || !validPid(rec.pid, d) || typeof rec.start !== "string" || !rec.start) return false;
  if (d.start(rec.pid) !== rec.start) return false;
  const cmd = d.cmdline(rec.pid);
  return typeof cmd === "string" && cmd.includes(needle);
}

/**
 * Kills what earlier hard-killed runs left (kwin, the test process group) and removes their
 * files. It signals a process only after proving it is the one we started: same start time
 * and a command line naming our private socket (kwin) or vitest (group leader). Malformed
 * records are deleted without signalling anything. A record still in its temp file (the wrapper
 * was killed between writeState's write and rename) counts once its writer is gone, so neither
 * the file nor the kwin it names is left behind. Without /proc nothing is reaped.
 */
export function reapStale(runtime, d = realDeps()) {
  if (!d.hasProc) return 0;
  let reaped = 0;
  // a test file's display whose run left no record (or a record still current): its socket and
  // lock go once the file's process is gone (review m4); a live one's are left be
  for (const f of d.list(runtime)) {
    const own = ownDisplayFile(f);
    if (own && validPid(own.pid, d) && d.start(own.pid) === null) d.remove(join(runtime, f));
  }
  for (const f of d.list(runtime)) {
    const writer = recordFile(f);
    if (writer === undefined) continue;
    const file = join(runtime, f);
    // a temp record's writer may still be between its write and its rename: leave it be
    const tmp = writer !== null;
    if (tmp && validPid(writer, d) && d.start(writer) !== null) continue;
    let r;
    try {
      r = JSON.parse(d.read(file));
    } catch {
      d.remove(file);
      continue;
    }
    const socket =
      typeof r?.socket === "string" && /^kinetic-test-[\w-]+$/.test(r.socket) ? r.socket : null;
    const w = r?.wrapper;
    if (!socket || !w || !validPid(w.pid, d) || typeof w.start !== "string" || !w.start) {
      d.remove(file);
      continue;
    }
    if (d.start(w.pid) === w.start) continue; // its wrapper is still running: not stale
    killRun(runtime, f, r, socket, d);
    reaped++;
  }
  return reaped;
}

/**
 * SIGKILLs a recorded run's kwin and test group (each only once proven ours); drops its files
 * (every record of that socket, temp ones included).
 * Each kill is quiet: a process can exit between its proof and its signal, and that must not
 * skip the kills and the cleanup after it.
 */
function killRun(runtime, f, r, socket, d) {
  if (same(r.kwin, socket, d)) killQuietly(r.kwin.pid, "SIGKILL", d.kill);
  // the group leader must be the vitest we started, and lead its own group
  if (r.group && same(r.group, "vitest", d) && d.pgid(r.group.pid) === r.group.pid) {
    killQuietly(-r.group.pid, "SIGKILL", d.kill);
  } else {
    // no group recorded (killed first) or its leader is gone: find the children by the
    // private socket in their environment
    for (const pid of d.byEnv(socket)) if (validPid(pid, d)) killQuietly(pid, "SIGKILL", d.kill);
  }
  // every record of the run: the record, and a temp one a killed write left (whoever holds its
  // pid now), so none outlives the run it names
  let records = [];
  try {
    records = d
      .list(runtime)
      .filter((x) => x.startsWith(`${socket}.json`) && recordFile(x) !== undefined);
  } catch {}
  // and the displays of its test files (own-display.ts: `<socket>-<file's pid>`), whose own
  // cleanup a kill skips (review m4)
  let owns = [];
  try {
    owns = d.list(runtime).filter((x) => ownDisplayFile(x)?.run === socket);
  } catch {}
  for (const x of new Set([f, ...records, socket, `${socket}.lock`, ...owns]))
    d.remove(join(runtime, x));
}

/**
 * A test file's own display file (own-display.ts names it `<run socket>-<the file's pid>`, with
 * a `.lock` beside it): the run's socket and the pid, or undefined for anything else.
 */
export function ownDisplayFile(f) {
  const m = /^(kinetic-test-\d+-[0-9a-f]+)-(\d+)(\.lock)?$/.exec(f);
  return m ? { run: m[1], pid: Number(m[2]) } : undefined;
}

/**
 * Kills the run that the wrapper with pid `wrapperPid` recorded, whether or not that wrapper is
 * still alive. For a caller that started the wrapper (the stress runner) and must end vitest and
 * Electron too: they run in their own process group, which a signal to the wrapper's group
 * misses. Same proofs as reapStale. Returns how many runs it killed. Synchronous, so it works
 * in an exit handler.
 */
export function killRecorded(runtime, wrapperPid, d = realDeps()) {
  if (!runtime || !d.hasProc || !Number.isInteger(wrapperPid)) return 0;
  let killed = 0;
  let files;
  try {
    files = d.list(runtime);
  } catch {
    return 0;
  }
  for (const f of files) {
    if (!f.startsWith(`${RUN_PREFIX}${wrapperPid}-`) || recordFile(f) === undefined) continue;
    let r;
    try {
      r = JSON.parse(d.read(join(runtime, f)));
    } catch {
      continue;
    }
    const socket =
      typeof r?.socket === "string" && /^kinetic-test-[\w-]+$/.test(r.socket) ? r.socket : null;
    if (!socket || r?.wrapper?.pid !== wrapperPid) continue;
    killRun(runtime, f, r, socket, d);
    killed++;
  }
  return killed;
}

/** Command lines and environments of every live process we may read; throws without /proc. */
export function liveRefs() {
  const refs = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    for (const f of ["cmdline", "environ"]) {
      try {
        refs.push(readFileSync(`/proc/${name}/${f}`, "utf8").replaceAll("\0", " "));
      } catch {}
    }
  }
  return refs;
}

/**
 * The kind of job for the lock queue: "files" when the run names test files (a plain argument
 * that is not the value of an option before it: `--reporter dot`, `-t name`), else "suite".
 */
export function runKind(extra) {
  return splitArgs(extra).filters.length > 0 ? "files" : "suite";
}

/**
 * A run's vitest arguments as vitest reads them: `options` (each flag, with the plain word after
 * a bare flag as its value) and `filters` (the file filters). vitest's own parser does the same:
 * to it `--silent app-look` is `--silent=app-look`, which it refuses, so the plain word is never
 * a file there either. The one reading of the arguments for every part of the runner. Pure.
 */
export function splitArgs(extra) {
  const options = [];
  const filters = [];
  for (let i = 0; i < extra.length; i++) {
    const a = extra[i];
    if (!a.startsWith("-")) {
      filters.push(a);
      continue;
    }
    options.push(a);
    if (!a.includes("=") && i + 1 < extra.length && !extra[i + 1].startsWith("-"))
      options.push(extra[++i]);
  }
  return { options, filters };
}

/**
 * Before any Electron starts: the machine-wide heavy-job lock (one run at a time across all
 * checkouts), which first waits, in the queue, for the memory a run needs with one test app open
 * (#217): a run that has less opens fewer apps at once (`capWorkers`), never more than fit, so
 * it waits only when even one does not. Resolves to the lock: every child of the run is guarded
 * with it (#163).
 */
async function prepareRun(kind, key, hold) {
  const since = Date.now();
  const opts = {
    kind,
    since,
    key,
    units: true,
    // --estimate is given outright (the cap refuses it without --long); else worked out
    ...(hold.estimateMin
      ? { estimateMs: hold.estimateMin * 60_000 }
      : { typicalMs: estimateFor(kind, lastDuration(key)) }),
    ...(hold.longReason ? { longReason: hold.longReason } : {}),
    ...(hold.neededBy ? { neededBy: hold.neededBy } : {}),
    // the lock waits for the memory one test app needs before it starts (#217)
    memoryMb: jobMemoryMb("files", { files: 1 }),
    what: jobName(kind),
  };
  try {
    return await acquireHeavyLock(opts);
  } catch (e) {
    console.error(e.message);
    process.exit(e.code === "GAVE_UP" ? GAVE_UP : 2);
  }
}

/**
 * The vitest arguments with a worker cap for the memory available now (`workerCap`, #217): at
 * most as many test apps at once as fit, so a run on short memory runs fewer files at once
 * instead of losing apps to the out-of-memory killer. { extra, line }: `line` says the cap when
 * it is below vitest's own. Unchanged when the arguments set workers already, in CI (the lock's
 * mode `skip`), or with the check off; on Windows too (no out-of-memory killer ends an app
 * there: short memory pages instead), where `line` only says memory is short. Pure.
 */
export function capWorkers(extra, { mode, availableMb, totalMb, defaultWorkers, env, platform }) {
  if (mode === "skip" || extra.some((a) => /^--max-?[wW]orkers\b/.test(a)))
    return { extra, line: null };
  const cap = workerCap({ availableMb, totalMb, defaultWorkers, env, platform });
  if (cap === null || cap >= defaultWorkers) return { extra, line: null };
  if (platform === "win32")
    return {
      extra,
      line:
        `memory: ${availableMb} MB available, enough for ${cap} of ${defaultWorkers} test apps ` +
        "at once; the run opens them all (Windows pages rather than ending an app)",
    };
  return {
    extra: [...extra, `--maxWorkers=${cap}`],
    line:
      `memory: ${availableMb} MB available, so this run opens at most ${cap} test ` +
      `app${cap === 1 ? "" : "s"} at once (of ${defaultWorkers}); close what uses memory for a faster run`,
  };
}

/**
 * A file that must run with no other test app open beside it (#297): its name ends in
 * `.alone.test.ts`. A frame ceiling measures the machine as much as the app, and with 5 or 6
 * other test apps sharing the CPU every frame doubled. alone-files.test.ts keeps every file with
 * a frame ceiling one of these.
 */
export const isAloneFile = (f) => f.endsWith(ALONE_SUFFIX);

export { PASS_VAR };

/**
 * vitest's location filter, `<file>:<line>` (its parseFilter): the file part, else null. vitest
 * takes such a filter as one whole file path and refuses a run where no file is that path. Pure.
 */
const locationFile = (f) => /^(.*):\d+$/.exec(f)?.[1] ?? null;

/** `x/timing.json` -> `x/timing.alone.json`: the alone pass's report, beside the first's. */
const aloneReport = (p) => p.replace(/(\.[^./\\]*)?$/, ".alone$1");

/**
 * The vitest passes of a run, in order (#297): `together`, the run's files but the alone ones,
 * in parallel as always; then `alone`, the alone files only, one at a time
 * (`--no-file-parallelism`), with the run's options but no worker cap and each report file of its
 * own (`<name>.alone.<ext>`). PASS_VAR in `vars` names the pass, and vitest.config.ts gives the
 * project that pass's files; both passes get the run's file filters as they are, and vitest
 * matches them, so which files a filter takes is only ever vitest's reading. The one exception
 * is vitest's own: a line filter (`<file>:<line>`) names one whole file, and vitest refuses a run
 * that leaves that file out, so it goes only to the pass that holds its file. A run with filters
 * leaves out a pass none of them is for. The filters come first: after a bare flag vitest would
 * read a plain word as the flag's value (`--bail app-look` is `--bail=app-look`, splitArgs); a balanced shard (`shard`: the files the runner chose
 * for it) leaves out a pass with none of its files. A pass vitest finds no file for passes
 * (passWithNoTests); runPasses fails a run whose filters no pass found a file for.
 * [{ name, args, vars }]. Pure.
 */
export function planPasses(extra, { shard } = {}) {
  const { options, filters } = splitArgs(extra);
  const isFor = (aloneFiles) => (f) => {
    const file = locationFile(f);
    return file === null || isAloneFile(file) === aloneFiles;
  };
  const wanted = (aloneFiles) =>
    shard
      ? shard.some((f) => isAloneFile(f) === aloneFiles)
      : filters.length === 0 || filters.some(isFor(aloneFiles));
  const passes = [];
  if (wanted(false)) {
    passes.push({
      name: "together",
      args: [...filters.filter(isFor(false)), ...options],
      vars: { [PASS_VAR]: "together" },
    });
  }
  if (wanted(true)) {
    const args = [];
    for (let i = 0; i < options.length; i++) {
      const a = options[i];
      const bare = !a.includes("=") && i + 1 < options.length && !options[i + 1].startsWith("-");
      if (/^--max-?[wW]orkers\b/.test(a)) {
        if (bare) i++;
        continue;
      }
      if (isReportFile(a)) {
        const at = a.indexOf("=");
        if (at !== -1) args.push(`${a.slice(0, at)}=${aloneReport(a.slice(at + 1))}`);
        else if (bare) args.push(a, aloneReport(options[++i]));
        continue;
      }
      args.push(a);
    }
    passes.push({
      name: "alone",
      args: [...filters.filter(isFor(true)), ...args, "--no-file-parallelism"],
      vars: { [PASS_VAR]: "alone" },
    });
  }
  return passes;
}

/**
 * The file the test apps of a run note renderer losses they did not cause in (app-driver.ts,
 * KINETIC_RENDERER_LOSSES): one JSON line each, for the run's summary.
 */
const LOSSES_VAR = "KINETIC_RENDERER_LOSSES";

/**
 * The summary lines for renderer losses the tests did not cause (one JSON record per line in
 * `text`: { file, reason, exitCode, availableMb }), or [] for none. Pure.
 */
export function rendererLossSummary(text) {
  const losses = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const loss = JSON.parse(line);
      // only an end from outside (a signal: the OOM killer's); a crash is the renderer's own
      if (loss?.reason === "killed") losses.push(loss);
    } catch {}
  }
  if (losses.length === 0) return [];
  const n = losses.length;
  const files = [...new Set(losses.map((l) => l.file).filter(Boolean))];
  const mb = losses.map((l) => l.availableMb).filter(Number.isFinite);
  return [
    `${n} test app renderer${n === 1 ? " was" : "s were"} ended from outside the tests ` +
      `(${mb.length ? `${Math.min(...mb)} MB of memory available at the lowest` : "killed"}): ` +
      "most likely the out-of-memory killer (journalctl -t earlyoom, or the kernel's). The " +
      `failures in ${files.length ? files.join(", ") : "the files that lost one"} say nothing ` +
      "about the code: run them again when the machine has memory to spare " +
      "(node scripts/heavy-lock.mjs status shows what a run needs).",
  ];
}

/** The files that lost a test app's renderer to a kill from outside (the losses' text), once each. Pure. */
export function lostFiles(text) {
  const files = new Set();
  for (const line of String(text ?? "").split("\n")) {
    try {
      const loss = JSON.parse(line);
      if (loss?.reason === "killed" && typeof loss.file === "string" && loss.file)
        files.add(loss.file);
    } catch {}
  }
  return [...files].sort();
}

const RUN_NOTES_REPORTER = fileURLToPath(new URL("./test/run-notes-reporter.ts", import.meta.url));

/**
 * What every page step of a test app fails with once its renderer was ended from outside the
 * test: `<step>: the page's renderer was ended from outside the test (killed, exit code N`, at
 * the start of the error's message or of the message inside the driver's error (pageLost in
 * app-driver.ts, rendererLoss in renderer-loss.ts; a unit test keeps them the same). Anchored, so
 * an assertion that quotes the words is not taken for the loss (#217 review, N3).
 */
export const OUTSIDE_LOSS =
  /(?:^|^driver error: \{"name":"Error","message":")[a-zA-Z]+: the page's renderer was ended from outside the test \(killed, exit code -?\d+/;

/**
 * The notes of one attempt (scripts/test/run-notes.mjs): `run`, the run's end as vitest reported
 * it ({ reason, unhandled, failed, errors: each failed file's error messages }; null when it never
 * got there), the messages of the global setup teardowns that failed, and `done`: whether the
 * last teardown ran (every teardown ended cleanly). Pure.
 */
export function runNotes(text) {
  let run = null;
  const teardown = [];
  let done = false;
  for (const line of String(text ?? "").split("\n")) {
    let note;
    try {
      note = JSON.parse(line);
    } catch {
      continue;
    }
    if (note?.kind === "run")
      run = {
        reason: note.reason,
        unhandled: Number(note.unhandled) || 0,
        failed: note.failed ?? [],
        errors: note.errors ?? {},
      };
    else if (note?.kind === "teardown") teardown.push(String(note.message));
    else if (note?.kind === "teardown-done") done = true;
  }
  return { run, teardown, done };
}

/**
 * The files a failed run runs again once (#217): only when its notes explain the whole failure
 * and every failed file lost a test app's renderer to a kill from outside (the out-of-memory
 * killer), so a retry never hides a failure the code caused. Unexplained, and so never retried:
 * an exit code other than 1, no note of the run's end, a run cut short, an unhandled error, a
 * global setup's teardown that failed or no note that the last teardown ran (any teardown that
 * threw, through failTeardown or not), and a failed file holding any error other than the loss
 * (`OUTSIDE_LOSS`: a real failure before the loss, such as a flaky assertion, must surface).
 * Else null. Pure.
 *
 * The one gap left: vitest closes its worker pool after the teardowns, and an error there also
 * ends the run with 1 and leaves every note in place. It is rare (a worker that will not end),
 * and the second attempt runs in a fresh vitest with its own pool.
 */
export function oomRetry({ code, lost, notes }) {
  const run = notes?.run;
  // vitest ends a run whose tests failed with 1; any other code (a crash, a signal) can't tell
  if (code !== 1 || !run || run.reason !== "failed") return null;
  // every teardown must have ended cleanly (the teardown-done note; scripts/test/teardown-done.ts)
  if (!notes.done || run.unhandled > 0 || notes.teardown.length > 0) return null;
  if (!Array.isArray(run.failed) || run.failed.length === 0) return null;
  const outside = new Set(lost);
  // a file reruns only when every error in it is the loss: a real failure before it surfaces
  const onlyLoss = (f) => {
    const errors = run.errors?.[f];
    return (
      Array.isArray(errors) &&
      errors.length > 0 &&
      errors.every((e) => OUTSIDE_LOSS.test(String(e)))
    );
  };
  return run.failed.every((f) => outside.has(f) && onlyLoss(f))
    ? [...new Set(run.failed)].sort()
    : null;
}

/** A report file option: `--outputFile`, or `--outputFile.<reporter>`, with `=` or bare. */
const isReportFile = (a) => /^--outputFile(\.[\w-]+)?(=|$)/.test(a);

/**
 * The vitest arguments with the run-notes reporter added beside the run's own reporters
 * (vitest's default when it names none). Pure.
 */
export function withReport(extra) {
  const named = extra.some((a) => a === "--reporter" || a.startsWith("--reporter="));
  return [...extra, ...(named ? [] : ["--reporter=default"]), `--reporter=${RUN_NOTES_REPORTER}`];
}

/**
 * The vitest arguments to run `files` (file names) again: the files' paths, then the run's
 * options without its file filters (plain arguments, as runKind reads them) and without a report
 * file of its own (the first attempt's stays as it was). The paths come first, so a bare flag
 * (the alone pass's `--no-file-parallelism`) never takes one as its value. Pure.
 */
export function retryArgs(extra, files) {
  const { options } = splitArgs(extra);
  const out = [];
  for (let i = 0; i < options.length; i++) {
    const a = options[i];
    if (isReportFile(a)) {
      if (!a.includes("=") && i + 1 < options.length && !options[i + 1].startsWith("-")) i++;
      continue;
    }
    out.push(a);
  }
  return [...files.map((f) => join(INTEGRATION_DIR, f)), ...out];
}

/** Set to "0" (the stress runner does), a run never runs its lost files again. */
export const RERUN_VAR = "KINETIC_OOM_RERUN";

/**
 * Whether a run's time goes into the time history: only a pass in one attempt. A rerun's time
 * (attempt 1, the wait for memory, attempt 2) would skew the run's estimate (#217 review, M1).
 */
export const recordsTime = ({ code, retried }) => code === 0 && !retried;

/** How long a run waits for memory before running its lost files again. */
const RETRY_MEMORY_WAIT_S = 600;

// scratch files of this run (renderer-loss notes, reports), removed when it ends
const scratch = new Set();
const scratchPath = (what, ext) => {
  const p = join(
    tmpdir(),
    `kinetic-${what}-${process.pid}-${randomBytes(3).toString("hex")}.${ext}`,
  );
  scratch.add(p);
  return p;
};
/** Removes this run's scratch files (exitRun does; tests of runWithOomRetry too). */
export const removeScratch = () => {
  for (const p of scratch) rmSync(p, { force: true });
  scratch.clear();
};
const readOr = (p) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};
const fileList = (files) => files.join(", ");

/**
 * Runs vitest through `launch(args, vars)` (resolves its exit code), then, when the run failed
 * only in files whose test app the out-of-memory killer ended (oomRetry), runs those files once
 * more after memory allows, and says so (#217). Not in CI (`mode` skip): no such killer there,
 * and the run's reporters stay as CI sets them. Resolves the run's exit code: the second
 * attempt's when there is one (then `retried`), 128 + the signal's number when a signal ended
 * the wait between them ({ code, retried? }). Each rerun decision goes to the lock's log; a run
 * with RERUN_VAR "0" (a stress run's) never reruns.
 */
export async function runWithOomRetry(launch, extra, mode, o = {}) {
  const {
    memory = memoryNow,
    log,
    onWait,
    logEvent: note = logEvent,
    env = process.env,
    platform = process.platform,
    vars = {},
  } = o;
  // no out-of-memory killer to rerun after in CI or on Windows (it pages instead), as the
  // memory checks are off there: the run's reporters stay as they are
  const off = mode === "skip" || platform === "win32";
  const attempt = async (args) => {
    const losses = scratchPath("renderer-losses", "jsonl");
    const notes = off ? null : scratchPath("run-notes", "jsonl");
    // the test apps note renderer losses they did not cause here, for the run's summary
    process.env[LOSSES_VAR] = losses;
    const code = await launch(notes ? withReport(args) : args, {
      ...vars,
      [LOSSES_VAR]: losses,
      ...(notes ? { [RUN_NOTES_VAR]: notes } : {}),
    });
    delete process.env[LOSSES_VAR];
    const text = readOr(losses);
    for (const line of rendererLossSummary(text)) console.error(`\n${line}`);
    return { code, lost: lostFiles(text), notes: notes ? runNotes(readOr(notes)) : null };
  };
  const first = await attempt(extra);
  const files = off || ending ? null : oomRetry(first);
  if (!files) return { code: first.code };
  // every rerun decision lasts in the lock's log (~/.cache/kinetic/heavy-lock.log): a machine
  // that loses test apps every run shows there, not only in a scrolled-back console
  const noteRerun = (result) =>
    note(env, "oom-rerun", { checkout: basename(process.cwd()), files: fileList(files), result });
  // a stress run is there to see every failure: it never reruns (its runs say what they lost)
  if (env[RERUN_VAR] === "0") {
    console.error(
      `out of memory: ${fileList(files)} not run again: a stress run counts every failure`,
    );
    noteRerun("off: a stress run counts every failure");
    return { code: first.code };
  }
  console.error(
    `out of memory: every failure of this run is in ${fileList(files)}, whose test app the ` +
      "out-of-memory killer ended; running it once more when memory allows",
  );
  const mem = memory();
  const need = memoryNeed({ jobMb: jobMemoryMb("files", { files: 1 }), totalMb: mem.total });
  // no child runs between attempts: a signal ends the wait at once and the run with it (I2)
  let wake = () => {};
  const woken = new Promise((r) => {
    wake = r;
  });
  const owner = onSignal;
  signalOwner(() => wake());
  onWait?.();
  const waited = await waitForMemory({
    need,
    what: `running ${fileList(files)} again`,
    maxWaitS: RETRY_MEMORY_WAIT_S,
    memory,
    ...(log ? { log } : {}),
    stop: () => ending !== null,
    pause: (ms) =>
      Promise.race([
        woken,
        new Promise((r) => {
          setTimeout(r, ms).unref?.();
        }),
      ]),
  });
  // the mode's own owner again (kwin keeps one for the whole run): a signal reaches attempt 2
  onSignal = owner;
  if (ending) {
    noteRerun("stopped by a signal");
    return { code: 128 + (osConstants.signals[ending] ?? 2) };
  }
  if (!waited.ok) {
    console.error(
      `out of memory: still short after ${RETRY_MEMORY_WAIT_S / 60} min; ` +
        `${fileList(files)} not run again`,
    );
    noteRerun(`no memory after ${RETRY_MEMORY_WAIT_S / 60} min`);
    return { code: first.code };
  }
  const again = await attempt(retryArgs(extra, files));
  console.error(
    again.code === 0
      ? `out of memory: ${fileList(files)} passed when run again; the failures above were the machine's, not the code's`
      : `out of memory: ${fileList(files)} failed again when run again (see above)`,
  );
  noteRerun(again.code === 0 ? "passed" : "failed again");
  return { code: again.code, retried: true };
}

/** Names the file each test file that starts notes itself in (files-ran.ts), for runPasses. */
export const FILES_RAN_VAR = "KINETIC_FILES_RAN";

/**
 * Runs a run's passes (planPasses) in turn through `launch`, each with its own out-of-memory
 * rerun (runWithOomRetry), inside the run's one hold of the heavy lock (#297). The alone pass
 * runs even when the first failed, so one run reports every failure; a signal stops it. A run
 * with file filters that started no file in any pass (each test file notes its start,
 * files-ran.ts) fails, rather than passing having run nothing. Resolves the first failing
 * pass's code (0 when all pass) and whether any pass was run again. `shard`: a balanced shard's
 * files (planPasses).
 */
export async function runPasses(launch, extra, mode, o = {}) {
  const { shard, log = (l) => console.error(l) } = o;
  const ran = scratchPath("files-ran", "txt");
  let code = 0;
  let retried = false;
  for (const pass of planPasses(extra, { shard })) {
    if (ending) break;
    if (pass.name === "alone") {
      const which = shard ? fileList(shard.filter(isAloneFile)) : `the *${ALONE_SUFFIX} files`;
      log(`\nnext, one at a time with no other test app open (frame ceilings, #297): ${which}`);
    }
    const vars = { ...pass.vars, [FILES_RAN_VAR]: ran };
    const r = await runWithOomRetry(launch, pass.args, mode, { ...o, vars });
    if (code === 0) code = r.code;
    retried ||= Boolean(r.retried);
  }
  // a signal that lands as a pass passes ends the run all the same: never a pass without the rest
  if (ending && code === 0) code = 128 + (osConstants.signals[ending] ?? 2);
  const { filters } = splitArgs(extra);
  if (code === 0 && filters.length > 0 && !readOr(ran).trim()) {
    log(`\nno integration test file matches ${filters.join(" ")}: nothing was run`);
    code = 1;
  }
  return { code, retried };
}

/** The time-history key of an integration run with these (vitest) arguments. */
export const runKey = (extra) => `integration ${extra.join(" ")}`.trimEnd();

function connects(path) {
  return new Promise((resolve) => {
    const c = netConnect(path);
    c.on("connect", () => {
      c.destroy();
      resolve(true);
    });
    c.on("error", () => resolve(false));
  });
}

async function runKwin(lock, kwin, extra, shard) {
  const runtime = process.env.XDG_RUNTIME_DIR;
  const reaped = reapStale(runtime);
  if (reaped) console.error(`removed ${reaped} leftover virtual display run(s)`);
  const socket = `${RUN_PREFIX}${process.pid}-${randomBytes(3).toString("hex")}`;
  const stateFile = `${socket}.json`;
  const socketPath = join(runtime, socket);
  for (const f of [socketPath, `${socketPath}.lock`]) rmSync(f, { force: true });

  let kwinRun;
  let vitestRun;
  let child;
  // the vitest runs of attempts before the last (runWithOomRetry)
  const runs = [];
  let compDead = false;
  const cleanup = () => {
    if (child?.pid) killQuietly(-child.pid);
    // nothing in a virtual compositor needs a graceful exit
    if (kwinRun && !compDead) signalGuarded(kwinRun, "SIGKILL");
    for (const f of [stateFile, socket, `${socket}.lock`])
      rmSync(join(runtime, f), { force: true });
  };
  process.on("exit", cleanup);
  const done = (code, retried = false) => {
    cleanup();
    exitRun(lock, [kwinRun, ...runs, vitestRun], code, retried);
  };
  // Set before kwin starts, so a signal during startup cannot leak it. The test group gets
  // SIGTERM first and SIGKILL after a short grace period.
  signalOwner((sig) => {
    const code = 128 + osConstants.signals[sig];
    if (!child?.pid) return done(code);
    killQuietly(-child.pid, "SIGTERM");
    setTimeout(() => done(code), 3000).unref?.();
    child.once("exit", () => done(code));
  });

  // Guarded (spawnGuarded): if the runner is killed, even before kwin runs, the lock's holder
  // ends it before the lock goes. vitest below likewise.
  kwinRun = spawnGuarded(
    lock,
    kwin,
    ["--virtual", "--socket", socket, "--width", String(WIDTH), "--height", String(HEIGHT)],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const comp = kwinRun.child;
  let kwinErr = "";
  comp.stderr.on("data", (d) => {
    kwinErr += d;
  });
  comp.on("error", (e) => {
    kwinErr += String(e);
    compDead = true;
  });
  comp.on("exit", () => {
    compDead = true;
  });
  const record = (pid) => ({ pid, start: procStart(pid) });
  const state = { socket, wrapper: record(process.pid), kwin: record(comp.pid) };
  writeState(join(runtime, stateFile), state);

  let ready = false;
  for (let i = 0; i < 100 && !compDead; i++) {
    if (existsSync(socketPath) && (await connects(socketPath))) {
      ready = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready || compDead) {
    const gone = compDead ? null : new Promise((r) => comp.once("exit", r));
    cleanup();
    await gone;
    // kwin is gone: the holder forgets its group before the run goes on without it
    if (kwinRun.group && !groupAlive(kwinRun.group)) await lock.unguard(kwinRun.group);
    if (process.env.KINETIC_VDISPLAY === "fallback") {
      console.error(
        "virtual display did not start; KINETIC_VDISPLAY=fallback: using the real display",
      );
      return runDirect(lock, extra, shard, process.env, true);
    }
    console.error(
      `virtual display did not start, so no tests were run (windows would flash on your screen).\n${kwinErr.trim()}\nSet KINETIC_VDISPLAY=0 to run on the real display, or =fallback to do so only on failure.`,
    );
    process.exit(1);
  }
  console.error(`tests run on a private virtual display (${socket}, ${WIDTH}x${HEIGHT})`);
  const launch = (args, vars) =>
    new Promise((resolve) => {
      if (vitestRun) runs.push(vitestRun);
      // Its own process group, so a later run can kill vitest and Electron together if we are
      // killed.
      vitestRun = spawnGuarded(lock, process.execPath, vitestArgs(args), {
        stdio: "inherit",
        env: { ...kwinEnv(process.env, socket, kwin), ...vars, ...runnerMarks() },
        detached: true,
      });
      child = vitestRun.child;
      child.on("error", (e) => {
        console.error(`could not start vitest: ${e}`);
        done(1);
      });
      if (child.pid) {
        // Written in the same tick as the spawn; a kill in between is still found by its env.
        writeState(join(runtime, stateFile), { ...state, group: record(child.pid) });
      }
      const mine = child;
      mine.on("exit", (code, sig) => {
        // whatever the tests left in its group goes with it, before a second attempt starts
        killQuietly(-mine.pid);
        resolve(exitCodeFor(code, sig));
      });
    });
  const { code, retried } = await runPasses(launch, extra, lock.mode, { shard });
  done(code, retried);
}

async function runXvfb(lock, xvfb, extra, shard) {
  console.error(`tests run on a virtual X display (xvfb-run -s "${XVFB_SERVER_ARGS}")`);
  const runs = [];
  const launch = (args, vars) =>
    new Promise((resolve) => {
      // If Xvfb cannot start, xvfb-run prints why and exits non-zero, so the run fails.
      const run = spawnGuarded(
        lock,
        xvfb,
        ["-a", "-s", XVFB_SERVER_ARGS, process.execPath, ...vitestArgs(args)],
        {
          stdio: "inherit",
          env: { ...xvfbEnv(process.env, findOnPath("Xvfb")), ...vars, ...runnerMarks() },
        },
      );
      runs.push(run);
      run.child.on("error", (e) => {
        console.error(`could not start xvfb-run, so no tests were run: ${e}`);
        process.exit(1);
      });
      signalOwner((s) => signalGuarded(run, s));
      run.child.on("exit", (code, sig) => {
        if (run.group) signalGuarded(run, "SIGKILL"); // Xvfb or tests xvfb-run left behind
        resolve(exitCodeFor(code, sig));
      });
    });
  const { code, retried } = await runPasses(launch, extra, lock.mode, { shard });
  exitRun(lock, runs, code, retried);
}

if (isMain(import.meta.url)) {
  let hold;
  let kind;
  let key;
  let extra;
  let shard;
  try {
    const parsed = parseHoldFlags(process.argv.slice(2));
    hold = parsed.flags;
    // --balanced-shard=I/N becomes the file filters of shard I of N, split by measured run time
    // (scripts/test-shards.mjs); the lock queue still sees it as a full-suite run, and its
    // recorded time is kept under the shard's name, not under its (changing) file list.
    kind = runKind(parsed.rest);
    key = runKey(parsed.rest);
    extra = expandBalancedShard(
      parsed.rest,
      listIntegrationFiles(),
      readDurations(),
      INTEGRATION_DIR,
    );
    shard = balancedShard(parsed.rest, listIntegrationFiles(), readDurations());
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const lock = await prepareRun(kind, key, hold);
  takeSignals();
  {
    const mem = memoryNow();
    const capped = capWorkers(extra, {
      mode: lock.mode,
      availableMb: mem.available,
      totalMb: mem.total,
      defaultWorkers: vitestWorkers(),
      env: process.env,
      platform: process.platform,
    });
    extra = capped.extra;
    if (capped.line) console.error(capped.line);
  }
  // the test files' boundary (#176) and memory check (#217): not in CI or on Windows; never one
  // inherited
  delete process.env[GATE_VAR];
  const gate = await serveGate(lock).catch((e) => {
    console.error(
      `no lock gate between test files (${e.message}); the run holds the lock to its end`,
    );
    return null;
  });
  if (gate) process.env[GATE_VAR] = gate;
  const choice = chooseDisplay({
    platform: process.platform,
    env: process.env,
    tools: {
      kwin: findOnPath("kwin_wayland"),
      xvfb: findOnPath("xvfb-run"),
    },
    runtimePrivate: runtimeIsPrivate(statOrNull(process.env.XDG_RUNTIME_DIR), process.getuid?.()),
  });
  if (choice.notice) console.error(choice.notice);
  if (choice.mode === "fail") {
    console.error("no tests were run.");
    process.exit(1);
  }
  if (choice.mode === "kwin") await runKwin(lock, findOnPath("kwin_wayland"), extra, shard);
  else if (choice.mode === "xvfb") await runXvfb(lock, findOnPath("xvfb-run"), extra, shard);
  else await runDirect(lock, extra, shard, process.env, process.env.KINETIC_VDISPLAY === "0");
}
