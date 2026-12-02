import { app } from "electron";

/**
 * Whether Chromium's sandbox is off (the app started with --no-sandbox). The one source for the
 * smoke line and the status bar's warning badge.
 */
export function sandboxDisabled(): boolean {
  return app.commandLine.hasSwitch("no-sandbox");
}
