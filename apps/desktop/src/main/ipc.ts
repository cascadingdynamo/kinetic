/**
 * Main-side handlers for every `window.kinetic` call. One `ipcMain.handle` per channel, named
 * `<namespace>:<call>` to match the bridge in shared/bridge.ts. Each feature adds its own block here.
 */
import { dirname, isAbsolute, join } from "node:path";
import {
  BrowserWindow,
  clipboard,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  shell,
  type WebContents,
} from "electron";
import {
  checkCopyOptions,
  DIAGNOSTICS_CHANNEL,
  DIAGNOSTICS_WORKER_CHANNEL,
  type Diagnostics,
  diagnosticsDir,
  formatReportForCopy,
  redactReport,
} from "../diagnostics/index.js";
import type { FolderFailure, LastSession, OpenResult, ProjectPayload } from "../shared/bridge.js";
import { type Notice, sameNotice } from "../shared/notices.js";
import { type OutputEntry, parseOutputEntry } from "../shared/output-entry.js";
import { ipcMessage, isProjectError, ProjectError } from "../shared/project-error.js";
import { SANDBOX_GUIDE_URL } from "../shared/sandbox.js";
import { coreSetting } from "../shared/settings/core.js";
import { schemaOf } from "../shared/settings/define.js";
import { type AppState, StateSchema } from "../shared/state-schema.js";
import {
  registerBuiltInTemplates,
  registerTemplate,
  type TemplateDef,
} from "../shared/templates/index.js";
import { type WindowDisplay, WindowKeySchema, WindowSpecSchema } from "../shared/windows.js";
import { type FileIo, REAL_IO } from "./atomic-file.js";
import { setCloseHeld } from "./close-hold.js";
import { findClipSource, openInEditor } from "./editor.js";
import { asWorker, HostDiagnosticsRelay } from "./host-diagnostics.js";
import { listSafeZoneSets } from "./library.js";
import { showSafeZonesFolder } from "./library-folder.js";
import { listLocales, loadLocale } from "./locales.js";
import type { OutputRun } from "./output-log.js";
import { LocalPrefsError, ProjectLocalPrefs } from "./project-local.js";
import { ProjectSession } from "./project-session.js";
import { applyProjectOperation, forgetProjectBytes } from "./project-write.js";
import {
  addRecent,
  checkPlainJson,
  checkScopedWrite,
  MAX_CORE_VALUE_BYTES,
  MAX_ID_LENGTH,
  MAX_STATE_PATCH_BYTES,
  type SettingsService,
} from "./settings.js";
import {
  DEFAULT_EXPORT_NAME,
  readImportFile,
  SettingsTransfer,
  writeExportFile,
} from "./settings-transfer.js";
import { createProject, takenNames } from "./templates/create-project.js";
import { CreatesInFlight } from "./templates/creates-in-flight.js";
import { readNewProjectRequest } from "./templates/request.js";
import type { WindowHost } from "./window-host.js";

export interface BridgeServices {
  settings: SettingsService;
  /** The notices from loading settings, handed to the UI one at a time (each a toast). Later
      notices (`queueNotice`) join the same queue. */
  settingsNotices?: readonly Notice[] | undefined;
  /** The UI window, for projects opened by the app itself (launch folder, second launch). */
  getWindow?: () => BrowserWindow | undefined;
  /** The window host (main/window-host.ts): the extra windows the page opens. Without it the
      `windows:*` calls reject. */
  windows?: () => WindowHostCalls | undefined;
  /** Reports, and where events from the UI page are written. */
  diagnostics?: Diagnostics | undefined;
  /** Where Output entries from the page are saved (this run's file). */
  outputRun?: Pick<OutputRun, "append"> | undefined;
  /** How the last window session ended; handed to the UI once (it shows the dialog). */
  lastSession?: LastSession | undefined;
  /** The user dismissed the "closed unexpectedly" dialog (a recorded crash is now seen). */
  onCrashSeen?: (() => void) | undefined;
  /** Where the language files are (`localesDirFor`); none means English only. */
  localesDir?: string | undefined;
  /** Where settings export and import ask for their file; the system dialogs when left out. */
  settingsFiles?: SettingsFileDialogs | undefined;
  /** This build's version, written into an exported settings file. */
  appVersion?: string | undefined;
  /** The safe-zone library folder (`<userData>/library/safe-zones`); read-only. Without it the
      library is empty. */
  safeZonesDir?: string | undefined;
  /** The creates running now (the ending settles them, templates/creates-in-flight.ts). */
  creates?: CreatesInFlight | undefined;
  /** Tests only (`testHooks` on): `project:testRegisterTemplates` adds templates to main's registry. */
  testHooks?: boolean | undefined;
  /** Opens a folder in the file manager (default `shell.openPath`; tests replace it). */
  openFolder?: ((dir: string) => Promise<string>) | undefined;
  /** The user and machine values as loaded at the app's start (`settings:atStart`); without
      them, the values now. */
  settingsAtStart?: ReturnType<SettingsService["all"]> | undefined;
  /**
   * "Restart now" (main/restart.ts): ends the run through the one ending (`endRun`, strict), then
   * starts the app again with `project` (the open project's folder, none when no project is open)
   * as the one to reopen. `writesDone` resolves once every project write asked for so far has
   * finished (called before and after the ending, so an edit that arrives meanwhile lands before
   * the exit). While it runs, settings writes are
   * refused. Rejects, with the app still running, if anything couldn't be saved; "cancelled",
   * still running, when a launch turned it back (#147). Without it
   * `app:restart` rejects.
   */
  restart?:
    | ((open: {
        project: string | undefined;
        writesDone: () => Promise<void>;
      }) => Promise<"cancelled" | undefined>)
    | undefined;
  /** The file-I/O seam the project writer uses (the real one, or the slow-disk mode's). */
  io?: FileIo | undefined;
  /** The user's Documents folder: New Project's first parent is `<documents>/Kinetic`. */
  documentsDir?: string | undefined;
  /** Where resource templates are read from (`resourceRoot(...)`) and whether that is the
      packaged app's `resources` folder. */
  resourceRoot?: string | undefined;
  packaged?: boolean | undefined;
}

/** What the `windows:*` calls ask of the window host. */
export type WindowHostCalls = Pick<
  WindowHost,
  "prepare" | "close" | "closeHeard" | "focus" | "setKeepOnTop" | "displays" | "setZoom"
>;

/**
 * True only for a call from the main frame of the app's own UI window (`win`): the one check of
 * "is this our page" for every bridge call that needs it. An extra window's page (no preload, so
 * it cannot call at all), a subframe or any other page is refused.
 */
export function isAppPage(
  e: Pick<IpcMainInvokeEvent | IpcMainEvent, "sender" | "senderFrame">,
  win: BrowserWindow | undefined,
): boolean {
  if (!win || win.isDestroyed()) return false;
  return e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;
}

/** The two file pickers of settings export and import: a path, or null when cancelled. */
export interface SettingsFileDialogs {
  /** Where to save; the dialog itself asks before replacing a file. */
  chooseExport(win: BrowserWindow | undefined): Promise<string | null>;
  chooseImport(win: BrowserWindow | undefined): Promise<string | null>;
}

/** The system's save and open dialogs, starting at `defaultPath` (a folder and the file name). */
export function systemSettingsFileDialogs(defaultPath: string): SettingsFileDialogs {
  const filters = [{ name: "JSON", extensions: ["json"] }];
  return {
    async chooseExport(win) {
      const options = {
        defaultPath,
        filters,
        // Linux asks before replacing a file only when told to (Windows and macOS always do)
        properties: ["showOverwriteConfirmation" as const, "createDirectory" as const],
      };
      const r = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    async chooseImport(win) {
      const options = {
        defaultPath,
        filters,
        properties: ["openFile" as const],
      };
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
  };
}

export interface BridgeHandlers {
  /**
   * Opens a project the app was asked to open (command line, second launch, last project).
   * Until the page listens, the newest request waits. A failure is sent to the page, which
   * routes it like any failed open; a `restore` (the last project) is also dropped from recent.
   */
  openFolder(dir: string, opts?: { restore?: boolean }): void;
  /** A notice the page shows as a toast when it next starts (e.g. after a reload). */
  queueNotice(notice: Notice): void;
  /** A notice shown as a toast now (or when the page next starts, if it has none). */
  notify(notice: Notice): void;
  /**
   * Writes the open project's `.kinetic/prefs.json` now, synchronously, with every write still
   * waiting (`ProjectLocalPrefs.flushSync`), for Windows logoff (`session-end.ts`) and a restart.
   * Nothing when no project is open or its prefs haven't loaded yet. Never throws. False when
   * waiting writes couldn't be saved (a restart then stops).
   */
  flushProjectPrefs(): boolean;
  dispose(): void;
}

const CHANNELS = [
  "settings:all",
  "settings:atStart",
  "settings:set",
  "settings:reset",
  "settings:notice",
  "settings:exportTo",
  "settings:importPlan",
  "settings:importApply",
  "settings:importDrop",
  "settings:restore",
  "state:get",
  "state:update",
  "strings:locales",
  "strings:load",
  "window:setZoom",
  "window:setFullScreen",
  "window:isFullScreen",
  "window:setTitle",
  "window:setCloseHeld",
  "windows:prepare",
  "windows:close",
  "windows:closeHeard",
  "windows:focus",
  "windows:setKeepOnTop",
  "windows:displays",
  "clipboard:writeText",
  "library:safeZones",
  "library:showSafeZonesFolder",
  "project:openDialog",
  "project:open",
  "project:newDefaults",
  "project:create",
  "project:chooseParent",
  "project:close",
  "project:revealFolder",
  "project:openInEditor",
  "project:locateClip",
  "project:applyOperation",
  "project:localPrefs",
  "project:setLocalPref",
  "diagnostics:lastSession",
  "diagnostics:dismissLastSession",
  "diagnostics:listReports",
  "diagnostics:readReport",
  "diagnostics:copyReport",
  "diagnostics:openFolder",
  "output:append",
  "help:openSandboxGuide",
  "app:restart",
] as const;

const MISSING = "This folder doesn't exist";

const UI_SCALE = coreSetting("kinetic.appearance.uiScale", "number");
const EDITOR = coreSetting("kinetic.editing.editorCommand", "string");

/** A state patch from the page: an object of known fields only (each is checked on write), plain
    JSON of at most 1 MiB. */
export function checkStatePatch(patch: unknown): Partial<AppState> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch))
    throw new Error("state:update expects an object");
  for (const key of Object.keys(patch)) {
    // windows: the extra windows' places, which main alone keeps (window-host.ts)
    if (key === "version" || key === "windows" || !Object.hasOwn(StateSchema.shape, key))
      throw new Error(`state:update: unknown field ${key}`);
  }
  checkPlainJson(patch, MAX_STATE_PATCH_BYTES, "state:update");
  return patch as Partial<AppState>;
}
const CLIPBOARD_MAX = 1024 * 1024;

/** Registers the handlers. */
export function registerBridgeHandlers(services: BridgeServices): BridgeHandlers {
  /** True while a restart saves: settings writes are refused (they would come after the save). */
  let restarting = false;
  const refuseWhileRestarting = (call: string) => {
    if (restarting) throw new Error(`${call}: Kinetic is restarting`);
  };
  const fromUi = (e: IpcMainInvokeEvent | IpcMainEvent): boolean =>
    isAppPage(e, services.getWindow?.());
  const requireUi = (e: IpcMainInvokeEvent, call: string) => {
    if (!fromUi(e)) throw new Error(`${call} is only available to the Kinetic window`);
  };

  ipcMain.handle("settings:all", () => services.settings.all());
  const atStart = services.settingsAtStart;
  ipcMain.handle("settings:atStart", () => structuredClone(atStart ?? services.settings.all()));
  // A write may set the editor command, which main later starts: only our own window may write.
  ipcMain.handle("settings:set", (e, scope: unknown, id: unknown, value: unknown) => {
    requireUi(e, "settings:set");
    refuseWhileRestarting("settings:set");
    return services.settings.set(scope, id, value);
  });
  ipcMain.handle("settings:reset", (e, scope: unknown, id: unknown) => {
    requireUi(e, "settings:reset");
    refuseWhileRestarting("settings:reset");
    return services.settings.reset(scope, id);
  });
  // ---- settings import and export (settings-transfer.ts) ----
  // Both write (a file the user picks, and settings.json), so only our own window may call them.
  const transfer = new SettingsTransfer(services.settings, services.appVersion ?? "0.0.0-dev");
  const pickers = services.settingsFiles ?? systemSettingsFileDialogs(DEFAULT_EXPORT_NAME);
  const winOf = (e: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender) ?? undefined;
  ipcMain.handle("settings:exportTo", async (e) => {
    requireUi(e, "settings:exportTo");
    const path = await pickers.chooseExport(winOf(e));
    if (!path) return { cancelled: true };
    const out = transfer.exportText();
    if ("problem" in out) return out;
    try {
      await writeExportFile(path, out.text);
      return { path };
    } catch (err) {
      services.diagnostics?.log("warn", "Settings weren't exported", {
        error: String(err),
      });
      return { problem: { key: "settings.export.failed" } };
    }
  });
  ipcMain.handle("settings:importPlan", async (e) => {
    requireUi(e, "settings:importPlan");
    const path = await pickers.chooseImport(winOf(e));
    if (!path) return { cancelled: true };
    const read = await readImportFile(path);
    if ("problem" in read) return read;
    return transfer.plan(read.text);
  });
  ipcMain.handle("settings:importApply", async (e, token: unknown) => {
    requireUi(e, "settings:importApply");
    refuseWhileRestarting("settings:importApply");
    const r = await transfer.applyPlan(token);
    if ("problem" in r)
      services.diagnostics?.log("warn", "Settings weren't imported", {
        problem: r.problem.key,
      });
    return r;
  });
  ipcMain.handle("settings:importDrop", (e, token: unknown) => {
    requireUi(e, "settings:importDrop");
    transfer.dropPlan(token);
  });
  ipcMain.handle("settings:restore", async (e, previous: unknown) => {
    requireUi(e, "settings:restore");
    refuseWhileRestarting("settings:restore");
    return await transfer.restore(previous);
  });
  const offChanged = services.settings.onChanged((scope, id) => {
    const wc = uiContents();
    if (wc) wc.send("settings:changed", scope, id);
  });
  ipcMain.handle("state:get", () => services.settings.state.get());
  // The language files: read-only, from the one folder, by a checked code (locales.ts).
  const localesDir = services.localesDir;
  ipcMain.handle("strings:locales", () =>
    localesDir === undefined ? ["en"] : listLocales(localesDir),
  );
  ipcMain.handle("strings:load", (_e, code: unknown) =>
    localesDir === undefined || typeof code !== "string" ? null : loadLocale(localesDir, code),
  );
  ipcMain.handle("state:update", (e, patch: unknown) => {
    requireUi(e, "state:update");
    return services.settings.state.update(checkStatePatch(patch));
  });
  const notices: Notice[] = [...(services.settingsNotices ?? [])];
  const queue = (notice: Notice) => {
    if (!notices.some((n) => sameNotice(n, notice))) notices.push(notice);
  };
  ipcMain.handle("settings:notice", () => notices.shift() ?? null);
  // Interface size: zooms the calling page; same range as the interface size setting.
  ipcMain.handle("window:setZoom", (e, factor: unknown) => {
    const ok = schemaOf(UI_SCALE).safeParse(factor);
    if (!ok.success || typeof factor !== "number") {
      throw new Error("window:setZoom expects a number from 0.8 to 2");
    }
    e.sender.setZoomFactor(factor);
    // zoom is per origin: every window's page zooms, so each window's minimum follows (I6)
    services.windows?.()?.setZoom(factor);
  });
  // a question is open in the page: the window's close is held (main/close-hold.ts)
  ipcMain.handle("window:setCloseHeld", (e, held: unknown) => {
    if (typeof held !== "boolean") throw new Error("window:setCloseHeld expects true or false");
    setCloseHeld(e.sender, held);
  });
  ipcMain.handle("window:setFullScreen", (e, on: unknown) => {
    if (typeof on !== "boolean") throw new Error("window:setFullScreen expects true or false");
    BrowserWindow.fromWebContents(e.sender)?.setFullScreen(on);
  });
  ipcMain.handle(
    "window:isFullScreen",
    (e) => BrowserWindow.fromWebContents(e.sender)?.isFullScreen() ?? false,
  );
  ipcMain.handle("window:setTitle", (e, title: unknown) => {
    if (typeof title !== "string") throw new Error("window:setTitle expects a string");
    BrowserWindow.fromWebContents(e.sender)?.setTitle(title.slice(0, 200));
  });
  // ---- extra windows (ADR 0016, main/window-host.ts) ----
  // The frame check of the whole window layer: a window opens only for a key prepared here, and
  // only the main window's main frame may prepare one (Electron's open handler is told no frame).
  const hostFor = (e: IpcMainInvokeEvent, call: string) => {
    requireUi(e, call);
    const host = services.windows?.();
    if (!host) throw new Error(`${call}: no window host in this run`);
    return host;
  };
  const keyOf = (key: unknown, call: string): string => {
    const ok = WindowKeySchema.safeParse(key);
    if (!ok.success) throw new Error(`${call} expects a window key`);
    return ok.data;
  };
  ipcMain.handle("windows:prepare", (e, spec: unknown) => {
    const host = hostFor(e, "windows:prepare");
    const ok = WindowSpecSchema.safeParse(spec);
    if (!ok.success) throw new Error("windows:prepare expects a window spec");
    host.prepare(ok.data);
  });
  ipcMain.handle("windows:close", (e, key: unknown) => {
    hostFor(e, "windows:close").close(keyOf(key, "windows:close"));
  });
  ipcMain.handle("windows:closeHeard", (e, key: unknown) => {
    hostFor(e, "windows:closeHeard").closeHeard(keyOf(key, "windows:closeHeard"));
  });
  ipcMain.handle("windows:focus", (e, key: unknown) => {
    hostFor(e, "windows:focus").focus(keyOf(key, "windows:focus"));
  });
  ipcMain.handle("windows:setKeepOnTop", (e, key: unknown, on: unknown) => {
    const host = hostFor(e, "windows:setKeepOnTop");
    const k = keyOf(key, "windows:setKeepOnTop");
    if (typeof on !== "boolean") throw new Error("windows:setKeepOnTop expects true or false");
    host.setKeepOnTop(k, on);
  });
  ipcMain.handle("windows:displays", (e): WindowDisplay[] =>
    hostFor(e, "windows:displays").displays(),
  );
  ipcMain.handle("clipboard:writeText", (e, text: unknown) => {
    requireUi(e, "clipboard:writeText");
    if (typeof text !== "string" || text.length > CLIPBOARD_MAX) {
      throw new Error("clipboard:writeText expects text up to 1 MB");
    }
    clipboard.writeText(text);
  });

  // ---- library ----
  // Read-only: the page gets each file's name and parsed JSON, never a path, and can't choose
  // what is read (the folder is fixed here; see main/library.ts for the confinement).
  ipcMain.handle("library:safeZones", async (e) => {
    requireUi(e, "library:safeZones");
    return services.safeZonesDir ? listSafeZoneSets(services.safeZonesDir) : [];
  });
  // The library code's one write: the folder itself, made empty if missing, at the fixed path.
  ipcMain.handle("library:showSafeZonesFolder", async (e): Promise<FolderFailure | null> => {
    requireUi(e, "library:showSafeZonesFolder");
    // Always set by the app's window (window-app.ts); a bare test bridge may have none.
    if (!services.safeZonesDir)
      return {
        reason: "Kinetic has no user data folder in this run.",
        fix: "Restart Kinetic.",
        step: { key: "restart" },
      };
    return showSafeZonesFolder(services.safeZonesDir, services.openFolder ?? shell.openPath);
  });

  // ---- diagnostics ----
  // Events from the UI page (its own errors, the preview worker's crashes and watchdog stops) are
  // written by main only; the page is untrusted, so they get the host relay's checks and limits.
  const relay = new HostDiagnosticsRelay(
    services.diagnostics ?? {
      log() {},
      ingest() {},
      reportCrash: async () => "",
    },
    undefined,
    undefined,
    ["ui", "worker"],
  );
  ipcMain.on(DIAGNOSTICS_CHANNEL, (e, msg: unknown) => {
    if (fromUi(e)) relay.accept(msg, () => false);
  });
  // The preview worker's events, passed on by the page: always proc "worker", whatever they say.
  ipcMain.on(DIAGNOSTICS_WORKER_CHANNEL, (e, msg: unknown) => {
    if (fromUi(e)) relay.accept(asWorker(msg), () => false);
  });
  let launchSession: LastSession | undefined = services.lastSession;
  ipcMain.handle("diagnostics:lastSession", (e): LastSession => {
    requireUi(e, "diagnostics:lastSession");
    const s = launchSession ?? { crashed: false };
    launchSession = undefined; // once: a page reload must not bring the dialog back
    return s;
  });
  ipcMain.handle("diagnostics:dismissLastSession", (e) => {
    requireUi(e, "diagnostics:dismissLastSession");
    services.onCrashSeen?.();
  });
  const diag = (call: string): Diagnostics => {
    if (!services.diagnostics) throw new Error(`${call} is not available`);
    return services.diagnostics;
  };
  ipcMain.handle("diagnostics:listReports", (e) => {
    requireUi(e, "diagnostics:listReports");
    return diag("diagnostics:listReports").listReports();
  });
  ipcMain.handle("diagnostics:readReport", async (e, id: unknown) => {
    requireUi(e, "diagnostics:readReport");
    if (typeof id !== "string") throw new Error("diagnostics:readReport expects a report id");
    return redactReport(await diag("diagnostics:readReport").readReport(id));
  });
  ipcMain.handle("diagnostics:copyReport", async (e, id: unknown, opts: unknown) => {
    requireUi(e, "diagnostics:copyReport");
    if (typeof id !== "string") throw new Error("diagnostics:copyReport expects a report id");
    checkCopyOptions(opts); // from the page: nothing, or a plain object of booleans
    clipboard.writeText(
      formatReportForCopy(await diag("diagnostics:copyReport").readReport(id), opts),
    );
  });
  // The Output log of this run, saved for agents and crash reports. The page is untrusted: only
  // a well-formed entry is written, and its long fields are cut.
  ipcMain.handle("output:append", (e, entry: unknown) => {
    requireUi(e, "output:append");
    const clean: OutputEntry | null = parseOutputEntry(entry);
    if (!clean) throw new Error("output:append expects an Output entry");
    try {
      services.outputRun?.append(clean);
    } catch (err) {
      services.diagnostics?.log("warn", "Could not save an Output entry", {
        error: String(err),
      });
    }
  });
  // The folder only, never a file inside it: a file would be opened by whatever the system picks.
  ipcMain.handle("diagnostics:openFolder", async (e) => {
    requireUi(e, "diagnostics:openFolder");
    const failure = await shell.openPath(diagnosticsDir());
    if (failure) throw new Error("Couldn't open the diagnostics folder");
  });

  // ---- help ----
  // A fixed URL only: the page never chooses what the browser opens.
  ipcMain.handle("help:openSandboxGuide", async (e) => {
    requireUi(e, "help:openSandboxGuide");
    await shell.openExternal(SANDBOX_GUIDE_URL);
  });

  // ---- project ----
  let session: ProjectSession | undefined;
  /** The open project's `.kinetic/prefs.json`, loaded when it opens. */
  let local: Promise<ProjectLocalPrefs> | undefined;
  /** `local` once it has loaded, for the synchronous session-end flush. */
  let localNow: ProjectLocalPrefs | undefined;
  /** Project writes run one at a time, each reading the file the last one left. */
  let projectWrites: Promise<unknown> = Promise.resolve();
  let lastPayload: ProjectPayload | undefined;
  let listening = false;
  let pending: { dir: string; restore: boolean } | undefined;
  /** Each open takes a number; an open that is no longer the newest when it ends is dropped. */
  let latest = 0;

  const forgetRecent = (dir: string) => {
    const s = services.settings.state.get();
    const recent = s.recent.filter((d) => d !== dir);
    const patch: Partial<AppState> = { recent };
    if (s.lastProject === dir) patch.lastProject = undefined;
    return services.settings.state.update(patch).catch((err: unknown) => {
      services.diagnostics?.log("warn", "Could not save the recent projects list", {
        error: String(err),
      });
    });
  };

  async function openProject(dir: string, wc: WebContents): Promise<OpenResult> {
    const mine = ++latest;
    let payload: ProjectPayload | undefined;
    let next: ProjectSession;
    let opened = false;
    try {
      next = await ProjectSession.open(dir, (p) => {
        if (!opened) {
          payload = p; // the opening payload: held until this open is known to be the newest
          return;
        }
        // Later payloads are the watcher's (reload, gone): straight to the page.
        if (session !== next || wc.isDestroyed()) return;
        // A page reload gets the last good project again, as an open.
        if (p.load) lastPayload = { ...p, changed: [], reason: "open" };
        wc.send("project:payload", p);
      });
      opened = true;
    } catch (e) {
      const message = ipcMessage(e);
      if (message === MISSING) await forgetRecent(dir);
      if (!isProjectError(e)) return { ok: false, message, dir };
      const cause = e instanceof ProjectError ? e.openCause : undefined;
      return { ok: false, message, project: true, dir, ...(cause ? { cause } : {}) };
    }
    if (!payload) return { ok: false, message: "Couldn't open this project", dir };
    if (!payload.load) {
      next.close();
      const first = payload.problems.find((p) => p.severity === "error");
      const where = first?.line !== undefined ? ` (line ${first.line})` : "";
      return {
        ok: false,
        message: `Can't open this project. ${first?.message ?? "Its files have errors."}${where}`,
        project: true,
        dir,
        cause: "errors",
      };
    }
    // The project-local prefs travel in the open payload, so the page's first frame of the
    // project already has them (the remembered safe-zone set, never None and then the set).
    // Loading never throws; a damaged or unreadable .kinetic/prefs.json is left as it is.
    const loaded = await ProjectLocalPrefs.load(next.dir, services.io ?? {});
    if (mine !== latest || wc.isDestroyed()) {
      next.close();
      return { ok: true };
    }
    session?.close();
    forgetProjectBytes(); // the page's history starts empty for this project
    session = next;
    if (loaded.notice) notifyUi(loaded.notice); // one toast
    localNow = loaded.prefs;
    local = Promise.resolve(loaded.prefs);
    lastPayload = payload;
    wc.send("project:payload", {
      ...payload,
      localPrefs: { ...loaded.prefs.values() },
    });
    await services.settings.state
      .update({
        recent: addRecent(services.settings.state.get().recent, next.dir),
        lastProject: next.dir,
      })
      .catch((err: unknown) => {
        services.diagnostics?.log("warn", "Could not save the last project", {
          error: String(err),
        });
      });
    return { ok: true };
  }

  const uiContents = (): WebContents | undefined => {
    const win = services.getWindow?.();
    return win && !win.isDestroyed() ? win.webContents : undefined;
  };
  /** A toast now, or when the page next starts if it isn't listening yet. */
  const notifyUi = (notice: Notice) => {
    const wc = uiContents();
    if (wc && listening) wc.send("app:notice", notice);
    else queue(notice);
  };
  // a settings file still locked 30 s after the start: one toast (keyed-file.ts, pending-file.ts)
  const offNotice = services.settings.onNotice((n) => notifyUi(n));

  async function runRequest(dir: string, restore: boolean): Promise<void> {
    const wc = uiContents();
    if (!wc) return;
    const r = await openProject(dir, wc);
    if (r.ok) return;
    // The page routes it like any other failed open (Output, the start screen or the toast).
    if (!wc.isDestroyed()) wc.send("project:error", r);
    if (restore) await forgetRecent(dir);
  }

  ipcMain.on("project:listening", (e) => {
    listening = true;
    if (pending) {
      const { dir, restore } = pending;
      pending = undefined;
      void runRequest(dir, restore);
    } else if (session && lastPayload && !e.sender.isDestroyed()) {
      // The page was reloaded: it starts empty, so it gets the open project again, with its
      // project-local prefs as they are now.
      e.sender.send(
        "project:payload",
        localNow ? { ...lastPayload, localPrefs: { ...localNow.values() } } : lastPayload,
      );
    }
  });
  ipcMain.handle("project:openDialog", async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const last = services.settings.state.get().lastProject;
    const options = {
      title: "Open project",
      properties: ["openDirectory" as const],
      ...(last ? { defaultPath: dirname(last) } : {}),
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle("project:open", (e, dir: unknown) => {
    if (typeof dir !== "string" || dir === "") throw new Error("project:open expects a folder");
    return openProject(dir, e.sender);
  });
  // New Project. Main fills its own templates registry (the page fills its own).
  registerBuiltInTemplates();
  ipcMain.handle("project:newDefaults", async (e, parent: unknown) => {
    requireUi(e, "project:newDefaults");
    if (parent !== undefined && (typeof parent !== "string" || parent === "")) {
      throw new Error("project:newDefaults expects a folder");
    }
    // a folder that isn't a full path is ignored (a create would refuse it): the start folder
    const asked = parent !== undefined && isAbsolute(parent) ? parent : undefined;
    const chosen =
      asked ??
      services.settings.state.get().lastNewProjectParent ??
      join(services.documentsDir ?? "", "Kinetic");
    const taken = await takenNames(chosen, services.io ?? REAL_IO).catch((err: unknown) => {
      services.diagnostics?.log("warn", "Could not list the new project folder", {
        error: String(err),
      });
      return new Set<string>();
    });
    return { parent: chosen, taken: [...taken] };
  });
  const creates = services.creates ?? new CreatesInFlight();
  if (services.testHooks === true) {
    ipcMain.handle("project:testRegisterTemplates", (e, defs: unknown) => {
      requireUi(e, "project:testRegisterTemplates");
      if (!Array.isArray(defs)) throw new Error("project:testRegisterTemplates expects a list");
      for (const def of defs) registerTemplate(def as TemplateDef);
    });
  }
  ipcMain.handle("project:create", async (e, raw: unknown) => {
    requireUi(e, "project:create");
    const req = readNewProjectRequest(raw);
    const io = services.io ?? REAL_IO;
    // wiring bug, not a user error: never fall back to a relative path
    const { resourceRoot } = services;
    if (resourceRoot === undefined || resourceRoot === "") {
      throw new Error("project:create needs services.resourceRoot (window-app wiring)");
    }
    const made = await createProject(req, {
      io,
      resourceRoot,
      packaged: services.packaged ?? false,
      log: (message) => services.diagnostics?.log("warn", message),
      inFlight: creates,
    });
    if (!made.ok) return made;
    // the app ended while this ran: the project is made, but nothing is remembered or opened
    if (creates.isClosed()) {
      services.diagnostics?.log(
        "warn",
        "A new project was made as the app was ending: not opened",
        {
          dir: made.dir,
        },
      );
      return { ok: false as const, reason: "io" as const, message: "The app is ending" };
    }
    await services.settings.state
      .update({ lastNewProjectParent: req.parent })
      .catch((err: unknown) => {
        services.diagnostics?.log("warn", "Could not save the new project folder", {
          error: String(err),
        });
      });
    const opened = await openProject(made.dir, e.sender);
    return opened.ok
      ? { ok: true as const, dir: made.dir }
      : {
          ok: false as const,
          reason: "openFailed" as const,
          message: opened.message,
          failure: {
            message: opened.message,
            ...(opened.project ? { project: opened.project } : {}),
            ...(opened.dir ? { dir: opened.dir } : {}),
            ...(opened.cause ? { cause: opened.cause } : {}),
          },
        };
  });
  ipcMain.handle("project:chooseParent", async (e, start: unknown) => {
    requireUi(e, "project:chooseParent");
    if (typeof start !== "string" || start === "") {
      throw new Error("project:chooseParent expects a folder");
    }
    const win = BrowserWindow.fromWebContents(e.sender);
    const options = {
      title: "New project folder",
      defaultPath: start,
      properties: ["openDirectory" as const, "createDirectory" as const],
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle("project:close", async () => {
    latest++;
    session?.close();
    forgetProjectBytes(); // no Undo can reach them now
    session = undefined;
    local = undefined;
    localNow = undefined;
    lastPayload = undefined;
    await services.settings.state.update({ lastProject: undefined }).catch(() => {});
  });
  ipcMain.handle("project:revealFolder", async () => {
    if (session) await shell.openPath(session.dir);
  });

  // Opens a project file (project.json or a component) in the editor, at a line.
  ipcMain.handle("project:openInEditor", async (e, file: unknown, line: unknown) => {
    requireUi(e, "project:openInEditor");
    if (!session) throw new Error("Open a project first");
    if (typeof file !== "string") throw new Error("project:openInEditor expects a file name");
    if (line !== undefined && line !== null && typeof line !== "number") {
      throw new Error("The line must be a positive whole number");
    }
    await openInEditor(
      {
        dir: session.dir,
        editorCommand: services.settings.value(EDITOR) || undefined,
      },
      file,
      line ?? undefined,
    );
  });
  // Where a failing clip's code is, so its row can open the file.
  ipcMain.handle("project:locateClip", async (e, clip: unknown) => {
    requireUi(e, "project:locateClip");
    const c = clip as {
      clipId?: unknown;
      component?: unknown;
      kind?: unknown;
    } | null;
    if (
      !session ||
      typeof c?.clipId !== "string" ||
      typeof c.component !== "string" ||
      typeof c.kind !== "string"
    ) {
      return null;
    }
    return findClipSource(session.dir, {
      clipId: c.clipId,
      component: c.component,
      kind: c.kind,
    });
  });

  // An undoable change to project.json (plan Task 10): one at a time, read fresh each time.
  ipcMain.handle("project:applyOperation", (e, call: unknown, exactArg?: unknown) => {
    requireUi(e, "project:applyOperation");
    const exact = exactOf(exactArg);
    const c = call as { type?: unknown; payload?: unknown } | null;
    if (typeof c?.type !== "string" || c.type.length > MAX_ID_LENGTH)
      throw new Error("project:applyOperation expects { type, payload }");
    checkPlainJson(c.payload ?? null, MAX_CORE_VALUE_BYTES, "project:applyOperation");
    const op = { type: c.type, payload: c.payload };
    // a core project setting's value must pass its own schema, as settings:set checks
    const pref = op.payload as { id?: unknown; value?: unknown } | null;
    if (op.type === "setProjectPref" && typeof pref?.id === "string")
      checkScopedWrite("project", pref.id, "value" in pref ? { value: pref.value } : undefined);
    // the open the call was asked in, not just its folder: after a close and an open of the same
    // folder the page has a new, empty history, so a change still queued from before would be
    // written where no Undo can take it back (hard rule 3)
    const opened = session;
    const run = projectWrites.then(async () => {
      const s = session;
      if (!opened || s !== opened) return { problem: { key: "project.write.noProject" as const } };
      const dir = s.dir;
      // hard rule 3: the undo of this change must pass the same check as this change
      const r = await applyProjectOperation(
        dir,
        op,
        services.io ?? {},
        (inverse) => {
          const p = inverse.payload as { id?: unknown; value?: unknown } | null;
          if (inverse.type !== "setProjectPref" || typeof p?.id !== "string") return null;
          try {
            checkScopedWrite("project", p.id, "value" in p ? { value: p.value } : undefined);
            return null;
          } catch (err) {
            return err instanceof Error ? err.message : String(err);
          }
        },
        exact,
      );
      // numbered by the session it was written for (see ProjectPayload.writes)
      if ("inverse" in r) return { inverse: r.inverse, write: s.noteWrite(), exact: r.exact };
      services.diagnostics?.log("warn", "A project change wasn't saved", {
        type: op.type,
        reason: r.reason,
      });
      return { problem: r.problem, reason: r.reason };
    });
    projectWrites = run.catch(() => {});
    return run;
  });
  // ---- app ----
  // "Restart now": project writes already asked for land first, and those that arrive while it
  // saves land before the exit; settings writes are refused meanwhile.
  ipcMain.handle("app:restart", async (e) => {
    requireUi(e, "app:restart");
    if (!services.restart) throw new Error("app:restart is not available");
    restarting = true;
    try {
      return await services.restart({
        project: session?.dir,
        writesDone: async () => {
          let seen: Promise<unknown>;
          do {
            seen = projectWrites;
            await seen;
          } while (seen !== projectWrites);
        },
      });
    } finally {
      restarting = false;
    }
  });
  ipcMain.handle("project:localPrefs", async () => {
    if (!local) return {};
    return { ...(await local).values() };
  });
  ipcMain.handle("project:setLocalPref", async (e, id: unknown, value: unknown) => {
    requireUi(e, "project:setLocalPref");
    refuseWhileRestarting("project:setLocalPref");
    if (!local) throw new Error("Open a project first");
    checkScopedWrite("project-local", id, value === undefined ? undefined : { value });
    const prefs = await local;
    try {
      await prefs.set(id as string, value);
      // what is stored now: a file read again on this write brings back its other values
      return { ...prefs.values() };
    } catch (err) {
      const cause = err instanceof LocalPrefsError ? err.cause : err;
      services.diagnostics?.log("warn", "A project-local setting wasn't saved", {
        id,
        error: String(cause ?? err),
      });
      // the page gets the strings key (`projectWriteProblemOf`), never raw English
      throw new Error(err instanceof LocalPrefsError ? err.key : "project.local.failed");
    }
  });

  return {
    queueNotice(notice) {
      queue(notice);
    },
    notify(notice) {
      notifyUi(notice);
    },
    flushProjectPrefs() {
      try {
        return localNow?.flushSync() ?? true;
      } catch {
        return false; // nothing more to do while the session ends
      }
    },
    openFolder(dir, opts = {}) {
      const restore = opts.restore ?? false;
      if (!listening) pending = { dir, restore };
      else void runRequest(dir, restore);
    },
    dispose() {
      offChanged();
      offNotice();
      for (const c of CHANNELS) ipcMain.removeHandler(c);
      ipcMain.removeAllListeners("project:listening");
      ipcMain.removeAllListeners(DIAGNOSTICS_CHANNEL);
      ipcMain.removeAllListeners(DIAGNOSTICS_WORKER_CHANNEL);
      relay.endAll();
    },
  };
}

const HASH = /^[0-9a-f]{64}$/;
/** An undo's byte hashes from the page (`ProjectWriteExact`), or undefined when absent; anything
    else is refused. */
function exactOf(v: unknown): { before: string; after: string } | undefined {
  if (v === undefined || v === null) return undefined;
  const x = v as { before?: unknown; after?: unknown };
  if (
    typeof x.before !== "string" ||
    typeof x.after !== "string" ||
    !HASH.test(x.before) ||
    !HASH.test(x.after)
  )
    throw new Error("project:applyOperation: exact must be two SHA-256 hashes");
  return { before: x.before, after: x.after };
}
