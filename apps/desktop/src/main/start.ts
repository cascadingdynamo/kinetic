/**
 * The one start-up path of every Electron entry (the CLI in index.ts, the window app, the
 * integration test drivers): app identity first, then diagnostics with crash capture. Must run
 * before the app is ready.
 */
import { mkdirSync } from "node:fs";
import { app } from "electron";
import { type Diagnostics, initDiagnostics, resolveAppVersion } from "../diagnostics/index.js";
import { setAppIdentity } from "./app-identity.js";
import { userDataFromEnv } from "./launch-args.js";

declare const __APP_VERSION__: string | undefined;

/** Throws, with a message for the user, when the profile folder can't be used. */
export function startApp(
  o: { appVersion?: string; userDataDir?: string; proc?: "cli" | "app" } = {},
): Diagnostics {
  setAppIdentity();
  // After the identity (which sets the default folder) and before anything reads the path.
  // KINETIC_USER_DATA moves the app and the CLI alike: both must read the same settings.
  const userDataDir = o.userDataDir ?? userDataFromEnv();
  if (userDataDir) {
    try {
      mkdirSync(userDataDir, { recursive: true });
      app.setPath("userData", userDataDir);
    } catch (e) {
      throw new Error(`KINETIC_USER_DATA can't be used: ${(e as Error).message}`);
    }
  }
  return initDiagnostics({
    proc: o.proc ?? "cli",
    appVersion:
      o.appVersion ?? (typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : resolveAppVersion()),
  });
}
