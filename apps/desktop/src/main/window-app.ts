/**
 * The window app: what `kinetic` with no arguments (or a project folder) starts. One instance
 * only: a second launch hands its folder to the first and exits. Closing the window quits.
 */
import { app, type BrowserWindow, ipcMain, Menu, screen } from "electron";
import { diagnosticsDir } from "../diagnostics/index.js";
import type { LastSession } from "../shared/bridge.js";
import type { Settings } from "../shared/settings-schema.js";
import {
  clearFatalCrash,
  lastSession,
  markCleanExit,
  markFatalCrash,
  markRunning,
} from "./crash-marker.js";
import { type BridgeHandlers, registerBridgeHandlers } from "./ipc.js";
import { safeZonesDir } from "./library.js";
import { type OutputRun, REPORT_OUTPUT_LINES, startOutputRun } from "./output-log.js";
import { sandboxDisabled } from "./sandbox.js";
import { handleSessionEnd } from "./session-end.js";
import { clampBounds, SettingsStore } from "./settings.js";
import { installSmokeHook, readyWhenShellMounts, smokeExit } from "./smoke.js";
import { startApp } from "./start.js";
import { createUiWindow } from "./ui-window.js";

export interface WindowAppOptions {
  /** Project folder from the command line. */
  folder?: string;
  /** Replaces the user-data folder (tests). */
  userDataDir?: string;
  offscreen?: boolean;
  /** Never show the window (tests); unlike `offscreen` it keeps the normal GPU drawing path. */
  hidden?: boolean;
  size?: { width: number; height: number };
  /** Exposes the window.__kinetic* test handles to the page. */
  testHooks?: boolean;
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
  const diagnostics = startApp({ proc: "app", ...(userDataDir ? { userDataDir } : {}) });
  if (!app.requestSingleInstanceLock({ folder: o.folder ?? null })) {
    // Another instance owns the window; it gets our folder through its second-instance event.
    await diagnostics.flush();
    app.exit(0);
    return await new Promise<never>(() => {});
  }
  // The folder travels as additionalData (resolved by the second launch), not re-parsed from
  // argv, which Electron may extend or reorder with Chromium switches.
  let handlers: BridgeHandlers | undefined;
  app.on("second-instance", (_e, _argv, _cwd, data) => {
    const folder = (data as { folder?: unknown } | null)?.folder;
    if (typeof folder === "string") {
      o.onFolder?.(folder);
      handlers?.openFolder(folder);
    }
    const win = currentWindow;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  await app.whenReady();
  // The app draws its own menu bar; Electron's default native one (File Edit View Window Help)
  // would show a second bar above it. Copy and paste keys still work without it on Linux.
  Menu.setApplicationMenu(null);
  const { store: settings, notice } = await SettingsStore.load(app.getPath("userData"));
  if (notice) diagnostics.log("warn", notice);
  // How the last session ended, read before this one marks itself as running. Only the window app
  // uses the marker; a crash leaves it behind, a normal quit clears it.
  const userData = app.getPath("userData");
  const reports = await diagnostics.listReports().catch(() => []);
  const previous = lastSession(userData, reports);
  const prior: LastSession = previous.crashed
    ? {
        ...previous,
        ...(settings.get().lastProject ? { lastProject: settings.get().lastProject } : {}),
      }
    : previous;
  // This run's Output file. Without it Output still works on screen; only the saving is lost.
  let outputRun: OutputRun | undefined;
  try {
    outputRun = startOutputRun(diagnosticsDir());
    const run = outputRun;
    diagnostics.setOutputTail(() => run.tail(REPORT_OUTPUT_LINES));
  } catch (e) {
    diagnostics.log("warn", "Could not start the Output run file", { error: String(e) });
  }
  markRunning(userData);
  app.on("will-quit", () => markCleanExit(userData));
  // The system asking us to end (logout, shutdown, Ctrl+C) is a normal quit, not a crash. On
  // Windows, logoff and shutdown come as the window's session-end instead (below).
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => app.quit());
  handlers = registerBridgeHandlers({
    settings,
    diagnostics,
    outputRun,
    lastSession: prior,
    settingsNotice: notice,
    getWindow: () => currentWindow,
    onCrashSeen: () => clearFatalCrash(userData),
    safeZonesDir: safeZonesDir(userData),
    // Tests never open a file manager (it could appear on the owner's desktop): the folder is
    // still made, so a test can see it.
    ...(o.testHooks ? { openFolder: async () => "" } : {}),
  });
  const bridge = handlers;
  settings.onSaveFailed = (e) => {
    diagnostics.log("warn", "Could not save settings", { error: String(e) });
    bridge.notify(SAVE_FAILED);
  };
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
    ...(o.hidden ? { hidden: true } : {}),
    ...(o.testHooks ? { testHooks: true } : {}),
    ...(bounds ? { bounds } : o.size ? { size: o.size } : {}),
    zoom: settings.get().uiScale,
    diagnostics,
  });
  if (bounds?.maximized) window.maximize();
  const smoke = installSmokeHook({
    env: process.env,
    userData,
    sandbox: !sandboxDisabled(),
    print: (line) => process.stdout.write(`${line}\n`),
    exit: (code) =>
      smokeExit(code, {
        flush: () => diagnostics.flush(),
        markCleanExit: () => markCleanExit(userData),
        drain: () => new Promise<void>((resolve) => process.stdout.write("", () => resolve())),
        exit: (c) => app.exit(c),
      }),
  });
  // Not did-finish-load: a page can load and still fail to start the UI.
  readyWhenShellMounts(ipcMain, window.webContents, smoke);
  recoverFromRendererCrash(window, userData, diagnostics, handlers);
  const saveBounds = trackWindowState(window, settings, diagnostics);
  // Windows logoff or shutdown sends neither will-quit nor SIGTERM, only this, and Electron ends
  // the process right after it: everything it does is synchronous.
  handleSessionEnd({
    platform: process.platform,
    window,
    markCleanExit: () => markCleanExit(userData),
    flushSettings: () => {
      settings.flushSync(() => {
        const window = saveBounds.now();
        return window ? { window } : {};
      });
    },
    flushDiagnostics: () => diagnostics.flushSync(),
  });
  currentWindow = window;
  if (o.folder) {
    o.onFolder?.(o.folder);
    handlers.openFolder(o.folder);
  } else {
    // No folder asked for: continue with the last project, if it is still there.
    // After a crash it waits for the dialog's "Reopen project" instead: if that project is what
    // brought the app down, opening it again at once would only repeat it.
    const last = prior.crashed ? undefined : settings.get().lastProject;
    if (last) handlers.openFolder(last, { restore: true });
  }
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
      markCleanExit(userData);
      app.exit(0);
    },
  };
}

const SAVE_FAILED = "Kinetic couldn't save your settings, so recent changes weren't kept.";
const RESTARTED = "Kinetic's window stopped responding and was restarted.";
/** Reloads per session: a page that dies every time it loads is not reloaded forever. */
const MAX_RELOADS = 3;

/**
 * The UI page's renderer died (killed, out of memory, a GPU fault). Its crash report is written by
 * diagnostics; here the session is marked so the next launch tells the user even after a normal
 * quit, and the page is reloaded so the window isn't left blank. The reloaded page gets the open
 * project again (`project:listening`) and a toast saying what happened.
 */
function recoverFromRendererCrash(
  win: BrowserWindow,
  userData: string,
  diagnostics: { log(level: "error", msg: string, data?: Record<string, unknown>): void },
  handlers: BridgeHandlers,
): void {
  let reloads = 0;
  win.webContents.on("render-process-gone", (_e, details) => {
    if (details.reason === "clean-exit") return;
    markFatalCrash(userData);
    diagnostics.log("error", "UI window renderer gone", { reason: details.reason });
    if (win.isDestroyed() || reloads >= MAX_RELOADS) return;
    reloads++;
    handlers.queueNotice(RESTARTED);
    win.webContents.reload();
  });
}

const SAVE_DEBOUNCE_MS = 300;

/** Saves the window's position, size and maximized state 300 ms after the last change. */
function trackWindowState(
  win: BrowserWindow,
  settings: SettingsStore,
  diagnostics: { log(level: "warn", msg: string, data?: Record<string, unknown>): void },
): { flush(): Promise<void>; now(): Settings["window"] | undefined } {
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void> = Promise.resolve();
  const now = (): Settings["window"] | undefined => {
    if (win.isDestroyed()) return undefined;
    const b = win.getNormalBounds();
    return {
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      maximized: win.isMaximized(),
      displayId: screen.getDisplayMatching(b).id,
    };
  };
  const save = () => {
    timer = undefined;
    const window = now();
    if (!window) return;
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
    /** The window's bounds right now, for a synchronous save (undefined once it is gone). */
    now,
    async flush() {
      if (timer) {
        clearTimeout(timer);
        save();
      }
      await pending;
    },
  };
}
