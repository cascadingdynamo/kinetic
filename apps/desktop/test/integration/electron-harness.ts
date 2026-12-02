/** Builds the desktop bundles plus the test driver, launches Electron and sends it commands. */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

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

export async function startDriver(
  o: { script?: string; env?: Record<string, string>; args?: string[] } = {},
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
  const child: ChildProcess = spawn(
    electron,
    [...(o.args ?? []), join(desktopDir, "dist", o.script ?? "test-driver.cjs")],
    { stdio: ["ignore", "pipe", "pipe", "ipc"], env },
  );
  let err = "";
  child.stderr?.on("data", (d: Buffer) => {
    err += d.toString();
  });
  child.stdout?.on("data", () => {});
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 1;
  let started = false;
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`driver did not start:\n${err}`));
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
          child.kill("SIGKILL");
          reject(new Error(`driver did not start: ${m.startError}\n${err}`));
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
      const e = new Error(`electron exited (${code}):\n${err}${displayHint(err, env)}`);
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
      await driver.call({ cmd: "quit" }).catch(() => {});
      const t = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(t);
      dropDiag();
    },
  };
  return driver;
}
