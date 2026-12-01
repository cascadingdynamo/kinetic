/**
 * The app's identity: its name and its user-data folder. Every Electron entry calls
 * `setAppIdentity()` before the app is ready and before diagnostics start, so logs and crash
 * reports land in the Kinetic folder (Linux `~/.config/Kinetic`), not Electron's default one.
 */
import { join } from "node:path";
import { app } from "electron";

export const APP_NAME = "Kinetic";

export function setAppIdentity(): void {
  app.setName(APP_NAME);
  app.setPath("userData", join(app.getPath("appData"), APP_NAME));
}
