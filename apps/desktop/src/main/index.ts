/**
 * Electron main entry (bundled to dist/main.cjs). With no arguments, or a project folder, it
 * starts the window app (window-app.ts). With a command (`kinetic <command>` or
 * `npm run cli -- <command>`, see cli.ts) it runs that command and exits, showing no window.
 * Importing render-host registers the privileged schemes, which must happen before the app is
 * ready; startApp() sets the app identity and starts diagnostics, also before ready.
 */
import { app } from "electron";
import { runCli } from "./cli.js";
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
  // the same profile as the window app's: `settings` writes the files the app reads
  const userDataDir = process.env.KINETIC_USER_DATA;
  const diagnostics = startApp(userDataDir ? { userDataDir } : {});
  // The render host's hidden window closing must not quit the app mid-command.
  app.on("window-all-closed", () => {});
  app.whenReady().then(async () => {
    const code = await runCli(args, diagnostics);
    await diagnostics.flush();
    app.exit(code);
  });
}
