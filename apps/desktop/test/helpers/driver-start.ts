import { app } from "electron";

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

/**
 * Ends the app at once when its test run is gone (killed, crashed or timed out): nobody would end
 * it any more. The harness never closes the connection itself. The hard way, as its own `kill()`:
 * a quit could wait for an answer.
 */
export function endWithTestRun(): void {
  process.once("disconnect", () => process.kill(process.pid, "SIGKILL"));
}
