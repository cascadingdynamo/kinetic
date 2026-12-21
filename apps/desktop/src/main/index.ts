/**
 * Electron main entry (bundled to dist/main.cjs). With no arguments, or a project folder, it
 * starts the window app (window-app.ts). With a command (`kinetic <command>` or
 * `npm run cli -- <command>`, see cli.ts) it runs that command and exits, showing no window.
 * Importing render-host registers the privileged schemes, which must happen before the app is
 * ready; startApp() sets the app identity and starts diagnostics, also before ready.
 */
import "./this-launch.js"; // before anything else: see there
import { app, dialog } from "electron";
import { en } from "../shared/strings/index.js";
import { runCli, usageFailure } from "./cli.js";
import { endCommand } from "./end-command.js";
import { hintGoneScreen } from "./gone-screen.js";
import { testHooksEnabled } from "./launch-args.js";
import "./render-host.js";
import { startApp } from "./start.js";
import { args, launch } from "./this-launch.js";
import { startWindowApp } from "./window-app.js";

if (launch.mode === "window") {
  startWindowApp({
    ...(launch.folder ? { folder: launch.folder } : {}),
    testHooks: testHooksEnabled(process.env, app.isPackaged),
  }).catch((e: unknown) => {
    const why = e instanceof Error ? e.message : String(e);
    process.stderr.write(`kinetic: could not start: ${why}\n`);
    // a packaged app has no terminal: no window opened, so a native box says it (on Linux before
    // the app is ready, Electron prints it to stderr instead)
    try {
      dialog.showErrorBox(en["app.startFailed"].text, why);
    } catch {
      // stderr has it
    }
    app.exit(1);
  });
} else {
  // here, not in the command: without a screen Electron ends before it is ready
  hintGoneScreen(args);
  let diagnostics: ReturnType<typeof startApp> | undefined;
  try {
    diagnostics = startApp();
  } catch (e) {
    // nothing handles a throw this early: Electron would show a box and never exit
    void usageFailure(args, (e as Error).message).then(endCommand);
  }
  if (diagnostics) runCommand(diagnostics);
}

function runCommand(diagnostics: ReturnType<typeof startApp>): void {
  // The render host's hidden window closing must not quit the app mid-command.
  app.on("window-all-closed", () => {});
  app.whenReady().then(async () => {
    const code = await runCli(args, diagnostics);
    await diagnostics.flush();
    endCommand(code);
  });
}
