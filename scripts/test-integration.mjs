// Runs the integration tests on an invisible virtual display where one can be made, so test
// windows never flash on the developer's screen. Falls back to a plain vitest run otherwise.
// Usage: node scripts/test-integration.mjs [vitest args]   (CI keeps its own xvfb; see ci.yml)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect as netConnect } from "node:net";
import { constants as osConstants } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Larger than the biggest test window (2259x1271).
const WIDTH = 2600;
const HEIGHT = 1700;

/** Is `name` an executable on PATH? */
export function findOnPath(name, env = process.env, exists = existsSync) {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (dir && exists(join(dir, name))) return join(dir, name);
  }
  return null;
}

/**
 * Pure choice of how to run. `tools` maps "kwin" / "xvfb" to a path or null.
 * Returns { mode: "kwin" | "xvfb" | "direct", notice? }.
 */
export function chooseDisplay({ platform, env, tools }) {
  if (platform !== "linux") return { mode: "direct" };
  if (env.CI || env.KINETIC_VDISPLAY === "0") return { mode: "direct" };
  if (env.KINETIC_VDISPLAY_ACTIVE) return { mode: "direct" };
  if (tools.kwin && env.XDG_RUNTIME_DIR) return { mode: "kwin" };
  if (tools.xvfb) return { mode: "xvfb" };
  return {
    mode: "direct",
    notice: "no virtual display tool (kwin_wayland, xvfb-run) found; test windows may flash",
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

/**
 * Which recorded runs are stale: their wrapper is gone (a hard kill leaves them behind).
 * `isAlive(pid, start)` must be false for a dead pid or one reused by another process.
 */
export function staleRuns(runs, isAlive) {
  return runs.filter((r) => !isAlive(r.wrapperPid, r.wrapperStart));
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

const RUN_PREFIX = "kinetic-test-";
const killQuietly = (pid, sig = "SIGKILL") => {
  try {
    process.kill(pid, sig);
  } catch {}
};

/** Kills what earlier hard-killed runs left (kwin, the test process group) and removes their files. */
export function reapStale(runtime) {
  const runs = [];
  for (const f of readdirSync(runtime)) {
    if (!f.startsWith(RUN_PREFIX) || !f.endsWith(".json")) continue;
    try {
      runs.push({ ...JSON.parse(readFileSync(join(runtime, f), "utf8")), file: f });
    } catch {}
  }
  const stale = staleRuns(runs, (pid, start) => procStart(pid) === start);
  for (const r of stale) {
    if (r.groupPid) killQuietly(-r.groupPid);
    if (r.kwinPid) killQuietly(r.kwinPid);
    for (const f of [r.file, r.socket, `${r.socket}.lock`])
      rmSync(join(runtime, f), { force: true });
  }
  return stale.length;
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
  // Registered before kwin starts, so a signal during startup cannot leak it.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      cleanup();
      process.exit(128 + osConstants.signals[sig]);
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
  writeFileSync(
    join(runtime, stateFile),
    JSON.stringify({
      wrapperPid: process.pid,
      wrapperStart: procStart(process.pid),
      kwinPid: comp.pid,
      socket,
    }),
  );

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
  const state = JSON.parse(readFileSync(join(runtime, stateFile), "utf8"));
  writeFileSync(join(runtime, stateFile), JSON.stringify({ ...state, groupPid: child.pid }));
  child.on("exit", (code, sig) => {
    cleanup();
    process.exit(exitCodeFor(code, sig));
  });
}

function runXvfb(xvfb, extra) {
  console.error("tests run on a virtual X display (xvfb)");
  const { WAYLAND_DISPLAY: _w, ...env } = process.env;
  const child = spawn(
    xvfb,
    ["-a", "-s", `-screen 0 ${WIDTH}x${HEIGHT}x24`, process.execPath, ...vitestArgs(extra)],
    {
      stdio: "inherit",
      env: { ...env, KINETIC_VDISPLAY_ACTIVE: "1", ELECTRON_OZONE_PLATFORM_HINT: "x11" },
    },
  );
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
  child.on("exit", (code, sig) => process.exit(exitCodeFor(code, sig)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const extra = process.argv.slice(2);
  const choice = chooseDisplay({
    platform: process.platform,
    env: process.env,
    tools: {
      kwin: findOnPath("kwin_wayland"),
      xvfb: findOnPath("xvfb-run"),
    },
  });
  if (choice.notice) console.error(choice.notice);
  if (choice.mode === "kwin") await runKwin(findOnPath("kwin_wayland"), extra);
  else if (choice.mode === "xvfb") runXvfb(findOnPath("xvfb-run"), extra);
  else runDirect(extra);
}
