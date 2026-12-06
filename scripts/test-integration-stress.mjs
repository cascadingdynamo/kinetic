// Runs the integration tests several times while every core is busy, to shake out races that
// only show under load (issue #26). Local only; CI never runs it.
// Usage: npm run test:integration:stress -- [files...] [--load N] [--runs R] [--min-mem-gb G]
//        [--gpu-delay S]
//   --load N        busy loops to run (default: one per core); 0 runs without load
//   --gpu-delay S   hold every Electron's GPU process S seconds at its start (Linux), as a cold
//                   disk on a CI runner does: the page draws no frame until then (issue #77).
//                   Default 0
//   --runs R        how many times to run the tests (default 3); every run is reported
//   --min-mem-gb G  the memory a run needs available, outright; 0 turns the check off. Default:
//                   what an integration run waits for (its own processes and one test app,
//                   jobMemoryMb, #217), which the lock waits for before the first run; each run
//                   opens as many test apps at once as fit; the runner stops before a later run
//                   with less
//   --self-test     also print the busy-loop and thread counts (for the runner's own tests)
//   --estimate MIN, --long "<reason>", --needed-by "<what waits on it>"   the heavy lock's hold
//                   (#176): the estimate is the runs times the last run's time, with a margin
//                   (else the kind's typical time); an --estimate over 30 min needs --long, a
//                   worked-out one only warns. Between runs the runner gives
//                   the lock way to waiting work (the busy loops stop meanwhile), unless
//                   --needed-by; 10 min past its estimate it stops unless re-justified with
//                   `node scripts/heavy-lock.mjs extend "<reason>"`
// The busy loops are worker threads inside this process, so they end with it, even on SIGKILL.
// Each run is its own process group, stopped on exit, SIGINT, SIGTERM, SIGHUP or a crash. On the
// virtual-display path the wrapper starts vitest (and Electron) in a further group of their own;
// the wrapper ends that group on SIGTERM, and when the runner has to SIGKILL (a wedged wrapper,
// a crash) it kills that group too, found through the wrapper's state file. Each run's group is
// guarded by the heavy lock before it starts (spawnGuarded), so if the runner itself is
// SIGKILLed the lock's holder ends the run (SIGTERM first, so the wrapper ends its own groups)
// before the lock goes.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism, constants as osConstants } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import {
  acquireHeavyLock,
  DEFAULT_ESTIMATE_MS,
  GAVE_UP,
  jobMemoryMb,
  lastDuration,
  maxWaitS,
  memoryGate,
  memoryNeed,
  memoryNow,
  parseHoldFlags,
  recordDuration,
  spawnGuarded,
  withMargin,
} from "./heavy-lock.mjs";
import { isMain } from "./is-main.mjs";
import { killRecorded, RERUN_VAR, runFileCount } from "./test-integration.mjs";
import { listIntegrationFiles } from "./test-shards.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE =
  "usage: npm run test:integration:stress -- [files...] [--load N] [--runs R] [--min-mem-gb G] [--gpu-delay S]\n" +
  '         [--estimate MIN] [--long "<reason>"] [--needed-by "<what waits on it>"]';

/** Reads the command line. Throws a message naming the bad option. */
export function parseArgs(all, { cpus, platform = process.platform }) {
  const { flags, rest: argv } = parseHoldFlags(all);
  const opts = {
    files: [],
    load: cpus,
    runs: 3,
    minMemGb: null,
    gpuDelay: 0,
    selfTest: false,
    hold: flags,
  };
  const number = (name, raw, { min, integer }) => {
    const n = Number(raw);
    if (
      raw === undefined ||
      raw === "" ||
      !Number.isFinite(n) ||
      n < min ||
      (integer && !Number.isInteger(n))
    )
      throw new Error(
        `${name} needs ${integer ? "a whole number" : "a number"} of at least ${min}, got ${raw ?? "nothing"}`,
      );
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--self-test") {
      opts.selfTest = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      opts.files.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq < 0 ? arg : arg.slice(0, eq);
    const raw = eq < 0 ? argv[++i] : arg.slice(eq + 1);
    if (name === "--load") opts.load = number(name, raw, { min: 0, integer: true });
    else if (name === "--runs") opts.runs = number(name, raw, { min: 1, integer: true });
    else if (name === "--min-mem-gb") opts.minMemGb = number(name, raw, { min: 0, integer: false });
    else if (name === "--gpu-delay") opts.gpuDelay = number(name, raw, { min: 0, integer: false });
    else throw new Error(`unknown option ${name}`);
  }
  // the hold uses Chromium's --gpu-startup-dialog and SIGUSR1 (electron-harness.ts, gpuHoldMs)
  if (opts.gpuDelay > 0 && platform !== "linux")
    throw new Error(
      `--gpu-delay works only on Linux (this is ${platform}); it would do nothing here`,
    );
  return opts;
}

/** The time-history key of one run of `files` under load. */
export const runKey = (files) => `stress-run ${files.join(" ")}`.trimEnd();

/**
 * The hold's estimate in ms: --estimate, else the runs times one run's last recorded time
 * (under load, else a plain integration run of the same files) with a margin (withMargin),
 * else the runs times the kind's typical time.
 * `last(key)` reads the history.
 */
export function stressEstimateMs(opts, last) {
  if (opts.hold?.estimateMin) return opts.hold.estimateMin * 60_000;
  const plain = `integration ${opts.files.join(" ")}`.trimEnd();
  const perRun = last(runKey(opts.files)) ?? last(plain);
  // a recorded time gets a margin for a slower session; the kind's typical time is one already
  if (perRun) return withMargin(opts.runs * perRun);
  return opts.runs * DEFAULT_ESTIMATE_MS[opts.files.length > 0 ? "files" : "suite"];
}

/** The environment of each run: no out-of-memory rerun, and the GPU delay when asked for. */
export function runEnv(env, opts) {
  // a stress run is there to see every failure: its runs never rerun a file the out-of-memory
  // killer hit (test-integration.mjs, RERUN_VAR; #217 review, I3)
  const run = { ...env, [RERUN_VAR]: "0" };
  return opts.gpuDelay > 0 ? { ...run, KINETIC_TEST_GPU_DELAY_S: String(opts.gpuDelay) } : run;
}

/**
 * Whether there is memory enough for a run (MB available against MB needed). The runner refuses
 * rather than warns: each run starts several Electron windows, and below the need the
 * out-of-memory killer ends test processes (or other work on the machine), so a failed run would
 * say nothing about races.
 */
export function memoryVerdict(availableMb, needMb) {
  if (needMb <= 0 || availableMb >= needMb)
    return { ok: true, message: `${availableMb} MB available` };
  return {
    ok: false,
    message:
      `not enough free memory: ${availableMb} MB available, a run needs ${needMb} MB. Each run ` +
      "starts Electron windows; with less, the out-of-memory killer ends processes and the " +
      "failures say nothing about races. Free some memory, or pass --min-mem-gb G (0 turns " +
      "this off).",
  };
}

/**
 * The MB of memory a run needs available: --min-mem-gb outright, else what an integration run
 * waits for (the heavy lock's figure for its own processes and one test app, plus the
 * out-of-memory killer's room): each run caps its test apps at what fits then (#217).
 */
export function stressNeedMb(opts, { totalMb, env = process.env, platform = process.platform }) {
  if (opts.minMemGb !== null) return Math.round(opts.minMemGb * 1024);
  return memoryNeed({ jobMb: jobMemoryMb("files", { files: 1 }), totalMb, env, platform }).needMb;
}

/**
 * The exit code: 0 when every run passed, 1 when any run failed, 2 when a memory refusal stopped
 * the runs before any failed. A failed run outranks the refusal, so a script that checks for 1
 * does not miss it.
 */
export function finalCode({ runs, done, passed, refused }) {
  if (passed < done) return 1;
  if (refused) return 2;
  return passed === runs ? 0 : 1;
}

/** The process's OS thread count, where the platform says (Linux), else null. */
function threadCount() {
  try {
    const m = /^Threads:\s+(\d+)/m.exec(readFileSync("/proc/self/status", "utf8"));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

const isWindows = process.platform === "win32";

/**
 * Signals a run's whole process group (its whole tree on Windows). A SIGKILL also kills the
 * test group the wrapper recorded in its state file (vitest and Electron run detached from the
 * wrapper on the virtual-display path, so the wrapper's group does not hold them). Never throws.
 */
function killGroup(pid, sig) {
  if (isWindows) {
    // taskkill /T walks the tree by parent pid, so it reaches the tests from the wrapper.
    // After the wrapper has exited it cannot find them; leftovers are then the wrapper's job.
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  if (sig === "SIGKILL") {
    try {
      killRecorded(process.env.XDG_RUNTIME_DIR, pid);
    } catch {
      // a recorded process went away between the check and the kill
    }
  }
  try {
    process.kill(-pid, sig);
  } catch {
    // already gone
  }
}

/**
 * Whether anything in a run's process group is left. Windows has no process groups: this says
 * false there, so after a normal run nothing checks for leftovers (and once the wrapper has
 * exited, taskkill /T could not find its orphans anyway). On Windows the wrapper's direct mode
 * ends its own vitest; the runner relies on that.
 */
function groupAlive(pid) {
  if (isWindows) return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Resolves true once `test()` holds, false if `ms` pass first. */
async function until(test, ms) {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
}

if (isMain(import.meta.url)) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2), { cpus: availableParallelism() });
  } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    process.exit(2);
  }
  const command = process.env.KINETIC_STRESS_COMMAND || join(HERE, "test-integration.mjs");
  const workers = new Set();
  let child = null;
  let stopping = false;
  let baseThreads = null;

  const report = (phase) => {
    if (opts.selfTest)
      console.log(
        `stress-self-test ${JSON.stringify({ phase, workers: workers.size, threads: threadCount() })}`,
      );
  };
  const stopLoad = async () => {
    await Promise.all([...workers].map((w) => w.terminate()));
    await until(() => workers.size === 0, 2000);
    // A worker's exit event comes a few ms before its OS thread is gone: wait for the thread.
    await until(() => baseThreads === null || (threadCount() ?? 0) <= baseThreads, 2000);
  };
  // test-integration.mjs gives its own tests 3 s to stop before it kills them. Tests of the
  // runner shorten the wait.
  const graceMs = Number(process.env.KINETIC_STRESS_GRACE_MS) || 5000;
  /** Ends the current run's process group: SIGTERM, then SIGKILL after a grace period. */
  const stopRun = async (sig = "SIGTERM") => {
    const c = child;
    if (!c?.pid) return;
    killGroup(c.pid, sig);
    const done = await until(() => c.exitCode !== null || c.signalCode !== null, graceMs);
    if (!(await until(() => !groupAlive(c.pid), done ? 2000 : 0))) killGroup(c.pid, "SIGKILL");
    await until(() => !groupAlive(c.pid), 2000);
  };

  // One machine-wide lock for all the runs (each run sees it held and does not wait again);
  // the memory floor is checked once it is ours, so a waiting runner does not judge too early.
  // A stress session is long anyway: it waits as long as it takes, unless told otherwise.
  const files = runFileCount(opts.files, listIntegrationFiles());
  const needMb = stressNeedMb(opts, { totalMb: memoryNow().total });
  // the lock waits for that much before the first run (#217)
  if (opts.minMemGb !== null) process.env.KINETIC_MIN_MEM_MB = String(needMb);
  let lock;
  try {
    lock = await acquireHeavyLock({
      memoryMb: jobMemoryMb("files", { files: 1 }),
      // a stress session waits for memory as an integration run does (warns on Windows)
      gate: memoryGate("suite"),
      what: `a stress run of ${opts.files.length > 0 ? `${files} file${files === 1 ? "" : "s"}` : "the suite"}`,
      maxWait: maxWaitS(process.env, 0),
      units: true,
      key: `stress ${opts.runs} ${opts.files.join(" ")}`.trimEnd(),
      // --estimate is given outright (the cap refuses it without --long); else worked out
      ...(opts.hold.estimateMin
        ? { estimateMs: opts.hold.estimateMin * 60_000 }
        : { typicalMs: stressEstimateMs(opts, (k) => lastDuration(k)) }),
      ...(opts.hold.longReason ? { longReason: opts.hold.longReason } : {}),
      ...(opts.hold.neededBy ? { neededBy: opts.hold.neededBy } : {}),
    });
  } catch (e) {
    console.error(`stress: ${e.message}`);
    process.exit(e.code === "GAVE_UP" ? GAVE_UP : 2);
  }
  const mem = memoryVerdict(memoryNow().available, needMb);
  if (!mem.ok) {
    console.error(`stress: ${mem.message}`);
    process.exit(2);
  }

  // A crash or a plain exit still ends the run's group; the threads end with the process.
  process.on("exit", () => {
    if (child?.pid && child.exitCode === null && child.signalCode === null)
      killGroup(child.pid, "SIGKILL");
  });
  process.on("uncaughtException", (e) => {
    console.error(`stress: ${e?.stack ?? e}`);
    process.exit(1);
  });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, async () => {
      if (stopping) return;
      stopping = true;
      console.error(`stress: ${sig}, stopping the run and the busy loops`);
      await stopRun("SIGTERM");
      await stopLoad();
      report("stopped");
      process.exit(128 + osConstants.signals[sig]);
    });
  }

  baseThreads = threadCount();
  report("before");
  const startLoad = () => {
    for (let i = 0; i < opts.load; i++) {
      const w = new Worker("for (;;) {}", { eval: true });
      workers.add(w);
      w.on("exit", () => workers.delete(w));
    }
  };
  startLoad();
  report("started");
  const gpu = opts.gpuDelay > 0 ? `, GPU process ${opts.gpuDelay} s late` : "";
  console.log(`stress: ${opts.load} busy loop(s), ${opts.runs} run(s)${gpu}, ${mem.message}`);

  let passed = 0;
  let done = 0;
  let refused = false;
  for (let i = 1; i <= opts.runs && !stopping; i++) {
    if (i > 1) {
      const m = memoryVerdict(memoryNow().available, needMb);
      if (!m.ok) {
        console.error(`stress: stopped before run ${i}: ${m.message}`);
        refused = true;
        break;
      }
    }
    const t0 = Date.now();
    child = spawnGuarded(lock, process.execPath, [command, ...opts.files], {
      stdio: "inherit",
      env: runEnv(process.env, opts),
      // its own process group, so a stop reaches the wrapper and kwin. vitest and Electron run
      // in the wrapper's own detached group: the wrapper ends it on SIGTERM, and killGroup
      // finds it through the wrapper's state file for a SIGKILL.
      detached: !isWindows,
    }).child;
    const result = await new Promise((resolve) => {
      child.on("error", (e) => resolve({ code: null, sig: null, error: e }));
      child.on("exit", (c, s) => resolve({ code: c, sig: s }));
    });
    if (stopping) break;
    // anything the run left behind goes with it (a wrapper that exited normally has already
    // ended its test group and removed its state file; one that was killed has not)
    if (child.pid && groupAlive(child.pid)) await stopRun("SIGTERM");
    if (child.pid && !isWindows) {
      try {
        killRecorded(process.env.XDG_RUNTIME_DIR, child.pid);
      } catch {
        // a recorded process went away between the check and the kill
      }
      // the run's group is gone: the holder forgets it, so a reuse of its number is never hit
      if (!groupAlive(child.pid)) await lock.unguard(child.pid);
    }
    child = null;
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const ok = result.code === 0;
    done++;
    if (ok) passed++;
    const how = result.error
      ? `could not start: ${result.error.message}`
      : result.sig
        ? `signal ${result.sig}`
        : `exit ${result.code}`;
    console.log(`stress: run ${i}/${opts.runs}: ${ok ? "pass" : "fail"} (${how}, ${secs} s)`);
    // only a run that held the lock itself is a real one (tests run fakes under a held lock)
    if (ok && lock.mode === "flock") recordDuration(runKey(opts.files), Date.now() - t0);
    // a unit boundary: nothing of this session runs now (#176)
    if (i < opts.runs && !stopping) {
      const d = lock.decide({ progress: `run ${i}/${opts.runs} done` });
      if (d.action === "stop") {
        console.error(`stress: ${d.message}`);
        refused = true;
        break;
      }
      if (d.action === "giveWay") {
        // the busy loops would load the machine under the other job: they stop meanwhile
        await stopLoad();
        await lock.giveWay(d.to, (line) => console.error(`stress: ${line}`));
        if (stopping) break;
        startLoad();
      }
    }
  }
  if (stopping) await new Promise(() => {}); // the signal handler finishes and exits
  await stopLoad();
  report("stopped");
  console.log(`stress: ${passed}/${opts.runs} runs passed`);
  process.exit(finalCode({ runs: opts.runs, done, passed, refused }));
}
