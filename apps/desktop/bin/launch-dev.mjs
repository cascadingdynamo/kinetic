// The "Kinetic (dev)" menu launcher. Runs under Electron's own Node (ELECTRON_RUN_AS_NODE=1), so
// it needs neither nvm nor a system Node. It rebuilds a stale build, starts the app, and never
// fails silently: a failed build or startup is written to a log and shown in a dialog.
// Test overrides: --desktop <dir> --electron <path> --log <file> --build <script> --startup-ms <n>
import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IN_USE_EXIT } from "./dist-use.mjs";
import { builtInMode, isStale } from "./stale.mjs";

const STARTUP_MS = 20000;
const LOG_KEEP_BYTES = 256 * 1024;

const flag = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const desktop = flag("desktop") ?? join(dirname(fileURLToPath(import.meta.url)), "..");
const electron = flag("electron") ?? process.execPath;
const build = flag("build") ?? join(desktop, "build.mjs");
const startupMs = Number(flag("startup-ms") ?? STARTUP_MS);
const stateHome = process.env.XDG_STATE_HOME?.startsWith("/")
  ? process.env.XDG_STATE_HOME
  : join(homedir(), ".local/state");
const log = flag("log") ?? join(stateHome, "kinetic", "launcher.log");
const main = join(desktop, "dist", "main.cjs");

// GIT_* must not leak into children: build.mjs runs git (see the m2 repo-config incident).
function childEnv({ asNode }) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith("GIT_") && (asNode || k !== "ELECTRON_RUN_AS_NODE")) env[k] = v;
  }
  return env;
}

function prepareLog() {
  mkdirSync(dirname(log), { recursive: true });
  if (existsSync(log) && statSync(log).size > LOG_KEEP_BYTES) {
    const all = readFileSync(log);
    writeFileSync(log, all.subarray(all.length - LOG_KEEP_BYTES));
  }
  appendFileSync(log, `\n=== ${new Date().toISOString()} launching Kinetic (dev) ===\n`);
}

/** Show the message with the first dialog tool that works; always also write it to the log. */
function report(message) {
  try {
    appendFileSync(log, `${message}\n`);
  } catch {
    // The log itself is unwritable; the dialog is all that is left.
  }
  process.stderr.write(`${message}\n`);
  const tools = [
    ["kdialog", ["--error", message]],
    ["zenity", ["--error", "--text", message]],
    ["notify-send", ["Kinetic", message]],
  ];
  for (const [cmd, args] of tools) {
    const r = spawnSync(cmd, args, { stdio: "ignore", env: childEnv({ asNode: true }) });
    if (!r.error && r.status === 0) break;
  }
  process.exit(1);
}

try {
  prepareLog();
} catch (e) {
  report(`Kinetic couldn't start. Details are in ${log}. (${e.message})`);
}

if (isStale(desktop)) {
  const fd = openSync(log, "a");
  const r = spawnSync(process.execPath, [build], {
    cwd: desktop,
    stdio: ["ignore", fd, fd],
    env: childEnv({ asNode: true }),
  });
  closeSync(fd);
  if (!r.error && r.status === IN_USE_EXIT) {
    // An integration run holds this checkout's build (dist-use.mjs). The build it made is a
    // complete one; in the launcher's mode it is fine to start, only a little older.
    if (!builtInMode(desktop, childEnv({ asNode: true }))) {
      report("A test run is using this copy of Kinetic. Open it again when the run finishes.");
    }
    appendFileSync(log, "Not rebuilt: a test run is using this build. Starting it as it is.\n");
  } else if (r.error || r.status !== 0) {
    report(`Kinetic couldn't build. Details are in ${log}.`);
  }
}

const fd = openSync(log, "a");
const child = spawn(electron, [main], {
  cwd: desktop,
  detached: true,
  stdio: ["ignore", fd, fd],
  env: childEnv({ asNode: false }),
});
closeSync(fd);

const failed = () => report(`Kinetic couldn't start. Details are in ${log}.`);
child.on("error", (e) => {
  appendFileSync(log, `${e.message}\n`);
  failed();
});
child.on("exit", (code, signal) => {
  if (code === 0) process.exit(0);
  appendFileSync(
    log,
    `Kinetic exited with ${code === null ? `signal ${signal}` : `code ${code}`}.\n`,
  );
  failed();
});
setTimeout(() => {
  // Still running after the startup window: it started. Let go of it.
  child.unref();
  process.exit(0);
}, startupMs);
