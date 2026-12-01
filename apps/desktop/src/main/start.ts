/**
 * The one start-up path of every Electron entry (the CLI in index.ts, the window app, the
 * integration test drivers): app identity first, then diagnostics with crash capture. Must run
 * before the app is ready.
 */
import { app } from "electron";
import { type Diagnostics, initDiagnostics, resolveAppVersion } from "../diagnostics/index.js";
import { setAppIdentity } from "./app-identity.js";

declare const __APP_VERSION__: string | undefined;

export function startApp(
  o: { appVersion?: string; userDataDir?: string; proc?: "cli" | "app" } = {},
): Diagnostics {
  setAppIdentity();
  // After the identity (which sets the default folder) and before anything reads the path.
  if (o.userDataDir) app.setPath("userData", o.userDataDir);
  return initDiagnostics({
    proc: o.proc ?? "cli",
    appVersion:
      o.appVersion ?? (typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : resolveAppVersion()),
  });
}
