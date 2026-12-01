/**
 * Electron main entry (bundled to dist/main.cjs). Today it runs one CLI command and exits
 * (`kinetic <command>` or `npm run cli -- <command>`, see cli.ts); no window is shown. The desktop UI comes later.
 * Importing render-host registers its privileged scheme, which must happen before the app is ready.
 */
import { app } from "electron";
import { initDiagnostics, resolveAppVersion } from "../diagnostics/index.js";
import { setAppIdentity } from "./app-identity.js";
import { runCli } from "./cli.js";
import "./render-host.js";

declare const __APP_VERSION__: string | undefined;

// Launched as `electron main.cjs <args>` the script path comes first; a packaged app has none.
const args = process.argv.slice(process.defaultApp ? 2 : 1);

setAppIdentity();
const diagnostics = initDiagnostics({
  proc: "cli",
  appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : resolveAppVersion(),
});

// The render host's hidden window closing must not quit the app mid-command.
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const code = await runCli(args, diagnostics);
  await diagnostics.flush();
  app.exit(code);
});
