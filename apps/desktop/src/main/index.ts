/**
 * Electron main entry (bundled to dist/main.cjs). Starts diagnostics; commands arrive with the CLI.
 * Importing render-host registers its privileged scheme, which must happen before the app is ready.
 */
import { app } from "electron";
import { initDiagnostics } from "../diagnostics/index.js";
import "./render-host.js";

declare const __APP_VERSION__: string | undefined;

const diagnostics = initDiagnostics({
  proc: "main",
  appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-dev",
});

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  process.stderr.write("video-app: no command given (the CLI is not available yet)\n");
  await diagnostics.flush();
  app.exit(2);
});
