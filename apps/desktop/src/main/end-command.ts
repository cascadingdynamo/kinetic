import { app } from "electron";

/**
 * The one way a command without a window ends (a guard: end-command.test.ts). Electron's main loop
 * starts only after its `ready` event has returned. Until then `app.exit` is C's `exit()`, which
 * destroys what Chromium's threads still use to start the GPU and helper processes: on Windows
 * the command then sometimes crashes (#695, https://github.com/electron/electron/issues/55011).
 * A timer runs only in the main loop. Before `ready` (the profile folder can't be used) no such
 * process is starting yet, and waiting would start Electron on the default profile.
 */
export function endCommand(code: number): void {
  if (app.isReady()) setTimeout(() => app.exit(code), 0);
  else app.exit(code);
}
