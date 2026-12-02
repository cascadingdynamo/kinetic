// Runs the integration tests on an invisible virtual display where one can be made, so test
// windows never flash on the developer's screen. Falls back to a plain vitest run otherwise.
// Usage: node scripts/test-integration.mjs [vitest args]
// CI runs it with KINETIC_VDISPLAY=xvfb (see ci.yml), so CI and local xvfb use the same server.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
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
import { dirname, join } from "node:path";
import {
  acquireHeavyLock,
  availableMb,
  findOnPath,
  memoryFloorMb,
  waitForMemory,
} from "./heavy-lock.mjs";
import { isMain } from "./is-main.mjs";

export { findOnPath };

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
  return {
    mode: "direct",
    notice: shared
      ? "the runtime folder (XDG_RUNTIME_DIR) is not private to you, so no virtual display is made; test windows may flash"
      : "no virtual display tool (kwin_wayland, xvfb-run) found; test windows may flash",
  };
}

/** Env for the test run on the private Wayland socket: no path back to the real display. */
export function kwinEnv(env, socket) {
  const { DISPLAY: _d, ...rest } = env;
  const { WAYLAND_SOCKET: _s, ...clean } = rest;
  return {
    ...clean,
    WAYLAND_DISPLAY: socket,
    ELECTRON_OZONE_PLATFORM_HINT: "wayland",
    KINETIC_VDISPLAY_ACTIVE: "1",
  };
}

function vitestArgs(extra) {
  const require = createRequire(import.meta.url);
  const pkgPath = require.resolve("vitest/package.json");
  const bin = join(dirname(pkgPath), require(pkgPath).bin.vitest);
  return [bin, "run", "--project", "integration", ...extra];
}

function runDirect(extra, env = process.env) {
  const child = spawn(process.execPath, vitestArgs(extra), { stdio: "inherit", env });
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
  child.on("exit", (code, sig) => process.exit(exitCodeFor(code, sig)));
}

/** Exit code for a child that ended by a signal (128 + signal number, as a shell reports it). */
export function exitCodeFor(code, sig) {
  if (code !== null && code !== undefined) return code;
  return sig ? 128 + (osConstants.signals[sig] ?? 2) : 1;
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
 * records are deleted without signalling anything. Without /proc nothing is reaped.
 */
export function reapStale(runtime, d = realDeps()) {
  if (!d.hasProc) return 0;
  let reaped = 0;
  for (const f of d.list(runtime)) {
    if (!f.startsWith(RUN_PREFIX) || !f.endsWith(".json")) continue;
    const file = join(runtime, f);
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
 * SIGKILLs a recorded run's kwin and test group (each only once proven ours); drops its files.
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
  for (const x of [f, socket, `${socket}.lock`]) d.remove(join(runtime, x));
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
    if (!f.startsWith(`${RUN_PREFIX}${wrapperPid}-`) || !f.endsWith(".json")) continue;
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

/** The app harness makes every test profile (userData) folder in here (app-harness.ts). */
export const PROFILES_DIR_NAME = "kinetic-test-profiles";
const PROFILE_MAX_AGE_MS = 6 * 3600_000;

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

const realProfileDeps = () => ({
  hasProc: existsSync("/proc/self/stat"),
  uid: process.getuid?.(),
  now: Date.now,
  list: (dir) => readdirSync(dir),
  lstat: (p) => lstatSync(p),
  liveRefs,
  remove: (p) => rmSync(p, { recursive: true, force: true }),
});

/**
 * Removes test profile folders that killed runs left in `parent`. Like reapStale it acts only
 * on proof: a folder goes only if it is our own real folder (no link) named profile-*, older
 * than 6 hours, and no live process names it in its command line or environment. Without /proc
 * (or a parent that is not our own real folder) nothing is removed. Returns how many went.
 */
export function reapProfiles(parent, d = realProfileDeps()) {
  if (!d.hasProc || d.uid === undefined) return 0;
  try {
    const p = d.lstat(parent);
    if (!p.isDirectory() || p.isSymbolicLink() || p.uid !== d.uid) return 0;
  } catch {
    return 0;
  }
  let refs;
  try {
    refs = d.liveRefs();
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of d.list(parent)) {
    if (!/^profile-[\w-]+$/.test(name)) continue;
    const path = join(parent, name);
    let st;
    try {
      st = d.lstat(path);
    } catch {
      continue;
    }
    if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== d.uid) continue;
    if (d.now() - st.mtimeMs < PROFILE_MAX_AGE_MS) continue;
    if (refs.some((r) => r.includes(path))) continue;
    d.remove(path);
    removed++;
  }
  return removed;
}

/**
 * Before any Electron starts: the machine-wide heavy-job lock (one run at a time across all
 * checkouts), then the memory floor, then removal of profiles that killed runs left behind.
 */
async function prepareRun() {
  await acquireHeavyLock();
  if (process.env.CI) return;
  let floorMb;
  try {
    floorMb = memoryFloorMb();
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const mem = await waitForMemory({ floorMb, available: availableMb });
  if (!mem.ok) {
    console.error(mem.message);
    process.exit(2);
  }
  try {
    const n = reapProfiles(join(tmpdir(), PROFILES_DIR_NAME));
    if (n) console.error(`removed ${n} leftover test profile folder(s)`);
  } catch {}
}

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

async function runKwin(kwin, extra) {
  const runtime = process.env.XDG_RUNTIME_DIR;
  const reaped = reapStale(runtime);
  if (reaped) console.error(`removed ${reaped} leftover virtual display run(s)`);
  const socket = `${RUN_PREFIX}${process.pid}-${randomBytes(3).toString("hex")}`;
  const stateFile = `${socket}.json`;
  const socketPath = join(runtime, socket);
  for (const f of [socketPath, `${socketPath}.lock`]) rmSync(f, { force: true });

  let comp;
  let child;
  let compDead = false;
  const cleanup = () => {
    if (child?.pid) killQuietly(-child.pid);
    if (comp && !compDead) comp.kill("SIGKILL"); // nothing in a virtual compositor needs a graceful exit
    for (const f of [stateFile, socket, `${socket}.lock`])
      rmSync(join(runtime, f), { force: true });
  };
  process.on("exit", cleanup);
  // Registered before kwin starts, so a signal during startup cannot leak it. The test group
  // gets SIGTERM first and SIGKILL after a short grace period.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      const code = 128 + osConstants.signals[sig];
      if (!child?.pid) {
        cleanup();
        process.exit(code);
      }
      killQuietly(-child.pid, "SIGTERM");
      setTimeout(() => {
        cleanup();
        process.exit(code);
      }, 3000).unref?.();
      child.once("exit", () => {
        cleanup();
        process.exit(code);
      });
    });
  }

  comp = spawn(
    kwin,
    ["--virtual", "--socket", socket, "--width", String(WIDTH), "--height", String(HEIGHT)],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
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
    cleanup();
    if (process.env.KINETIC_VDISPLAY === "fallback") {
      console.error(
        "virtual display did not start; KINETIC_VDISPLAY=fallback: using the real display",
      );
      return runDirect(extra);
    }
    console.error(
      `virtual display did not start, so no tests were run (windows would flash on your screen).\n${kwinErr.trim()}\nSet KINETIC_VDISPLAY=0 to run on the real display, or =fallback to do so only on failure.`,
    );
    process.exit(1);
  }
  console.error(`tests run on a private virtual display (${socket}, ${WIDTH}x${HEIGHT})`);
  // Its own process group, so a later run can kill vitest and Electron together if we are killed.
  child = spawn(process.execPath, vitestArgs(extra), {
    stdio: "inherit",
    env: kwinEnv(process.env, socket),
    detached: true,
  });
  child.on("error", (e) => {
    console.error(`could not start vitest: ${e}`);
    cleanup();
    process.exit(1);
  });
  if (child.pid) {
    // Written in the same tick as the spawn; a kill in between is still found by its env.
    writeState(join(runtime, stateFile), { ...state, group: record(child.pid) });
  }
  child.on("exit", (code, sig) => {
    cleanup();
    process.exit(exitCodeFor(code, sig));
  });
}

function runXvfb(xvfb, extra) {
  console.error(`tests run on a virtual X display (xvfb-run -s "${XVFB_SERVER_ARGS}")`);
  const { WAYLAND_DISPLAY: _w, ...env } = process.env;
  // If Xvfb cannot start, xvfb-run prints why and exits non-zero, so the run fails.
  const child = spawn(
    xvfb,
    ["-a", "-s", XVFB_SERVER_ARGS, process.execPath, ...vitestArgs(extra)],
    {
      stdio: "inherit",
      env: { ...env, KINETIC_VDISPLAY_ACTIVE: "1", ELECTRON_OZONE_PLATFORM_HINT: "x11" },
    },
  );
  child.on("error", (e) => {
    console.error(`could not start xvfb-run, so no tests were run: ${e}`);
    process.exit(1);
  });
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
  child.on("exit", (code, sig) => process.exit(exitCodeFor(code, sig)));
}

if (isMain(import.meta.url)) {
  const extra = process.argv.slice(2);
  await prepareRun();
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
  if (choice.mode === "kwin") await runKwin(findOnPath("kwin_wayland"), extra);
  else if (choice.mode === "xvfb") runXvfb(findOnPath("xvfb-run"), extra);
  else runDirect(extra);
}
