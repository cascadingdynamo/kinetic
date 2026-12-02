/**
 * "The sandbox is off": the main process adds SANDBOX_OFF_ARG to the UI window's arguments when it
 * started with --no-sandbox (see main/sandbox.ts), and the UI preload reads it. The AppImage's
 * AppRun passes --no-sandbox where the OS blocks the sandbox (Ubuntu 24.04's AppArmor); the status
 * bar then shows a warning badge that opens SANDBOX_GUIDE_URL. Shared by main and the preload.
 */
export const SANDBOX_OFF_ARG = "--kinetic-sandbox-off";

/** Where the sandbox badge leads: the packaging guide's Ubuntu-based section. */
export const SANDBOX_GUIDE_URL =
  "https://github.com/cascadingdynamo/kinetic/blob/main/docs/guide/packaging.md#ubuntu-based";

/** Whether the main process passed SANDBOX_OFF_ARG (read by the UI preload). */
export function sandboxOffFromArgv(argv: readonly string[]): boolean {
  return argv.includes(SANDBOX_OFF_ARG);
}
