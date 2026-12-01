// Runs the integration tests on an invisible virtual display where one can be made, so test
// windows never flash on the developer's screen. Falls back to a plain vitest run otherwise.
// Usage: node scripts/test-integration.mjs [vitest args]   (CI keeps its own xvfb; see ci.yml)
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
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
  return { ...rest, WAYLAND_DISPLAY: socket, KINETIC_VDISPLAY_ACTIVE: "1" };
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
  child.on("exit", (code, sig) => process.exit(code ?? (sig ? 130 : 1)));
}

async function runKwin(kwin, extra) {
  const socket = `kinetic-test-${process.pid}`;
  const runtime = process.env.XDG_RUNTIME_DIR;
  const comp = spawn(
    kwin,
    ["--virtual", "--socket", socket, "--width", String(WIDTH), "--height", String(HEIGHT)],
    { stdio: "ignore" },
  );
  let dead = false;
  comp.on("exit", () => {
    dead = true;
  });
  const stop = () => {
    if (!dead) comp.kill("SIGKILL"); // a virtual compositor holds nothing worth a graceful exit
  };
  process.on("exit", stop);
  for (let i = 0; i < 100 && !dead && !existsSync(join(runtime, socket)); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (dead || !existsSync(join(runtime, socket))) {
    stop();
    console.error("virtual display did not start; running on the real display");
    return runDirect(extra);
  }
  console.error(`tests run on a private virtual display (${socket}, ${WIDTH}x${HEIGHT})`);
  const child = spawn(process.execPath, vitestArgs(extra), {
    stdio: "inherit",
    env: kwinEnv(process.env, socket),
  });
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => child.kill(s));
  child.on("exit", (code, sig) => {
    stop();
    process.exit(code ?? (sig ? 130 : 1));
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
  child.on("exit", (code, sig) => process.exit(code ?? (sig ? 130 : 1)));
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
