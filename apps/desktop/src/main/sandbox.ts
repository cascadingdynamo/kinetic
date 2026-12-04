import { app } from "electron";

/**
 * Whether Chromium's sandbox is off (the app started with --no-sandbox). Read only by the machine
 * facts (main/machine-facts.ts), the one source for the smoke line and the status bar's badge.
 */
export function sandboxDisabled(): boolean {
  return app.commandLine.hasSwitch("no-sandbox");
}
