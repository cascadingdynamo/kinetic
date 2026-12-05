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
 * The Linux app id of a packaged build: the Wayland app_id and the X11 WM_CLASS. KDE's Wayland
 * title bar finds a window's icon only through the .desktop file of that name, so the id is the
 * entry's file name: the packaged kinetic.desktop (which also says `StartupWMClass=kinetic`).
 */
export const WM_CLASS = "kinetic";

/**
 * The Linux app id of an unpackaged run (the dev launcher, `npm run desktop:dev`, the tests): the
 * dev launcher's own entry is kinetic-dev.desktop, so its window finds that entry and its icon.
 * A separate id also keeps a dev run from taking over an installed package's entry.
 */
export const DEV_WM_CLASS = "kinetic-dev";

/** The Linux app id for this run. */
export function linuxAppId(): string {
  return app.isPackaged ? WM_CLASS : DEV_WM_CLASS;
}

export function setAppIdentity(): void {
  app.setName(APP_NAME);
  app.setPath("userData", join(app.getPath("appData"), APP_NAME));
  if (process.platform === "win32") app.setAppUserModelId(APP_ID);
  // Electron takes the app id from the desktop name. Without this, `electron dist/main.cjs` (the
  // dev launch) would be "electron" (the generic Wayland icon); the packaged package.json's
  // desktopName already says kinetic.desktop.
  if (process.platform === "linux") app.setDesktopName(`${linuxAppId()}.desktop`);
}
