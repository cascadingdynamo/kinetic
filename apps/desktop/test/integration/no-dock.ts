/**
 * Keeps a test app out of sight on a developer's Mac: no Dock icon, never in front, and a window a
 * test shows can't be seen or clicked. The drivers import it first, so it runs before the app is
 * ready. GitHub's runner is left as it is: its tests use real windows with the focus.
 */
import { app, BrowserWindow } from "electron";
import { realExtraWindows } from "./extra-windows.js";

if (process.platform === "darwin" && !realExtraWindows()) {
  app.setActivationPolicy("accessory");
  // an off-screen window is still a real, empty one once it is shown
  app.on("browser-window-created", (_e, win) => {
    win.setOpacity(0);
    win.setIgnoreMouseEvents(true);
  });
  // show() would also bring the app to the front
  BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
}
