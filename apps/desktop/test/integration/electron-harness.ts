/** Builds the desktop bundles plus the test driver, launches Electron and sends it commands. */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain .mjs script
import * as distUse from "../../bin/dist-use.mjs";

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
  /** Kills Electron the hard way (no clean exit); the diagnostics folder is kept. */
  kill(): Promise<void>;
  /** Stops Electron and deletes `diagDir` (unless KEEP_TEST_DIAGNOSTICS is set). */
  quit(): Promise<void>;
}

let built = false;
export function buildOnce(): void {
  if (built || process.env.KINETIC_TEST_BUILT) return;
  const drivers = ["test/integration/driver.ts", "test/integration/app-driver.ts"];
  execFileSync(process.execPath, ["build.mjs", ...drivers.flatMap((d) => ["--driver", d])], {
    cwd: desktopDir,
    stdio: "inherit",
  });
  built = true;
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

/** How long an app's other processes may outlive its browser process after a quit. */
export const PROCESSES_GONE_MS = 10_000;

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
    if (Date.now() > deadline) {
      throw new Error(`processes ${left.join(", ")} still ran ${boundMs}ms after the app quit`);
    }
    await new Promise((r) => setTimeout(r, 25)); // wait-loop
  }
}

export async function startDriver(
  o: {
    script?: string;
    env?: Record<string, string>;
    args?: string[];
    /** Test of the harness only: hold the GPU process at its start this long (see gpuHoldMs). */
    gpuHoldMs?: number;
  } = {},
): Promise<Driver> {
  buildOnce();
  const electron = createRequire(import.meta.url)("electron") as unknown as string;
  // A test may pass its own diagnostics folder (to keep it across launches); then it also owns it.
  const given = o.env?.KINETIC_DIAGNOSTICS_DIR;
  const diagDir = given ?? mkdtempSync(join(tmpdir(), "kinetic-diag-"));
  const env = { ...process.env, ...o.env, KINETIC_DIAGNOSTICS_DIR: diagDir };
  // A diagnostics folder the driver made goes once Electron has exited, however it ended.
  const dropDiag = () => {
    if (!given && !process.env.KEEP_TEST_DIAGNOSTICS)
      rmSync(diagDir, { recursive: true, force: true });
  };
  const hold = gpuHoldMs(process.env, o.gpuHoldMs);
  const child: ChildProcess = spawn(
    electron,
    [
      ...(hold > 0 ? ["--gpu-startup-dialog"] : []),
      ...(o.args ?? []),
      join(desktopDir, "dist", o.script ?? "test-driver.cjs"),
    ],
    { stdio: ["ignore", "pipe", "pipe", "ipc"], env },
  );
  if (hold > 0) {
    const stop = holdGpu({
      holdMs: hold,
      release: () => releaseGpu(child.pid ?? -1),
      log: (line) => process.stderr.write(`${line}\n`),
    });
    child.once("exit", stop);
  }
  let err = "";
  child.stderr?.on("data", (d: Buffer) => {
    err += d.toString();
  });
  child.stdout?.on("data", () => {});
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 1;
  let started = false;
  await new Promise<void>((resolve, reject) => {
    // A launch that fails is ended, and rejects only once Electron has exited and its diagnostics
    // folder is gone: rejected at once, the test file could end (and its worker with it) before
    // the exit, leaving the folder behind.
    let failed: string | undefined;
    const t = setTimeout(() => {
      failed = `driver did not start:\n${err}`;
      child.kill("SIGKILL");
    }, 30000);
    child.on(
      "message",
      (m: {
        ready?: boolean;
        startError?: string;
        id?: number;
        result?: unknown;
        error?: unknown;
      }) => {
        if (m.startError !== undefined && !started) {
          clearTimeout(t);
          failed = `driver did not start: ${m.startError}\n${err}`;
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
    child.on("exit", (code) => {
      clearTimeout(t);
      if (!started) dropDiag();
      // the dist note at exit: a rebuild mid-launch is the likeliest cause of either failure
      const e =
        failed !== undefined
          ? new Error(`${failed}${distChangedNote(desktopDir)}`)
          : new Error(
              `electron exited (${code}):\n${err}${displayHint(err, env)}${distChangedNote(desktopDir)}`,
            );
      reject(e);
      for (const w of waiting.values()) w.reject(e);
      waiting.clear();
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
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise((r) => child.once("exit", r));
      child.kill(sig);
      const t = setTimeout(() => child.kill("SIGKILL"), 8000);
      await exited;
      clearTimeout(t);
      dropDiag();
    },
    async kill() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise((r) => child.once("exit", r));
      child.kill("SIGKILL");
      await exited;
      dropDiag();
    },
    async quit() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise((r) => child.once("exit", r));
      const r = await driver.call<{ pids?: number[] }>({ cmd: "quit" }).catch(() => ({}));
      const t = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(t);
      // The app's other processes end a little after the browser process; until they have, on
      // Windows, its files can't be removed (EPERM).
      await processesGone((r as { pids?: number[] }).pids ?? [], PROCESSES_GONE_MS);
      dropDiag();
    },
  };
  return driver;
}
