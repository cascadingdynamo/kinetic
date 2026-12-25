import { app } from "electron";
import type { GpuExit } from "./gpu-exit.js";

/** On Windows the crash handler also holds the profile open. Only its pipe names its pid. */
export function appPids(): number[] {
  const pids = app.getAppMetrics().map((m) => m.pid);
  const handler = /crashpad_(\d+)_/.exec(process.env.CHROME_CRASHPAD_PIPE_NAME ?? "");
  if (handler) pids.push(Number(handler[1]));
  return pids;
}

/** Both drivers load their first window before saying ready. Only that window counts here. */
export function reportDriverStart(send: (message: unknown) => void): void {
  send({ startStage: "driver main loaded", pids: [process.pid] });
  const report = (startStage: string) => send({ startStage, pids: appPids() });
  app.once("ready", () => report("Electron ready"));
  app.once("browser-window-created", (_event, window) => {
    report("window created");
    window.webContents.once("did-finish-load", () => report("page loaded"));
  });
}

let ownKill = false;

/** The GPU process's pid. A test asks for it to end the process: the next kill is then the test's
    own, unless it is to count as one `from` outside. */
export function gpuPid(from?: "outside"): number | null {
  ownKill = from !== "outside";
  return app.getAppMetrics().find((m) => m.type === "GPU")?.pid ?? null;
}

/** Tells the harness at once of each end of the GPU process the test didn't cause (gpu-exit.ts). */
export function tellGpuExits(send: (message: { gpuExit: GpuExit }) => void): void {
  let resizedAt: number | undefined;
  const resized = () => {
    resizedAt = Date.now();
  };
  app.on("browser-window-created", (_event, window) => {
    if (!window.webContents.isOffscreen()) return;
    window.on("resize", resized);
    window.on("enter-full-screen", resized);
  });
  app.on("child-process-gone", (_event, { type, reason, exitCode }) => {
    if (type !== "GPU") return;
    const own = ownKill && reason === "killed";
    ownKill = false;
    if (own) return;
    const now = new Date();
    const resizedMsAgo = resizedAt === undefined ? null : now.getTime() - resizedAt;
    send({ gpuExit: { at: now.toISOString(), reason, exitCode, resizedMsAgo } });
  });
}

/**
 * Ends the app at once when its test run is gone (killed, crashed or timed out): nobody would end
 * it any more. The harness never closes the connection itself. The hard way, as its own `kill()`:
 * a quit could wait for an answer.
 */
export function endWithTestRun(): void {
  process.once("disconnect", () => process.kill(process.pid, "SIGKILL"));
}
