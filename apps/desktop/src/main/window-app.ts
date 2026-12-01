/**
 * The window app: what `kinetic` with no arguments (or a project folder) starts. One instance
 * only: a second launch hands its folder to the first and exits. Closing the window quits.
 */
import { app, type BrowserWindow } from "electron";
import { parseLaunch } from "./launch-args.js";
import { startApp } from "./start.js";
import { createUiWindow } from "./ui-window.js";

export interface WindowAppOptions {
  /** Project folder from the command line. */
  folder?: string;
  /** Replaces the user-data folder (tests). */
  userDataDir?: string;
  offscreen?: boolean;
  size?: { width: number; height: number };
  /** Called with the folder of a later launch (the first instance keeps running). */
  onFolder?: (folder: string) => void;
}

export interface WindowApp {
  window: BrowserWindow;
  quit(): Promise<void>;
}

let currentWindow: BrowserWindow | undefined;

export async function startWindowApp(o: WindowAppOptions = {}): Promise<WindowApp> {
  const diagnostics = startApp({ ...(o.userDataDir ? { userDataDir: o.userDataDir } : {}) });
  if (!app.requestSingleInstanceLock()) {
    // Another instance owns the window; it gets our folder through its second-instance event.
    await diagnostics.flush();
    app.exit(0);
    return await new Promise<never>(() => {});
  }
  app.on("second-instance", (_e, argv, workingDirectory) => {
    const launch = parseLaunch(argv.slice(process.defaultApp ? 2 : 1), workingDirectory);
    if (launch.mode === "window" && launch.folder) o.onFolder?.(launch.folder);
    const win = currentWindow;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  await app.whenReady();
  const window = createUiWindow({
    ...(o.offscreen ? { offscreen: true } : {}),
    ...(o.size ? { size: o.size } : {}),
    diagnostics,
  });
  currentWindow = window;
  if (o.folder) o.onFolder?.(o.folder);
  app.on("window-all-closed", () => app.quit());
  await new Promise<void>((resolve) => {
    window.webContents.once("did-finish-load", () => resolve());
    window.webContents.once("did-fail-load", () => resolve());
  });
  return {
    window,
    async quit() {
      await diagnostics.flush();
      app.exit(0);
    },
  };
}
