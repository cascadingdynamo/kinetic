/**
 * The one start-up path of every Electron entry (the CLI in index.ts, the integration test driver):
 * app identity first, then diagnostics with crash capture. Must run before the app is ready.
 */
import { type Diagnostics, initDiagnostics, resolveAppVersion } from "../diagnostics/index.js";
import { setAppIdentity } from "./app-identity.js";

declare const __APP_VERSION__: string | undefined;

export function startApp(o: { appVersion?: string } = {}): Diagnostics {
  setAppIdentity();
  return initDiagnostics({
    proc: "cli",
    appVersion:
      o.appVersion ?? (typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : resolveAppVersion()),
  });
}
