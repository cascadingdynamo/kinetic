/**
 * The app's identity: its name, its user-data folder and the id taskbars know it by. Every
 * Electron entry calls `setAppIdentity()` before the app is ready and before diagnostics start, so
 * logs and crash reports land in the Kinetic folder (Linux `~/.config/Kinetic`), not Electron's
 * default one.
 */
import { join } from "node:path";
import { app } from "electron";

export const APP_NAME = "Kinetic";

/**
 * The Windows AppUserModelID. The NSIS installer gives its shortcuts this id (`appId` in
 * electron-builder.config.cjs, held equal by a unit test), so a pinned shortcut and the running
 * window share one taskbar button.
 */
export const APP_ID = "io.github.cascadingdynamo.kinetic";

/**
 * The Linux app id: the Wayland app_id and the X11 WM_CLASS. Every .desktop entry for Kinetic
 * (the packaged kinetic.desktop, the dev launcher's kinetic-dev.desktop) declares
 * `StartupWMClass=kinetic`, which is how the taskbar finds the entry and its icon.
 */
export const WM_CLASS = "kinetic";

export function setAppIdentity(): void {
  app.setName(APP_NAME);
  app.setPath("userData", join(app.getPath("appData"), APP_NAME));
  if (process.platform === "win32") app.setAppUserModelId(APP_ID);
  // Electron takes the app id from the desktop name. Without this, `electron dist/main.cjs` (the
  // dev launch) would be "electron" (the generic Wayland icon); the packaged package.json's
  // desktopName already says kinetic.desktop, and this keeps every launch mode the same.
  if (process.platform === "linux") app.setDesktopName(`${WM_CLASS}.desktop`);
}
