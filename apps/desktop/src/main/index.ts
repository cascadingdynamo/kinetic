/**
 * Electron main entry (bundled to dist/main.cjs). With no arguments, or a project folder, it
 * starts the window app (window-app.ts). With a command (`kinetic <command>` or
 * `npm run cli -- <command>`, see cli.ts) it runs that command and exits, showing no window.
 * Importing render-host registers the privileged schemes, which must happen before the app is
 * ready; startApp() sets the app identity and starts diagnostics, also before ready.
 */
import { writeSync } from "node:fs";
import { app } from "electron";
import { runCli, usageFailure } from "./cli.js";
import { goneScreen } from "./gone-screen.js";
import { parseLaunch, testHooksEnabled, userArgs } from "./launch-args.js";
import "./render-host.js";
import { startApp } from "./start.js";
import { startWindowApp } from "./window-app.js";

// Launched as `electron main.cjs <args>` the script path comes first; a packaged app has none.
const args = userArgs(process.argv.slice(process.defaultApp ? 2 : 1));
const launch = parseLaunch(args);

if (launch.mode === "window") {
  startWindowApp({
    ...(launch.folder ? { folder: launch.folder } : {}),
    testHooks: testHooksEnabled(process.env, app.isPackaged),
  }).catch((e: unknown) => {
    process.stderr.write(`kinetic: could not start: ${e instanceof Error ? e.message : e}\n`);
    app.exit(1);
  });
} else {
  // here, not in the command: without a screen Electron ends before it is ready
  const gone = args[0] === "mcp" && process.platform === "linux" && goneScreen(process.env);
  if (gone) writeSync(process.stderr.fd, `${gone}\n`);
  let diagnostics: ReturnType<typeof startApp> | undefined;
  try {
    diagnostics = startApp();
  } catch (e) {
    // nothing handles a throw this early: Electron would show a box and never exit
    void usageFailure(args, (e as Error).message).then((code) => app.exit(code));
  }
  if (diagnostics) runCommand(diagnostics);
}

function runCommand(diagnostics: ReturnType<typeof startApp>): void {
  // The render host's hidden window closing must not quit the app mid-command.
  app.on("window-all-closed", () => {});
  app.whenReady().then(async () => {
    const code = await runCli(args, diagnostics);
    await diagnostics.flush();
    app.exit(code);
  });
}
