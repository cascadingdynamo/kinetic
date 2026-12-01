/**
 * Electron main entry (bundled to dist/main.cjs). Today it runs one CLI command and exits
 * (`kinetic <command>` or `npm run cli -- <command>`, see cli.ts); no window is shown. The desktop
 * UI comes later. Importing render-host registers its privileged scheme, which must happen before
 * the app is ready; startApp() sets the app identity and starts diagnostics, also before ready.
 */
import { app } from "electron";
import { runCli } from "./cli.js";
import "./render-host.js";
import { startApp } from "./start.js";

// Launched as `electron main.cjs <args>` the script path comes first; a packaged app has none.
const args = process.argv.slice(process.defaultApp ? 2 : 1);

const diagnostics = startApp();

// The render host's hidden window closing must not quit the app mid-command.
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const code = await runCli(args, diagnostics);
  await diagnostics.flush();
  app.exit(code);
});
