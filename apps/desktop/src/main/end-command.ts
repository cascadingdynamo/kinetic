import { app } from "electron";

/**
 * The one way a command without a window ends (a guard: end-command.test.ts). Electron's main loop
 * starts only after its `ready` event has returned. Until then `app.exit` is C's `exit()`, which
 * destroys what Chromium's threads still use to start the GPU and helper processes: on Windows
 * the command then sometimes crashes (#695, https://github.com/electron/electron/issues/55011).
 * A timer set inside `ready` runs only in the main loop. Before `ready` (the profile folder can't
 * be used) the exit is at once, because waiting would start Electron on the default profile; that
 * rare exit can still crash.
 */
export function endCommand(code: number): void {
  if (app.isReady()) setTimeout(() => app.exit(code), 0);
  else app.exit(code);
}
