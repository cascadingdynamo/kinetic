/**
 * "The sandbox is off": main reads it once (main/sandbox.ts, `--no-sandbox`) into the machine
 * facts (`sandbox: "off"`, ADR 0012), which reach the page with the rest. The AppImage's AppRun
 * passes --no-sandbox where the OS blocks the sandbox (Ubuntu 24.04's AppArmor); the status bar
 * then shows a warning badge that opens SANDBOX_GUIDE_URL.
 */

/** Where the sandbox badge leads: the packaging guide's Ubuntu-based section. */
export const SANDBOX_GUIDE_URL =
  "https://github.com/cascadingdynamo/kinetic/blob/main/docs/guide/packaging.md#ubuntu-based";
