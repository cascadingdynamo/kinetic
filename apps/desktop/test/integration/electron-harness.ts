/** Builds the desktop bundles plus the test driver, launches Electron and sends it commands. */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain .mjs script
import * as distUse from "../../bin/dist-use.mjs";
import { type GpuExit, noteGpuExit } from "../helpers/gpu-exit.js";
import {
  DRIVER_START_MS,
  outlivedIsFailure,
  PROCESSES_GONE_MS,
  quitHangGuardFor,
  SECOND_LAUNCH_MS,
} from "../helpers/hang-guards.js";
import { assertTestDisplay } from "./display-guard.js";
import { ownDisplay } from "./own-display.js";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** Says so when apps/desktop/dist changed since the run's build (bin/dist-use.mjs); else "". */
const { distChangedNote } = distUse as { distChangedNote: (desktopDir: string) => string };

export interface Driver {
  diagDir: string;
  /** stderr of the Electron process so far (for debugging failures). */
  stderr(): string;
  call<T = Record<string, unknown>>(cmd: Record<string, unknown>): Promise<T>;
  /** Sends a signal to Electron and waits for it to exit. */
  signal(sig: NodeJS.Signals): Promise<void>;
  /** Closes the window as the OS's close button does and waits for the app to quit by itself
      (the user's own quit: `window-all-closed`, then the before-quit hold). */
  closeToQuit(): Promise<void>;
  /** Runs `start` (an act in the page that should end the app, such as a question's Quit
      button) and waits for the app to exit by itself; the hang guard kills one that doesn't. */
  endsBy(start: () => Promise<unknown>): Promise<void>;
  /** Kills Electron the hard way (no clean exit); the diagnostics folder is kept. */
  kill(): Promise<void>;
  /** Stops Electron and deletes `diagDir` (unless KEEP_TEST_DIAGNOSTICS is set). Resolves with
      how often the window was hidden (an app driver that counts it). "cleanup", for an app no
      test looks at any more: the same quit, but it doesn't wait for a snapshot under way (about
      14 s on the slow disk). Anything read after the quit needs the plain one. */
  quit(how?: "cleanup"): Promise<QuitAnswer>;
}

/** What an app's quit answered: how often the window was hidden by then. */
export interface QuitAnswer {
  windowHides: number | undefined;
}

let built = false;
export function buildOnce(): void {
  if (built || process.env.KINETIC_TEST_BUILT) return;
  const drivers = ["driver", "app-driver", "mcp-driver"].map((d) => `test/integration/${d}.ts`);
  execFileSync(process.execPath, ["build.mjs", ...drivers.flatMap((d) => ["--driver", d])], {
    cwd: desktopDir,
    stdio: "inherit",
  });
  built = true;
}

/**
 * `base` with `over` in place of its own values (`undefined` removes one). On Windows a name counts
 * whatever its case: vitest gives its workers an upper-case copy of every variable, and Node would
 * pass only that copy on, not the test's value under the name's own spelling.
 */
export function envWith(
  base: Readonly<Record<string, string | undefined>>,
  over: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const key = (name: string) => (platform === "win32" ? name.toUpperCase() : name);
  const replaced = new Set(Object.keys(over).map(key));
  const kept = Object.entries(base).filter(([name]) => !replaced.has(key(name)));
  return Object.fromEntries(
    [...kept, ...Object.entries(over)].filter((e): e is [string, string] => e[1] !== undefined),
  );
}

/** One run of the CLI (`electron dist/main.cjs <command> ...`, as the `kinetic` command runs it). */
export interface CliRun {
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

/**
 * Runs the real CLI in `cwd` with extra environment variables (`undefined` removes one); resolves
 * when it exits, with its output. Without a KINETIC_USER_DATA of the test's own it gets an empty
 * profile: never this computer's, whose Agents settings decide what `apply` may do. No
 * `--mute-audio` as the window apps get: to the CLI it is an unknown option, and it plays nothing.
 */
export function runCli(
  args: string[],
  o: { cwd: string; env?: Record<string, string | undefined>; entry?: string },
): Promise<CliRun> {
  buildOnce();
  const electron = createRequire(import.meta.url)("electron") as unknown as string;
  const profile = mkdtempSync(join(tmpdir(), "kinetic-cli-profile-"));
  const started = Date.now();
  const child = spawn(electron, [o.entry ?? join(desktopDir, "dist", "main.cjs"), ...args], {
    cwd: o.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    env: envWith(process.env, { KINETIC_USER_DATA: profile, ...o.env }),
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (d: Buffer) => {
    stdout += d.toString();
  });
  child.stderr?.on("data", (d: Buffer) => {
    stderr += d.toString();
  });
  return new Promise((resolve) => {
    child.on("close", (code) => {
      const ms = Date.now() - started;
      removeTestDir(profile);
      resolve({ code, stdout, stderr, ms });
    });
  });
}

/**
 * When Electron's stderr says it could not reach a display, the display variables it was given,
 * so a recurrence of the Xvfb reset race is read in one step; otherwise "".
 */
export function displayHint(stderr: string, env: Record<string, string | undefined>): string {
  if (!/Missing X server|platform failed to initialize/.test(stderr)) return "";
  const v = (k: string) => `${k}=${env[k] || "(unset)"}`;
  return `\n(no display: ${v("DISPLAY")} ${v("WAYLAND_DISPLAY")}; see docs/guide/rendering.md, Tests)`;
}

/**
 * How long to hold Chromium's GPU process at its start: the stress mode's --gpu-delay (the
 * KINETIC_TEST_GPU_DELAY_S variable, in seconds), else `holdMs`. Until the GPU process runs, the
 * page draws no frame, as on a CI runner whose cold disk keeps the GPU process waiting (issue
 * #77). Linux only; 0 elsewhere.
 */
export function gpuHoldMs(env: Record<string, string | undefined>, holdMs = 0): number {
  if (process.platform !== "linux") return 0;
  const s = env.KINETIC_TEST_GPU_DELAY_S;
  if (s === undefined || s === "") return holdMs;
  if (!/^\d+(\.\d+)?$/.test(s))
    throw new Error(`KINETIC_TEST_GPU_DELAY_S must be seconds, got ${s}`);
  return Math.max(holdMs, Number(s) * 1000);
}

/**
 * Lets the GPU processes under the Electron browser process `pid` go on: `--gpu-startup-dialog`
 * stops one at its start until it gets SIGUSR1. Chromium starts it through a helper process, so
 * it is found by ancestry, not as a direct child. Returns how many it let go.
 */
export function releaseGpu(pid: number): number {
  const parent = new Map<number, number>();
  const gpu: number[] = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      // the parent pid is the field after the state, after the parenthesised name
      const stat = readFileSync(`/proc/${d}/stat`, "utf8");
      parent.set(Number(d), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
      if (readFileSync(`/proc/${d}/cmdline`, "utf8").includes("--type=gpu-process"))
        gpu.push(Number(d));
    } catch {
      // the process went away while we looked
    }
  }
  let n = 0;
  for (const g of gpu) {
    let p = parent.get(g);
    for (let depth = 0; p !== undefined && p > 1 && p !== pid && depth < 32; depth++)
      p = parent.get(p);
    if (p !== pid) continue;
    try {
      process.kill(g, "SIGUSR1");
      n++;
    } catch {
      // it went away
    }
  }
  return n;
}

/**
 * Holds the GPU processes for `holdMs`, then lets them go, and keeps letting go every `everyMs`
 * until stopped (when the app exits): one that starts after the first release (late on a loaded
 * machine, or Chromium's relaunch after a GPU crash, which `--gpu-startup-dialog` also stops)
 * would otherwise stay stopped, and its page would never draw. Says once if the first release
 * found nothing to let go. Returns the stop.
 */
export function holdGpu(o: {
  holdMs: number;
  release: () => number;
  log: (line: string) => void;
  everyMs?: number;
}): () => void {
  let again: ReturnType<typeof setInterval> | undefined;
  const gpu = {
    letGo: () => {
      if (o.release() === 0) o.log(`gpu hold: no GPU process to release after ${o.holdMs} ms`);
      again = setInterval(() => o.release(), o.everyMs ?? 250);
    },
  };
  // the hold: the GPU process waits, held, until this lets it go (work, not a sleep)
  const first = setTimeout(() => gpu.letGo(), o.holdMs);
  return () => {
    clearTimeout(first);
    clearInterval(again);
  };
}

export { PROCESSES_GONE_MS, SECOND_LAUNCH_MS };

/** Is process `pid` running? (EPERM: it runs, as another user's.) */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Resolves once none of `pids` runs; fails naming them after `boundMs`. On Windows a process's
 * files stay locked until it has ended, so a profile is removed only after this.
 */
export async function processesGone(pids: number[], boundMs: number): Promise<void> {
  const deadline = Date.now() + boundMs;
  for (;;) {
    const left = pids.filter((p) => p !== process.pid && running(p));
    if (left.length === 0) return;
    // timing-budget: a hang bound, named (processes still running after the quit)
    if (Date.now() > deadline) {
      throw new Error(`processes ${left.join(", ")} still ran ${boundMs}ms after the app quit`);
    }
    await new Promise((r) => setTimeout(r, 25)); // wait-loop
  }
}

/**
 * Removes a test folder (a profile, a diagnostics folder, a temp copy). Tried again for a while:
 * on Windows a file can stay held a moment after its process has ended (the scanner). Every
 * integration test removes its folders through this.
 */
export function removeTestDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
}

/** The steps of ending one app, for `tearDown`. */
export interface TeardownSteps {
  /** Ends the app (quit, kill, a signal) once its browser process has exited; may give the
      app's processes, as the app reported them at the end. */
  stop(): Promise<number[] | undefined>;
  /** The app's processes as last reported (at its start). */
  pids(): number[];
  /** Resolves once none of `pids` runs (`processesGone`). */
  gone(pids: number[]): Promise<void>;
  /** Removes one folder (`removeTestDir`). */
  remove(dir: string): void;
  /** The folders the harness made for this app, removed last. */
  dirs: string[];
}

/**
 * The one way the harness ends an app, however it ends (quit, kill, a signal, a launch that
 * failed or timed out): stop it, wait until every process of it has ended (on Windows they hold
 * files in the profile until then), then remove its folders. Every step runs even if one before
 * it failed; what failed comes back as notes, never thrown, so a cleanup can't take the place of
 * the error a test should see (`withNotes`).
 */
export async function tearDown(s: TeardownSteps): Promise<string[]> {
  const notes: string[] = [];
  const say = (e: unknown) => (e instanceof Error ? e.message : String(e));
  let pids = s.pids();
  try {
    const reported = await s.stop();
    if (reported) pids = [...new Set([...pids, ...reported])];
  } catch (e) {
    notes.push(`stopping the app: ${say(e)}`);
  }
  try {
    await s.gone(pids);
  } catch (e) {
    notes.push(say(e));
  }
  for (const dir of s.dirs) {
    try {
      s.remove(dir);
    } catch (e) {
      notes.push(`removing ${dir}: ${say(e)}`);
    }
  }
  return notes;
}

/** `e` with the cleanup's notes after its own message (its message stays first). */
export function withNotes(e: Error, notes: readonly string[]): Error {
  if (notes.length > 0) e.message += `\n(cleanup afterwards: ${notes.join("; ")})`;
  return e;
}

/**
 * A second launch of the real app (`main.cjs <folder>`) on profile `userDataDir`, as a user's
 * double-click while the first instance runs: it hands its folder over and exits. Run like every
 * harness app (#154's display guard, a diagnostics folder of its own, killed after
 * `SECOND_LAUNCH_MS`, ended through `tearDown`, so its processes and folder go however it ends).
 * Resolves with its exit code.
 */
export async function launchSecond(o: {
  userDataDir: string;
  folder: string;
}): Promise<number | null> {
  assertTestDisplay();
  buildOnce();
  const electron = createRequire(import.meta.url)("electron") as unknown as string;
  const diagDir = mkdtempSync(join(tmpdir(), "kinetic-diag-"));
  // the switch last: the app takes its folder from the first place
  const child = spawn(electron, [join(desktopDir, "dist", "main.cjs"), o.folder, "--mute-audio"], {
    stdio: "ignore",
    env: {
      ...process.env,
      // the first instance's display (own-display.ts)
      ...(await ownDisplay()),
      KINETIC_USER_DATA: o.userDataDir,
      KINETIC_DIAGNOSTICS_DIR: diagDir,
    },
  });
  let code: number | null = null;
  const notes = await tearDown({
    stop: async () => {
      // timing-budget: a hang bound, named (a second launch that never exits)
      const t = setTimeout(() => child.kill("SIGKILL"), SECOND_LAUNCH_MS);
      try {
        code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
      } finally {
        clearTimeout(t);
      }
      return undefined;
    },
    pids: () => (child.pid !== undefined ? [child.pid] : []),
    gone: (pids) => processesGone(pids, PROCESSES_GONE_MS),
    remove: removeTestDir,
    dirs: process.env.KEEP_TEST_DIAGNOSTICS ? [] : [diagDir],
  });
  if (notes.length > 0) throw new Error(`ending the second launch: ${notes.join("; ")}`);
  return code;
}

export async function startDriver(
  o: {
    script?: string;
    env?: Record<string, string>;
    args?: string[];
    /** Test of the harness only: hold the GPU process at its start this long (see gpuHoldMs). */
    gpuHoldMs?: number;
    /** Folders that go with this app (its profile), removed once all its processes have ended. */
    ownedDirs?: string[];
  } = {},
): Promise<Driver> {
  const owned = [...(o.ownedDirs ?? [])];
  const temporary = (prefix: string, keep = false) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    if (!keep) owned.push(dir);
    return dir;
  };
  let knownPids: number[] = [];
  let torn: Promise<string[]> | undefined;
  /** End once, even when a test and a failed launch both ask for cleanup. */
  const end = (stop: TeardownSteps["stop"]) => {
    torn ??= tearDown({
      stop,
      pids: () => knownPids,
      gone: (pids) => processesGone(pids, PROCESSES_GONE_MS),
      remove: removeTestDir,
      dirs: owned,
    });
    return torn;
  };
  // The child never started or has already exited. Finish cleanup before the test can end.
  const failedLaunch = async (error: unknown) => {
    const notes = await end(async () => undefined);
    return withNotes(error instanceof Error ? error : new Error(String(error)), notes);
  };
  let child: ChildProcess;
  let env: Record<string, string>;
  let hold: number;
  let began: number;
  let diagDir: string;
  try {
    assertTestDisplay();
    buildOnce();
    const electron = createRequire(import.meta.url)("electron") as unknown as string;
    hold = gpuHoldMs(process.env, o.gpuHoldMs);
    const display = await ownDisplay();
    diagDir =
      o.env?.KINETIC_DIAGNOSTICS_DIR ||
      temporary("kinetic-diag-", !!process.env.KEEP_TEST_DIAGNOSTICS);
    env = envWith(process.env, {
      ...display,
      ...o.env,
      KINETIC_USER_DATA: o.env?.KINETIC_USER_DATA || temporary("kinetic-driver-profile-"),
      KINETIC_DIAGNOSTICS_DIR: diagDir,
    });
    began = performance.now();
    child = spawn(
      electron,
      [
        // the script first, as in every dev run: the app takes it from there (Copy AI App Setup)
        join(desktopDir, "dist", o.script ?? "test-driver.cjs"),
        "--mute-audio", // no test makes a sound
        // Chromium ends an app at the third exit, and some here are Electron's fault (gpu-exit.ts)
        ...(process.platform === "linux" ? ["--disable-gpu-process-crash-limit"] : []),
        ...(hold > 0 ? ["--gpu-startup-dialog"] : []),
        ...(o.args ?? []),
      ],
      { stdio: ["ignore", "pipe", "pipe", "ipc"], env },
    );
  } catch (error) {
    throw await failedLaunch(error);
  }
  let err = "";
  child.stderr?.on("data", (d: Buffer) => {
    err += d.toString();
  });
  child.stdout?.on("data", () => {});
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 1;
  let started = false;
  const exited = new Promise<void>((r) => child.once("exit", () => r()));
  const ended = () => child.exitCode !== null || child.signalCode !== null;
  /** Kills the browser process (unless it has exited) and waits for its exit. */
  const killNow = async () => {
    if (!ended()) child.kill("SIGKILL");
    await exited;
  };
  /** Ends the app; for a test's own quit or kill, a cleanup that failed fails it. */
  const endOrThrow = async (stop: () => Promise<number[] | undefined>) => {
    const notes = await end(stop);
    if (notes.length > 0) throw new Error(`ending the app: ${notes.join("; ")}`);
  };
  /** Starts the app's own quit (`start`) and waits for its exit: a quit ends the session first,
      its bounded steps included (`quitHangGuardFor`: the ending under the test driver, longer
      on a slow disk and on Windows, then the exit; below the runner's timeouts, a unit test
      checks). A slow disk (#165) is waited out as the app itself waits it out. */
  const endBy = async (start: () => unknown) => {
    await endOrThrow(async () => {
      const t = setTimeout(() => child.kill("SIGKILL"), quitHangGuardFor(env));
      try {
        await start();
        await exited;
      } finally {
        clearTimeout(t);
      }
      return undefined;
    });
  };
  await new Promise<void>((resolve, reject) => {
    let failed: string | undefined;
    let last = "no spawn event";
    const observed = (stage: string) => {
      last = `${stage} at ${Math.round(performance.now() - began)} ms`;
    };
    const t = setTimeout(() => {
      failed = `driver did not start: no ready signal in ${DRIVER_START_MS} ms. Last observed ${last}.`;
      child.kill("SIGKILL");
    }, DRIVER_START_MS);
    // A failed spawn emits error without exit. A queued ready must lose to either failure.
    const fail = (error: Error) => {
      clearTimeout(t);
      failed = error.message;
      if (!started) void failedLaunch(error).then(reject);
    };
    child.once("error", fail);
    child.once("spawn", () => {
      child.off("error", fail);
      observed("Electron spawned");
      if (hold > 0) {
        const stop = holdGpu({
          holdMs: hold,
          release: () => releaseGpu(child.pid ?? -1),
          log: (line) => process.stderr.write(`${line}\n`),
        });
        child.once("exit", stop);
      }
    });
    child.on(
      "message",
      (m: {
        ready?: boolean;
        startStage?: string;
        startError?: string;
        pids?: number[];
        gpuExit?: GpuExit;
        id?: number;
        result?: unknown;
        error?: unknown;
      }) => {
        // every message from the driver carries the app's processes as they are then
        if (m.pids) knownPids = m.pids;
        if (m.gpuExit) noteGpuExit(m.gpuExit, env.KINETIC_TEST_FILE);
        if (failed !== undefined) return; // A ready message can race the kill.
        if (m.startStage) observed(m.startStage);
        if (m.startError !== undefined && !started) {
          clearTimeout(t);
          failed = `driver did not start: ${m.startError}`;
          child.kill("SIGKILL");
          return;
        }
        if (m.ready) {
          started = true;
          clearTimeout(t);
          resolve();
          return;
        }
        const w = m.id !== undefined ? waiting.get(m.id) : undefined;
        if (!w || m.id === undefined) return;
        waiting.delete(m.id);
        if (m.error) w.reject(new Error(`driver error: ${JSON.stringify(m.error)}`));
        else w.resolve(m.result);
      },
    );
    child.once("exit", (code) => {
      // the dist note at exit: a rebuild mid-launch is the likeliest cause of either failure
      const e =
        failed !== undefined
          ? new Error(`${failed}\n${err}${distChangedNote(desktopDir)}`)
          : new Error(
              `electron exited (${code}):\n${err}${displayHint(err, env)}${distChangedNote(desktopDir)}`,
            );
      for (const w of waiting.values()) w.reject(e);
      waiting.clear();
      fail(e);
    });
  });
  const driver: Driver = {
    diagDir,
    stderr: () => err,
    call<T>(cmd: Record<string, unknown>): Promise<T> {
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
        child.send({ ...cmd, id });
      });
    },
    async signal(sig) {
      await endBy(() => {
        if (!ended()) child.kill(sig);
      });
    },
    async closeToQuit() {
      await endBy(async () => {
        if (ended()) return;
        // The window goes a moment after close() (its answer may still say open), and the app
        // may exit before the answer arrives (a pending call is then rejected): both fine. A
        // close that stays held never exits, and the hang guard kills the app.
        await driver.call({ cmd: "closeWindow" }).catch((error: unknown) => {
          if (!ended()) throw error;
        });
      });
    },
    async endsBy(start) {
      await endBy(async () => {
        if (ended()) return;
        // the app may exit before the act's answer arrives (a pending call is then rejected)
        await start().catch((error: unknown) => {
          if (!ended()) throw error;
        });
      });
    },
    async kill() {
      await endOrThrow(async () => {
        await killNow();
        return undefined;
      });
    },
    async quit(how) {
      let written: boolean | undefined;
      let notes: string[] = [];
      let windowHides: number | undefined;
      await endOrThrow(async () => {
        if (ended()) return undefined;
        type Answer = {
          pids?: number[];
          written?: boolean;
          notes?: string[];
          windowHides?: number;
        };
        // the whole quit, its answer and the exit, under one hang guard
        const t = setTimeout(() => child.kill("SIGKILL"), quitHangGuardFor(env));
        let r: Answer;
        try {
          r = await driver.call<Answer>({ cmd: "quit", how }).catch(() => ({}) as Answer);
          written = r.written;
          windowHides = r.windowHides;
          notes = r.notes ?? [];
          await exited;
        } finally {
          clearTimeout(t);
        }
        // The app's other processes end a little after the browser process; until they have,
        // on Windows, its files can't be removed (EPERM): `tearDown` waits for them.
        return r.pids;
      });
      // the app's quit gave up on a write at its bound (the hidden wait, #182): a test reading
      // the files would race it (what the ending logged says which step and which write held it)
      if (written === false)
        throw new Error(
          `settings writes still running at quit: ${notes.join("; ") || "(no note)"}`,
        );
      // a write outlived the shown bound and landed in the hidden wait: on a normal disk that is
      // a bug to see; on a slow one (slow-disk mode, Windows CI) it is said, not failed
      const outlived = notes.filter((n) =>
        n.startsWith("Settings writes outlived the shown bound"),
      );
      if (outlived.length > 0) {
        if (outlivedIsFailure(env, process.platform))
          throw new Error(
            `a settings write outlived the shown bound at quit: ${outlived.join("; ")}`,
          );
        process.stderr.write(`quit: ${outlived.join("; ")}\n`);
      }
      return { windowHides };
    },
  };
  return driver;
}
