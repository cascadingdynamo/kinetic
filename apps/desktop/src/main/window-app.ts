/**
 * The window app: what `kinetic` with no arguments (or a project folder) starts. One instance
 * only: a second launch hands its folder to the first and exits. Closing the window quits.
 */
import { app, type BrowserWindow, screen } from "electron";
import { registerBridgeHandlers } from "./ipc.js";
import { clampBounds, SettingsStore } from "./settings.js";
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
  const userDataDir = o.userDataDir ?? process.env.KINETIC_USER_DATA;
  const diagnostics = startApp({ ...(userDataDir ? { userDataDir } : {}) });
  if (!app.requestSingleInstanceLock({ folder: o.folder ?? null })) {
    // Another instance owns the window; it gets our folder through its second-instance event.
    await diagnostics.flush();
    app.exit(0);
    return await new Promise<never>(() => {});
  }
  // The folder travels as additionalData (resolved by the second launch), not re-parsed from
  // argv, which Electron may extend or reorder with Chromium switches.
  app.on("second-instance", (_e, _argv, _cwd, data) => {
    const folder = (data as { folder?: unknown } | null)?.folder;
    if (typeof folder === "string") o.onFolder?.(folder);
    const win = currentWindow;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  await app.whenReady();
  const { store: settings, notice } = await SettingsStore.load(app.getPath("userData"));
  if (notice) diagnostics.log("warn", notice);
  registerBridgeHandlers({ settings, settingsNotice: notice });
  const saved = settings.get().window;
  const hasSaved = saved.x !== undefined || saved.maximized;
  const bounds = hasSaved
    ? clampBounds(
        saved,
        screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea })),
        screen.getPrimaryDisplay().id,
      )
    : undefined;
  const window = createUiWindow({
    ...(o.offscreen ? { offscreen: true } : {}),
    ...(bounds ? { bounds } : o.size ? { size: o.size } : {}),
    zoom: settings.get().uiScale,
    diagnostics,
  });
  if (bounds?.maximized) window.maximize();
  const saveBounds = trackWindowState(window, settings, diagnostics);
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
      await saveBounds.flush();
      await diagnostics.flush();
      app.exit(0);
    },
  };
}

const SAVE_DEBOUNCE_MS = 300;

/** Saves the window's position, size and maximized state 300 ms after the last change. */
function trackWindowState(
  win: BrowserWindow,
  settings: SettingsStore,
  diagnostics: { log(level: "warn", msg: string, data?: Record<string, unknown>): void },
): { flush(): Promise<void> } {
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void> = Promise.resolve();
  const save = () => {
    timer = undefined;
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();
    const window = {
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      maximized: win.isMaximized(),
      displayId: screen.getDisplayMatching(b).id,
    };
    pending = settings.update({ window }).catch((e: unknown) => {
      diagnostics.log("warn", "Could not save window state", { error: String(e) });
    });
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, SAVE_DEBOUNCE_MS);
  };
  win.on("move", schedule);
  win.on("resize", schedule);
  win.on("maximize", schedule);
  win.on("unmaximize", schedule);
  win.on("close", () => {
    if (timer) {
      clearTimeout(timer);
      save();
    }
  });
  return {
    async flush() {
      if (timer) {
        clearTimeout(timer);
        save();
      }
      await pending;
    },
  };
}
