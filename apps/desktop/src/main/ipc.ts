/**
 * Main-side handlers for every `window.kinetic` call. One `ipcMain.handle` per channel, named
 * `<namespace>:<call>` to match the bridge in shared/bridge.ts. Each feature adds its own block here.
 */

import { basename, dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { jsonBytes } from "@kinetic/engine";
import {
  type Asset,
  createOperationContext,
  DEVICES,
  type OperationCall,
  seededContext,
  type Touched,
  writeZoneSetFile,
  type ZoneSet,
} from "@kinetic/project";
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
import type {
  DraftVersion,
  FolderFailure,
  LastSession,
  OpenResult,
  ProjectBatchMeta,
  ProjectOutsideChange,
  ProjectPayload,
  StarterFontAnswer,
} from "../shared/bridge.js";
import { CHANGE_BY } from "../shared/change-by.js";
import { NO_PROJECT_REFUSAL } from "../shared/code-files.js";
import { type Notice, sameNotice } from "../shared/notices.js";
import { type OutputEntry, parseOutputEntry } from "../shared/output-entry.js";
import { ipcMessage, isProjectError, ProjectError } from "../shared/project-error.js";
import { isAssetFile } from "../shared/relink.js";
import type { SafeZoneSource } from "../shared/safe-zone-files.js";
import { SANDBOX_GUIDE_URL } from "../shared/sandbox.js";
import { coreSetting } from "../shared/settings/core.js";
import { schemaOf } from "../shared/settings/define.js";
import { STARTER_FONTS } from "../shared/starter-fonts.js";
import { type AppState, StateSchema } from "../shared/state-schema.js";
import { type SystemMenu, SystemMenuSchema } from "../shared/system-menu.js";
import {
  registerBuiltInTemplates,
  registerTemplate,
  type TemplateDef,
} from "../shared/templates/index.js";
import type { CheckResult, UpdateNotice } from "../shared/update-notice.js";
import { type WindowDisplay, WindowKeySchema, WindowSpecSchema } from "../shared/windows.js";
import {
  DraftError,
  discardUnreadableDraft,
  draftRefusal,
  listDrafts,
  projectFileOf,
  waitingDrafts,
} from "./agent-drafts.js";
import { type AppExportHost, type ExportRenderer, registerAppExport } from "./app-export.js";
import { registerFrameSave } from "./app-frame.js";
import { registerAppImport } from "./app-import.js";
import { type FileIo, REAL_IO } from "./atomic-file.js";
import { setCloseHeld } from "./close-hold.js";
import { applyCodeChange, listCodeFiles, readCodeFile } from "./code-files.js";
import {
  acceptanceHooks,
  discardForCreator,
  draftAcceptanceOf,
  draftKeyOf,
  draftVersionOf,
  previewForCreator,
  reviewAskOf,
  reviewForCreator,
} from "./draft-review.js";
import { findClipSource, openInEditor } from "./editor.js";
import { asWorker, HostDiagnosticsRelay } from "./host-diagnostics.js";
import { IssuedCalls } from "./issued-calls.js";
import { createJobs } from "./jobs.js";
import { listSafeZoneSets, SAFE_ZONES_FILE_MAX, SAFE_ZONES_MAX_DEPTH } from "./library.js";
import { showSafeZonesFolder } from "./library-folder.js";
import { listLocales, loadLocale } from "./locales.js";
import { ownSetupBlock } from "./mcp/projects.js";
import { operationRecord, outsideRecord } from "./operation-record.js";
import type { OutputRun } from "./output-log.js";
import { PageComponentTable } from "./page-component-table.js";
import { readCache, writeCache } from "./project-cache.js";
import { LocalPrefsError, ProjectLocalPrefs } from "./project-local.js";
import { missingRecentFolders, ProjectSession, watchFolder } from "./project-session.js";
import {
  applyProjectBatch,
  forgetProjectBytes,
  type OutsideChange,
  outsideExact,
} from "./project-write.js";
import { PreviewRecovery, type RenderRecovery } from "./render-recovery.js";
import {
  exportSafeZoneSet,
  importSafeZoneSet,
  openSafeZoneSet,
  saveSafeZoneSet,
} from "./safe-zone-files.js";
import {
  addRecent,
  checkPlainJson,
  checkScopedWrite,
  MAX_ID_LENGTH,
  MAX_STATE_PATCH_BYTES,
  PROJECT_PAYLOAD,
  projectPrefProblem,
  type SettingsService,
  STATE_PATCH,
} from "./settings.js";
import {
  DEFAULT_EXPORT_NAME,
  readImportFile,
  SettingsTransfer,
  writeExportFile,
} from "./settings-transfer.js";
import { SnapshotSession, snapshotExpired } from "./snapshot-session.js";
import {
  listSnapshots,
  OpeningComponents,
  ProjectSnapshots,
  snapshotsKeptOf,
} from "./snapshots.js";
import { copyStarterFont, readStarterFonts } from "./starter-font.js";
import { flushBoundMs } from "./store-flush.js";
import { createProject, takenNames } from "./templates/create-project.js";
import { CreatesInFlight } from "./templates/creates-in-flight.js";
import { readNewProjectRequest } from "./templates/request.js";
import { resourceFolder } from "./templates/resource-dir.js";
import { updateReleaseUrl } from "./update-candidate.js";
import type { createUpdateDownload } from "./update-download.js";
import { AsarPathError } from "./way-out.js";
import type { WindowHost } from "./window-host.js";

export interface BridgeServices {
  recovery?: RenderRecovery;
  settings: SettingsService;
  /** The notices from loading settings, handed to the UI one at a time (each a toast). Later
      notices (`queueNotice`) join the same queue. */
  settingsNotices?: readonly Notice[] | undefined;
  /** The UI window, for projects opened by the app itself (launch folder, second launch). */
  getWindow?: () => BrowserWindow | undefined;
  /** The window host (main/window-host.ts): the extra windows the page opens. Without it the
      `windows:*` calls reject. */
  windows?: () => WindowHostCalls | undefined;
  /** Draws the Mac's menu bar (main/app-menu.ts); none on another system. */
  showMenu?: ((menu: SystemMenu) => void) | undefined;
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
  settingsFiles?: JsonFileDialogs | undefined;
  /** This build's version, written into an exported settings file. */
  appVersion?: string | undefined;
  /** The safe-zone library folder. Without it the library is empty and editing is unavailable. */
  safeZonesDir?: string | undefined;
  safeZoneFiles?: JsonFileDialogs | undefined;
  /** The app's job list (imports, exports); a list of its own when left out. */
  jobs?: ReturnType<typeof createJobs> | undefined;
  /** Starts the render host of one export; without it no export starts. */
  exportHost?: (() => Promise<ExportRenderer>) | undefined;
  /** Keeps the computer from sleeping until the answer is called. */
  keepAwake?: (() => () => void) | undefined;
  /** Shows an exported video in the file manager, or plays it (default Electron's `shell`; tests
      replace it). */
  videoFiles?: Pick<AppExportHost, "show" | "play"> | undefined;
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
   * finished. The final settle also waits for snapshots requested by late edits.
   * While it runs, settings writes are
   * refused. Rejects, with the app still running, if anything couldn't be saved; "cancelled",
   * still running, when a launch turned it back (#147). Without it
   * `app:restart` rejects.
   */
  restart?:
    | ((open: {
        project: string | undefined;
        writesDone: (phase: "prepare" | "settle") => Promise<void>;
      }) => Promise<"cancelled" | undefined>)
    | undefined;
  /** The file-I/O seam the project writer uses (the real one, or the slow-disk mode's). */
  io?: FileIo | undefined;
  /** Bound for a project switch on a stalled disk. */
  snapshotWaitMs?: number;
  /** The clock the snapshots are timed by (`snapshots.ts`); `Date.now` when left out. */
  now?: (() => number) | undefined;
  /** The user's Documents folder: New Project's first parent is `<documents>/Kinetic`. */
  documentsDir?: string | undefined;
  /** Where resource templates are read from (`resourceRoot(...)`) and whether that is the
      packaged app's `resources` folder. */
  resourceRoot?: string | undefined;
  packaged?: boolean | undefined;
  /** The update checks (main/update-checks.ts): a check, the verified newer release found last, if
      any, and its download (main/update-download.ts). Without them a check answers "unsupported". */
  updates?:
    | {
        check(): Promise<CheckResult>;
        notice(): UpdateNotice | undefined;
        download: Pick<ReturnType<typeof createUpdateDownload>, "start" | "cancel" | "show">;
      }
    | undefined;
  /** Opens a web page in the browser (default `shell.openExternal`; tests replace it). */
  openExternal?: ((url: string) => Promise<void>) | undefined;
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

/** Main supplies the suggested file name. Null means the user cancelled. */
export interface JsonFileDialogs {
  chooseExport(win: BrowserWindow | undefined, name: string): Promise<string | null>;
  chooseImport(win: BrowserWindow | undefined, name: string): Promise<string | null>;
}

export function systemJsonFileDialogs(folder: string): JsonFileDialogs {
  const filters = [{ name: "JSON", extensions: ["json"] }];
  return {
    async chooseExport(win, name) {
      const options = {
        defaultPath: join(folder, name),
        filters,
        // Linux asks before replacing a file only when told to (Windows and macOS always do)
        properties: ["showOverwriteConfirmation" as const, "createDirectory" as const],
      };
      const r = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    async chooseImport(win, name) {
      const options = {
        defaultPath: join(folder, name),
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
  /** The UI process died. Return the project's name when it had to close. */
  rendererGone(close: boolean): Promise<string | undefined>;
  /**
   * Opens a project the app was asked to open (command line, second launch, last project).
   * Until the page listens, the newest request waits. A failure is sent to the page, which
   * routes it like any failed open; a failed restore stops automatic reopening but keeps the shortcut.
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
  /** Resolves once every snapshot of the open project asked for so far has ended (tests). */
  whenSnapshotsTaken(): Promise<void>;
  /** Finish snapshots and file writes before the shared ending's deadline. */
  finishSnapshots(): Promise<void>;
  dispose(): void;
}

/** The most a published component description may weigh (plain JSON, UTF-8). */
const MAX_COMPONENTS_BYTES = 4 * 1024 * 1024;

const UI_SCALE = coreSetting("kinetic.appearance.uiScale", "number");
const EDITOR = coreSetting("kinetic.editing.editorCommand", "string");

/** A state patch from the page: an object of known fields only (each is checked on write), plain
    JSON of at most 1 MiB. */
export function checkStatePatch(patch: unknown): Partial<AppState> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch))
    throw new Error("state:update expects an object");
  for (const key of Object.keys(patch)) {
    // main alone keeps the extra windows' places (window-host.ts), the update checks' times and
    // where exports go: the page names no path to write to or to clean up
    const own = ["version", "windows", "updateChecks", "exporting", "exportPlaces"].includes(key);
    if (own || !Object.hasOwn(StateSchema.shape, key))
      throw new Error(`state:update: unknown field ${key}`);
  }
  checkPlainJson(patch, MAX_STATE_PATCH_BYTES, "state:update", STATE_PATCH);
  return patch as Partial<AppState>;
}
const CLIPBOARD_MAX = 1024 * 1024;
/** The most the menu bar from the page may weigh (plain JSON, UTF-8): measured before the schema
    walks it. */
const MAX_MENU_BYTES = 1024 * 1024;

/** Registers the handlers. */
export function registerBridgeHandlers(services: BridgeServices): BridgeHandlers {
  // every channel is registered through these, so dispose removes exactly what was registered
  // (a second `ipcMain.handle` of a channel throws); a guard in `bridge-limits.test.ts` keeps it so
  const handled: string[] = [];
  const listened: string[] = [];
  const handle = (channel: string, fn: Parameters<typeof ipcMain.handle>[1]) => {
    ipcMain.handle(channel, fn);
    handled.push(channel);
  };
  const listen = (channel: string, fn: (e: IpcMainEvent, ...args: never[]) => void) => {
    ipcMain.on(channel, fn as (e: IpcMainEvent, ...args: unknown[]) => void);
    listened.push(channel);
  };
  /** Settings and library writes must stop while a restart saves. */
  let restarting = false;
  const refuseWhileRestarting = (call: string) => {
    if (restarting) throw new Error(`${call}: Kinetic is restarting`);
  };
  const fromUi = (e: IpcMainInvokeEvent | IpcMainEvent): boolean =>
    isAppPage(e, services.getWindow?.());
  const requireUi = (e: IpcMainInvokeEvent, call: string) => {
    if (!fromUi(e)) throw new Error(`${call} is only available to the Kinetic window`);
  };

  handle("settings:all", () => services.settings.all());
  const atStart = services.settingsAtStart;
  handle("settings:atStart", () => structuredClone(atStart ?? services.settings.all()));
  // A write may set the editor command, which main later starts: only our own window may write.
  handle("settings:set", (e, scope: unknown, id: unknown, value: unknown) => {
    requireUi(e, "settings:set");
    refuseWhileRestarting("settings:set");
    return services.settings.set(scope, id, value);
  });
  handle("settings:reset", (e, scope: unknown, id: unknown) => {
    requireUi(e, "settings:reset");
    refuseWhileRestarting("settings:reset");
    return services.settings.reset(scope, id);
  });
  // ---- settings import and export (settings-transfer.ts) ----
  // Both write (a file the user picks, and settings.json), so only our own window may call them.
  const transfer = new SettingsTransfer(services.settings, services.appVersion ?? "0.0.0-dev");
  const pickers = services.settingsFiles ?? systemJsonFileDialogs("");
  const winOf = (e: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender) ?? undefined;
  handle("settings:exportTo", async (e) => {
    requireUi(e, "settings:exportTo");
    const path = await pickers.chooseExport(winOf(e), DEFAULT_EXPORT_NAME);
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
  handle("settings:importPlan", async (e) => {
    requireUi(e, "settings:importPlan");
    const path = await pickers.chooseImport(winOf(e), DEFAULT_EXPORT_NAME);
    if (!path) return { cancelled: true };
    const read = await readImportFile(path);
    const r = "problem" in read ? read : transfer.plan(read.text);
    // a file refused for its size or its count is named, as the user picked it
    if (
      "problem" in r &&
      (r.problem.key === "settings.import.tooLarge" || r.problem.key === "settings.import.tooMany")
    )
      return { problem: { ...r.problem, file: basename(path) } };
    return r;
  });
  handle("settings:importApply", async (e, token: unknown) => {
    requireUi(e, "settings:importApply");
    refuseWhileRestarting("settings:importApply");
    const r = await transfer.applyPlan(token);
    if ("problem" in r)
      services.diagnostics?.log("warn", "Settings weren't imported", {
        problem: r.problem.key,
      });
    return r;
  });
  handle("settings:importDrop", (e, token: unknown) => {
    requireUi(e, "settings:importDrop");
    transfer.dropPlan(token);
  });
  handle("settings:restore", async (e, previous: unknown) => {
    requireUi(e, "settings:restore");
    refuseWhileRestarting("settings:restore");
    return await transfer.restore(previous);
  });
  const offChanged = services.settings.onChanged((scope, id) => {
    const wc = uiContents();
    if (wc) wc.send("settings:changed", scope, id);
  });
  handle("state:get", () => services.settings.state.get());
  // The language files: read-only, from the one folder, by a checked code (locales.ts).
  const localesDir = services.localesDir;
  handle("strings:locales", () => (localesDir === undefined ? ["en"] : listLocales(localesDir)));
  handle("strings:load", (_e, code: unknown) =>
    localesDir === undefined || typeof code !== "string" ? null : loadLocale(localesDir, code),
  );
  handle("state:update", (e, patch: unknown) => {
    requireUi(e, "state:update");
    return services.settings.state.update(checkStatePatch(patch));
  });
  const notices: Notice[] = [...(services.settingsNotices ?? [])];
  const queue = (notice: Notice) => {
    if (!notices.some((n) => sameNotice(n, notice))) notices.push(notice);
  };
  handle("settings:notice", () => notices.shift() ?? null);
  // Interface size: zooms the calling page; same range as the interface size setting.
  handle("window:setZoom", (e, factor: unknown) => {
    const ok = schemaOf(UI_SCALE).safeParse(factor);
    if (!ok.success || typeof factor !== "number") {
      throw new Error("window:setZoom expects a number from 0.8 to 2");
    }
    e.sender.setZoomFactor(factor);
    // zoom is per origin: every window's page zooms, so each window's minimum follows (I6)
    services.windows?.()?.setZoom(factor);
  });
  // a question is open in the page: the window's close is held (main/close-hold.ts)
  handle("window:setCloseHeld", (e, held: unknown, unsaved: unknown, question: unknown) => {
    if (typeof held !== "boolean") throw new Error("window:setCloseHeld expects true or false");
    if (
      unsaved !== undefined &&
      (typeof unsaved !== "number" || !Number.isSafeInteger(unsaved) || unsaved < 0)
    )
      throw new Error("window:setCloseHeld: unsaved must be a count");
    if (question !== undefined && typeof question !== "boolean")
      throw new Error("window:setCloseHeld: question must be true or false");
    setCloseHeld(e.sender, held, unsaved ?? 0, question);
  });
  // the main window's: its close event makes this the quit (close-hold.ts)
  handle("window:close", (e) => {
    requireUi(e, "window:close");
    BrowserWindow.fromWebContents(e.sender)?.close();
  });
  handle("window:setFullScreen", (e, on: unknown) => {
    if (typeof on !== "boolean") throw new Error("window:setFullScreen expects true or false");
    BrowserWindow.fromWebContents(e.sender)?.setFullScreen(on);
  });
  handle(
    "window:isFullScreen",
    (e) => BrowserWindow.fromWebContents(e.sender)?.isFullScreen() ?? false,
  );
  handle("window:setTitle", (e, title: unknown) => {
    if (typeof title !== "string") throw new Error("window:setTitle expects a string");
    BrowserWindow.fromWebContents(e.sender)?.setTitle(title.slice(0, 200));
  });
  // the Mac's menu bar (main/app-menu.ts)
  handle("menu:show", (e, menu: unknown) => {
    requireUi(e, "menu:show");
    checkPlainJson(menu, MAX_MENU_BYTES, "menu:show");
    services.showMenu?.(SystemMenuSchema.parse(menu));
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
  handle("windows:prepare", (e, spec: unknown) => {
    const host = hostFor(e, "windows:prepare");
    const ok = WindowSpecSchema.safeParse(spec);
    if (!ok.success) throw new Error("windows:prepare expects a window spec");
    host.prepare(ok.data);
  });
  handle("windows:close", (e, key: unknown) => {
    hostFor(e, "windows:close").close(keyOf(key, "windows:close"));
  });
  handle("windows:closeHeard", (e, key: unknown) => {
    hostFor(e, "windows:closeHeard").closeHeard(keyOf(key, "windows:closeHeard"));
  });
  handle("windows:focus", (e, key: unknown) => {
    hostFor(e, "windows:focus").focus(keyOf(key, "windows:focus"));
  });
  handle("windows:setKeepOnTop", (e, key: unknown, on: unknown) => {
    const host = hostFor(e, "windows:setKeepOnTop");
    const k = keyOf(key, "windows:setKeepOnTop");
    if (typeof on !== "boolean") throw new Error("windows:setKeepOnTop expects true or false");
    host.setKeepOnTop(k, on);
  });
  handle("windows:displays", (e): WindowDisplay[] => hostFor(e, "windows:displays").displays());
  handle("clipboard:writeText", (e, text: unknown) => {
    requireUi(e, "clipboard:writeText");
    if (typeof text !== "string" || text.length > CLIPBOARD_MAX) {
      throw new Error("clipboard:writeText expects text up to 1 MB");
    }
    clipboard.writeText(text);
  });

  // ---- library ----
  // The page can name a library file but never chooses a folder or external path.
  handle("library:safeZones", async (e) => {
    requireUi(e, "library:safeZones");
    return services.safeZonesDir ? listSafeZoneSets(services.safeZonesDir) : [];
  });
  function zoneDirectory(e: IpcMainInvokeEvent, call: string) {
    requireUi(e, call);
    refuseWhileRestarting(call);
    if (!services.safeZonesDir) throw new Error(`${call} is unavailable`);
    return services.safeZonesDir;
  }
  const zoneFileName = "safe-zones.json";
  function zonePickers(e: IpcMainInvokeEvent, call: string) {
    zoneDirectory(e, call);
    if (!services.safeZoneFiles) throw new Error(`${call} is unavailable`);
    return services.safeZoneFiles;
  }
  function checkZoneInput(set: ZoneSet, call: string) {
    if (!set || typeof set !== "object" || Array.isArray(set))
      throw new Error(`${call} expects a set`);
    // Bound shared references before parsing. Allow room for the registry id, absent on disk.
    checkPlainJson(set, 2 * SAFE_ZONES_FILE_MAX, call, {
      maxDepth: SAFE_ZONES_MAX_DEPTH,
      zero: true,
    });
  }
  const zoneWrites = new Set<Promise<unknown>>();
  function trackZoneWrite<T>(write: Promise<T>) {
    zoneWrites.add(write);
    return write.finally(() => zoneWrites.delete(write));
  }
  handle("library:openSafeZoneSet", (e, file: string) =>
    openSafeZoneSet(zoneDirectory(e, "library:openSafeZoneSet"), file),
  );
  handle("library:saveSafeZoneSet", (e, set: ZoneSet, source: SafeZoneSource | null) => {
    const call = "library:saveSafeZoneSet";
    const dir = zoneDirectory(e, call);
    checkZoneInput(set, call);
    return trackZoneWrite(saveSafeZoneSet(dir, set, source));
  });
  handle("library:importSafeZoneSet", async (e) => {
    const call = "library:importSafeZoneSet";
    const path = await zonePickers(e, call).chooseImport(winOf(e), zoneFileName);
    // Recheck the page and restart gate after a native picker, just before file access.
    zoneDirectory(e, call);
    return path ? importSafeZoneSet(path) : null;
  });
  handle("library:exportSafeZoneSet", async (e, set: ZoneSet) => {
    const call = "library:exportSafeZoneSet";
    const dialogs = zonePickers(e, call);
    checkZoneInput(set, call);
    const checked = writeZoneSetFile(set, DEVICES);
    if (!checked.ok) return checked;
    const path = await dialogs.chooseExport(winOf(e), zoneFileName);
    const dir = zoneDirectory(e, call);
    return path ? trackZoneWrite(exportSafeZoneSet(dir, path, set)) : null;
  });
  handle("library:showSafeZonesFolder", async (e): Promise<FolderFailure | null> => {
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
  listen(DIAGNOSTICS_CHANNEL, (e, msg: unknown) => {
    if (fromUi(e)) relay.accept(msg, () => false);
  });
  // The preview worker's events, passed on by the page: always proc "worker", whatever they say.
  listen(DIAGNOSTICS_WORKER_CHANNEL, (e, msg: unknown) => {
    if (fromUi(e)) relay.accept(asWorker(msg), () => false);
  });
  let launchSession: LastSession | undefined = services.lastSession;
  handle("diagnostics:lastSession", (e): LastSession => {
    requireUi(e, "diagnostics:lastSession");
    const s = launchSession ?? { crashed: false };
    launchSession = undefined; // once: a page reload must not bring the dialog back
    return s;
  });
  handle("diagnostics:dismissLastSession", (e) => {
    requireUi(e, "diagnostics:dismissLastSession");
    services.onCrashSeen?.();
  });
  const diag = (call: string): Diagnostics => {
    if (!services.diagnostics) throw new Error(`${call} is not available`);
    return services.diagnostics;
  };
  handle("diagnostics:listReports", (e) => {
    requireUi(e, "diagnostics:listReports");
    return diag("diagnostics:listReports").listReports();
  });
  handle("diagnostics:readReport", async (e, id: unknown) => {
    requireUi(e, "diagnostics:readReport");
    if (typeof id !== "string") throw new Error("diagnostics:readReport expects a report id");
    return redactReport(await diag("diagnostics:readReport").readReport(id));
  });
  handle("diagnostics:copyReport", async (e, id: unknown, opts: unknown) => {
    requireUi(e, "diagnostics:copyReport");
    if (typeof id !== "string") throw new Error("diagnostics:copyReport expects a report id");
    checkCopyOptions(opts); // from the page: nothing, or a plain object of booleans
    clipboard.writeText(
      formatReportForCopy(await diag("diagnostics:copyReport").readReport(id), opts),
    );
  });
  // The Output log of this run, saved for agents and crash reports. The page is untrusted: only
  // a well-formed entry is written, and its long fields are cut.
  handle("output:append", (e, entry: unknown) => {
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
  handle("diagnostics:openFolder", async (e) => {
    requireUi(e, "diagnostics:openFolder");
    const failure = await shell.openPath(diagnosticsDir());
    if (failure) throw new Error("Couldn't open the diagnostics folder");
  });

  // ---- help ----
  // A fixed URL only: the page never chooses what the browser opens.
  handle("help:openSandboxGuide", async (e) => {
    requireUi(e, "help:openSandboxGuide");
    await shell.openExternal(SANDBOX_GUIDE_URL);
  });

  // ---- updates (#27) ----
  // Main checks and makes the address from the tag it verified: the page never chooses it.
  const checkUpdates = (): Promise<CheckResult> =>
    services.updates?.check() ?? Promise.resolve({ kind: "unsupported" });
  handle("updates:notice", () => services.updates?.notice() ?? null);
  handle("updates:check", (e) => {
    requireUi(e, "updates:check");
    return checkUpdates();
  });
  // checked again first: a badge can be a day old, and only a release verified now is opened
  handle("updates:open", async (e) => {
    requireUi(e, "updates:open");
    const result = await checkUpdates();
    if (result.kind === "verified")
      await (services.openExternal ?? shell.openExternal)(updateReleaseUrl(result.tag));
    return result;
  });
  // what the page sends with these is never read: main alone knows the file
  handle("updates:download", (e) => {
    requireUi(e, "updates:download");
    return services.updates?.download.start();
  });
  handle("updates:cancelDownload", (e) => {
    requireUi(e, "updates:cancelDownload");
    services.updates?.download.cancel();
  });
  handle("updates:showDownload", (e) => {
    requireUi(e, "updates:showDownload");
    return services.updates?.download.show();
  });

  // ---- project ----
  let session: ProjectSession | undefined;
  /** The open project's `.kinetic/prefs.json`, loaded when it opens. */
  let local: Promise<ProjectLocalPrefs> | undefined;
  /** `local` once it has loaded, for the synchronous session-end flush. */
  let localNow: ProjectLocalPrefs | undefined;
  /** The open project's latest outside saves, by number (`heard` in an undo's meta). */
  const outsideSaves: { write: number; touched: Touched[] }[] = [];
  /** The open project's snapshots (plan Task 21): one on open, then before writes when due. */
  let snapshots: ProjectSnapshots | undefined;
  // Waits for the writes asked for and every snapshot, the opening copy too. That copy is never
  // cancelled: it may hold the only record of what another program has just changed, and a close,
  // quit or restart may still not go through.
  async function writesDone(active?: ProjectSnapshots) {
    for (;;) {
      const seen = projectWrites;
      const code = codeWrites;
      const drained = () => seen === projectWrites && code === codeWrites;
      await Promise.all([seen, code]);
      // Restart still accepts edits while a backup is finishing.
      if (active) await active.whenIdle();
      if (drained()) return;
    }
  }
  /** Every open's copy, also of a project that then wasn't installed. */
  let openCopies: Promise<void> = Promise.resolve();
  async function finishSnapshots(): Promise<void> {
    await Promise.all([writesDone(snapshots ?? browser?.store), openCopies, ...zoneWrites]);
  }
  /** True once `work` has ended, false at the bound. */
  async function inTime(work: Promise<unknown>): Promise<boolean> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work.then(() => true),
        new Promise<false>((resolve) => {
          timeout = setTimeout(() => resolve(false), services.snapshotWaitMs ?? flushBoundMs(0));
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
  let leaving = 0;
  // Closing and switching must not claim the old folder is free while a write is held.
  // A hung disk keeps that project open for retry. The shared ending has its own bound.
  const stillSaving = "The last save or snapshot is still finishing. Try again.";
  async function releaseSnapshots(mode: "leave" | "restart" = "leave"): Promise<boolean> {
    if (mode === "leave" && !snapshots && !browser) return true;
    if (mode === "leave") leaving++;
    try {
      // a close or switch lets only the open project's folder go: never held up by another's disk
      return await inTime(
        mode === "leave" ? writesDone(snapshots ?? browser?.store) : finishSnapshots(),
      );
    } finally {
      if (mode === "leave") leaving--;
    }
  }
  let browser: SnapshotSession | undefined;
  const crashedFolder = services.lastSession?.crashed
    ? services.lastSession.lastProject
    : undefined;
  /** Project writes run one at a time, each reading the file the last one left. */
  let projectWrites: Promise<unknown> = Promise.resolve();
  /** Code file changes run one at a time too, each on the files the last one left. */
  let codeWrites: Promise<unknown> = Promise.resolve();
  let lastPayload: ProjectPayload | undefined;
  /** The previous page's project writes, including any still finishing when it left. */
  let previousPage: { through?: number } | undefined;
  let listening = false;
  let pending: { dir: string; restore: boolean } | undefined;
  /** Each open takes a number; an open that is no longer the newest when it ends is dropped. */
  let latest = 0;
  /** The open project's component table, as the page's Preview last published it. */
  const components = new PageComponentTable();
  /** The undo calls main answered writes of the open project with: the only internal
      operations the page may run (#205). */
  const issued = new IssuedCalls();

  /**
   * Tells the page of another program's save (plan Task 19): its exact undo's bytes are kept and
   * its undo call becomes one main issued (#205), then the page records one outside entry.
   */
  function publishOutside(c: OutsideChange, wc: WebContents): void {
    // kept by number, so an undo the page asked before it heard of this save never writes over it
    outsideSaves.push({ write: c.write, touched: c.touched });
    if (outsideSaves.length > MAX_OUTSIDE_KEPT) outsideSaves.shift();
    const exact = outsideExact(c);
    issued.remember(c.inverse, exact);
    services.diagnostics?.recordOperation(outsideRecord(c.touched, c.by));
    if (wc.isDestroyed()) return;
    const change: ProjectOutsideChange = {
      write: c.write,
      inverse: c.inverse,
      touched: c.touched,
      exact,
      ...(c.by ? { by: c.by } : {}),
      ...(c.label ? { label: c.label } : {}),
      ...(c.request ? { request: c.request } : {}),
    };
    wc.send("project:outside", change);
  }

  async function openProject(
    dir: string,
    wc: WebContents,
    replaceRecent?: string,
  ): Promise<OpenResult> {
    const mine = ++latest;
    let payload: ProjectPayload | undefined;
    let next: ProjectSession;
    let opened = false;
    const opening = new OpeningComponents();
    /** Outside saves the new session saw before it became the open one: told after its open. */
    const early: OutsideChange[] = [];
    try {
      next = await ProjectSession.open(
        dir,
        (data) => {
          const p = { ...data, sessionId: mine };
          if (!opened) {
            payload = p; // the opening payload: held until this open is known to be the newest
            return;
          }
          // Later payloads are the watcher's (reload, gone): straight to the page.
          if (session !== next || wc.isDestroyed()) return;
          const message = preview?.attach(p, next.latestWrite) ?? p;
          // A page reload gets the last drawable project again, as an open.
          if (message.load) lastPayload = { ...p, changed: [], reason: "open" };
          // Until that queue drains, no write from the new page can have started.
          const through = previousPage && (previousPage.through ?? next.latestWrite);
          wc.send(
            "project:payload",
            through && p.writes === through ? { ...message, previousPageWrite: true } : message,
          );
        },
        {
          ...(services.io ? { io: services.io } : {}),
          opening,
          onOutside: (c) => {
            if (!opened || session !== next) early.push(c);
            else publishOutside(c, wc);
          },
          onDrafts: () => {
            if (session === next) draftsChanged();
          },
        },
      );
    } catch (e) {
      const message = ipcMessage(e);
      if (!isProjectError(e)) return { ok: false, message, dir };
      const { openCause: cause, item } = e instanceof ProjectError ? e : {};
      return {
        ok: false,
        message,
        project: true,
        dir,
        ...(cause ? { cause } : {}),
        ...(item ? { item } : {}),
      };
    }
    if (!payload) return { ok: false, message: "Couldn't open this project", dir };
    const refuseCandidate = (p: ProjectPayload): OpenResult => {
      next.close();
      early.length = 0;
      if (p.reason === "gone")
        return {
          ok: false,
          dir,
          project: true,
          cause: "missing",
          message: "Project folder is missing.",
        };
      const first = p.problems.find((p) => p.severity === "error");
      const where = first?.line !== undefined ? ` (line ${first.line})` : "";
      return {
        ok: false,
        message: `Can't open this project. ${first?.message ?? "Its files have errors."}${where}`,
        project: true,
        dir,
        cause: "errors",
      };
    };
    if (!payload.load) return refuseCandidate(payload);
    // The project-local prefs travel in the open payload, so the page's first frame of the
    // project already has them (the remembered safe-zone set, never None and then the set).
    // Loading never throws; a damaged or unreadable .kinetic/prefs.json is left as it is.
    const loaded = await ProjectLocalPrefs.load(next.dir, services.io ?? {});
    const current = () => mine === latest && !wc.isDestroyed();
    if (!current()) {
      next.close();
      return { ok: true };
    }
    let copyFailed = undefined as Parameters<typeof snapshotFailed> | undefined;
    const snaps: ProjectSnapshots = new ProjectSnapshots(next.dir, {
      ...(services.io ? { io: services.io } : {}),
      ...(services.now ? { now: services.now } : {}),
      kept: () => snapshotsKeptOf(loaded.prefs.values()),
      // a snapshot still running when its project closed says nothing about the open one
      onFailure: (reason, why) => {
        if (snapshots === snaps) snapshotFailed(reason, why);
        else copyFailed = [reason, why]; // told once it is the open project
      },
    });
    // Before the wait for the old project: another program may change this one's components
    // meanwhile. Of the bytes the open read, so a save just after the open is not in it.
    void snaps.take("open", next.openedBytes ?? undefined, opening);
    openCopies = openCopies.then(() => snaps.whenIdle());
    const freed = await releaseSnapshots();
    // Watches start before prefs and the previous project's snapshot have landed.
    // Install the latest good revision as one open, never a stale first payload.
    if (!freed || !current() || !payload.load) {
      const answer: OpenResult = !freed
        ? { ok: false, project: true, dir, cause: "stillSaving", message: stillSaving }
        : current()
          ? refuseCandidate(payload)
          : { ok: true };
      next.close();
      // its outside saves belong to no history: never told, their undo never issued
      early.length = 0;
      await inTime(snaps.whenIdle()); // the folder is let go with no copy under way
      return answer;
    }
    payload = { ...payload, changed: [], reason: "open" };
    opened = true;
    session?.close();
    const importsEnded = imports.end();
    forgetProjectBytes(); // the page's history starts empty for this project
    issued.clear(); // and no undo handed out before belongs to it
    outsideSaves.length = 0;
    session = next;
    previousPage = undefined;
    components.open(next.dir);
    if (loaded.notice) notifyUi(loaded.notice); // one toast
    localNow = loaded.prefs;
    local = Promise.resolve(loaded.prefs);
    // its opening copy is never waited for: the project is open whether or not it can be taken
    snapshots = snaps;
    if (copyFailed) snapshotFailed(...copyFailed);
    browser?.discardPreview();
    browser = new SnapshotSession(next.dir, snaps, next, services.io, preview);
    lastPayload = payload;
    wc.send("project:payload", {
      ...(preview?.attach(payload) ?? payload),
      localPrefs: { ...loaded.prefs.values() },
    });
    draftsChanged();
    for (const c of early.splice(0)) publishOutside(c, wc);
    await inTime(importsEnded); // the old folder is let go with no copy under way
    await services.settings.state
      .update(({ recent }) => ({
        recent: addRecent(recent, next.dir, replaceRecent),
        lastProject: next.dir,
      }))
      .catch((err: unknown) => {
        services.diagnostics?.log("warn", "Could not save the last project", {
          error: String(err),
        });
      });
    return { ok: true };
  }

  /** A snapshot that couldn't be taken: one Output line (and the log); nothing stops. */
  function snapshotFailed(reason: string, why: string): void {
    services.diagnostics?.log("warn", "A snapshot wasn't taken", { why, reason });
    const wc = uiContents();
    if (wc && !wc.isDestroyed())
      wc.send("output:line", {
        level: "warn",
        source: "Project",
        text:
          why === "prune"
            ? `Old snapshots not removed: ${reason}`
            : `Snapshot not taken: ${reason}`,
      });
  }

  const uiContents = (): WebContents | undefined => {
    const win = services.getWindow?.();
    return win && !win.isDestroyed() ? win.webContents : undefined;
  };
  /** The page asks `drafts:waiting` again: another project is open, or its drafts may differ. */
  const draftsChanged = () => uiContents()?.send("drafts:changed");
  const preview =
    services.recovery &&
    new PreviewRecovery(services.recovery, (id, state) =>
      uiContents()?.send("project:renderState", id, state),
    );
  let unwatchRecovery: (() => void) | undefined;
  if (services.recovery && preview) {
    try {
      const watcher = watchFolder(services.recovery.userData, false, (name) =>
        preview.refresh(name),
      );
      watcher.onError(() => watcher.close());
      unwatchRecovery = () => watcher.close();
    } catch {
      // The next project load still picks up another process's crashes.
    }
  }
  handle("project:beginPreview", (e, id: unknown, revision: unknown) => {
    requireUi(e, "project:beginPreview");
    return preview?.beginPreview(id, revision) ?? false;
  });
  listen("project:slowDraw", (e, id: unknown, draw: unknown) => {
    if (fromUi(e)) preview?.slow(id, draw);
  });
  handle("project:retryRender", (e, id: unknown, revision: unknown, clip: unknown) => {
    requireUi(e, "project:retryRender");
    return preview?.retry(id, revision, clip) ?? false;
  });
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
    const opening = openProject(dir, wc);
    // openProject reserves its sequence before the first await. A failed
    // restore must not overwrite a later recent's recovery or saved state.
    const mine = latest;
    const r = await opening;
    if (r.ok || mine !== latest) return;
    // The page routes it like any other failed open (Output, the start screen or the toast).
    if (!wc.isDestroyed()) wc.send("project:error", r);
    if (restore) {
      // Avoid reopening a broken shortcut on every launch, without forgetting it or
      // overwriting a more recent successful open.
      await services.settings.state
        .update(({ lastProject }) => (lastProject === dir ? { lastProject: undefined } : {}))
        .catch((err: unknown) => {
          services.diagnostics?.log("warn", "Could not clear the last project", {
            error: String(err),
          });
        });
    }
  }

  listen("project:listening", (e) => {
    // Reattaching gives the page a new load id. A subframe cannot invalidate an active draw.
    if (preview && !fromUi(e)) return;
    browser?.discardPreview();
    listening = true;
    if (pending) {
      const { dir, restore } = pending;
      pending = undefined;
      void runRequest(dir, restore);
    } else if (session && lastPayload && !e.sender.isDestroyed()) {
      // The page was reloaded: it starts empty, so it gets the open project again, with its
      // project-local prefs as they are now. Keep the cached read's own version. Replies
      // for writes already queued belong to the old page, even if they land after this open.
      const active = session;
      active.follow(null); // a review open in the old page is gone with it
      void imports.end();
      const boundary: { through?: number } = {};
      previousPage = boundary;
      void projectWrites.then(() => {
        boundary.through = active.latestWrite;
      });
      const reopened = preview?.attach(lastPayload) ?? lastPayload;
      e.sender.send(
        "project:payload",
        localNow ? { ...reopened, localPrefs: { ...localNow.values() } } : reopened,
      );
    }
  });
  // The page's Preview loaded the open project: its components' prop descriptions (or null when
  // they didn't build), for the operations' component table (spec §4.1).
  listen("project:components", (e, dir: unknown, described: unknown, complete: unknown = true) => {
    if (!fromUi(e)) return;
    try {
      if (described !== null) checkPlainJson(described, MAX_COMPONENTS_BYTES, "project:components");
    } catch {
      components.publish(dir, null);
      return;
    }
    components.publish(dir, described, complete === true);
  });
  handle("project:missingRecents", (e) => {
    requireUi(e, "project:missingRecents");
    return missingRecentFolders(services.io ?? REAL_IO, services.settings.state.get().recent);
  });
  handle("project:removeRecent", (e, dir: unknown) => {
    requireUi(e, "project:removeRecent");
    refuseWhileRestarting("project:removeRecent");
    if (typeof dir !== "string") throw new Error("project:removeRecent expects a folder");
    const onStart = !session;
    return services.settings.state.update(
      ({ recent, lastProject }) => ({
        recent: recent.filter((d) => d !== dir),
        ...(onStart && lastProject === dir ? { lastProject: undefined } : {}),
      }),
      { reported: true },
    );
  });
  handle("project:openDialog", async (e, title: unknown) => {
    requireUi(e, "project:openDialog");
    if (services.testHooks && process.env.KINETIC_TEST_OPEN_FOLDER !== undefined)
      return process.env.KINETIC_TEST_OPEN_FOLDER || null;
    const win = BrowserWindow.fromWebContents(e.sender);
    const last = services.settings.state.get().lastProject;
    const options = {
      ...(typeof title === "string" ? { title } : {}),
      properties: ["openDirectory" as const],
      ...(last ? { defaultPath: dirname(last) } : {}),
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  handle("project:open", async (e, dir: unknown, replaceRecent: unknown) => {
    if (replaceRecent !== undefined) {
      requireUi(e, "project:open");
      refuseWhileRestarting("project:open");
      if (typeof replaceRecent !== "string") throw new Error("project:open expects an old folder");
    }
    if (typeof dir !== "string" || dir === "") throw new Error("project:open expects a folder");
    if (!session) {
      browser?.discardPreview();
      browser = undefined;
    }
    const opening = openProject(dir, e.sender, replaceRecent);
    const mine = latest;
    const answer = await opening;
    // Only a failed reopen of the project recorded by main at the crash can
    // authorize recovery. Never take a restore directory from the page.
    if (!answer.ok && !session && mine === latest && dir === crashedFolder && fromUi(e)) {
      const local = await ProjectLocalPrefs.load(dir, services.io ?? {});
      if (!session && mine === latest) {
        const recovery = new ProjectSnapshots(dir, {
          kept: () => snapshotsKeptOf(local.prefs.values()),
          ...(services.io ? { io: services.io } : {}),
        });
        browser = new SnapshotSession(dir, recovery, undefined, services.io, preview);
      }
    }
    return answer;
  });
  // New Project. Main fills its own templates registry (the page fills its own).
  registerBuiltInTemplates();
  handle("project:newDefaults", async (e, parent: unknown) => {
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
    handle("project:testRegisterTemplates", (e, defs: unknown) => {
      requireUi(e, "project:testRegisterTemplates");
      if (!Array.isArray(defs)) throw new Error("project:testRegisterTemplates expects a list");
      for (const def of defs) registerTemplate(def as TemplateDef);
    });
  }
  handle("project:create", async (e, raw: unknown) => {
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
  handle("project:chooseParent", async (e, start: unknown, title: unknown) => {
    requireUi(e, "project:chooseParent");
    if (typeof start !== "string" || start === "") {
      throw new Error("project:chooseParent expects a folder");
    }
    const win = BrowserWindow.fromWebContents(e.sender);
    const options = {
      ...(typeof title === "string" ? { title } : {}),
      defaultPath: start,
      properties: ["openDirectory" as const, "createDirectory" as const],
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  handle("project:close", closeProject);
  async function closeProject() {
    const mine = ++latest;
    if (!(await releaseSnapshots())) throw new ProjectError(stillSaving);
    if (mine !== latest) return null;
    const closed = lastPayload?.sessionId ?? null;
    const old = session;
    old?.close();
    const importsEnded = imports.end();
    browser?.discardPreview();
    preview?.clear();
    forgetProjectBytes(); // no Undo can reach them now
    issued.clear();
    outsideSaves.length = 0;
    session = undefined;
    components.open(undefined);
    local = undefined;
    localNow = undefined;
    snapshots = undefined;
    browser = undefined;
    lastPayload = undefined;
    draftsChanged();
    await services.settings.state.update({ lastProject: undefined }).catch(() => {});
    // a reload under way may hold the folder's files, or its write lock (a move would keep it)
    if (old) await inTime(Promise.all([old.whenRead(), importsEnded]));
    return closed;
  }
  handle("project:revealFolder", async () => {
    if (session) await shell.openPath(session.dir);
  });
  // The block holds this computer's paths: to the clipboard only, never to the page.
  handle("project:copyAiSetup", async (e) => {
    requireUi(e, "project:copyAiSetup");
    if (!session) throw new Error("Open a project first");
    clipboard.writeText(await ownSetupBlock([session.dir]));
  });

  // Opens a project file (project.json or a component) in the editor, at a line.
  handle("project:openInEditor", async (e, file: unknown, line: unknown) => {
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
  handle("project:locateClip", async (e, clip: unknown) => {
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
    return findClipSource(
      session.dir,
      {
        clipId: c.clipId,
        component: c.component,
        kind: c.kind,
      },
      components.file(c.component),
    );
  });

  // An undoable change to project.json (plan Tasks 10 and 18): a batch, all or nothing, one at a
  // time, read fresh each time.
  handle("project:applyBatch", (e, callsArg: unknown, metaArg: unknown) => {
    requireUi(e, "project:applyBatch");
    const calls = batchOf(callsArg);
    const meta = batchMetaOf(metaArg, calls);
    const step = meta.step ?? "change";
    // an agent's draft the creator accepts (#401), checked again under the write lock
    const draft = draftAcceptanceOf((metaArg as { draft?: unknown }).draft);
    // an undo step or an outside edit's document only as main handed it out (#205); checked
    // again in the write's turn, where the count is used up, so the same undo sent twice at once
    // runs once
    const asked = issued.refusal(calls);
    if (asked) throw new Error(`project:applyBatch: ${asked}`);
    // a core project setting's value must pass its own schema, as settings:set checks
    for (const op of calls) {
      const problem = projectPrefProblem(op);
      if (problem !== null) throw new Error(problem);
    }
    // the open the call was asked in, not just its folder: after a close and an open of the same
    // folder the page has a new, empty history, so a change still queued from before would be
    // written where no Undo can take it back (hard rule 3)
    const opened = session;
    const snaps = snapshots;
    // the component table as the change arrives: the page ran it with the table it had when it
    // asked, and its messages come in order, so a table published while this waits its turn is
    // for later changes (review r3 R-m3: one source for the page's run and main's write)
    const table = components.get();
    const run = projectWrites.then(async () => {
      const s = session;
      const sessionId = lastPayload?.sessionId;
      if (leaving || !opened || s !== opened || (meta.relink && sessionId === undefined))
        return { problem: { key: "project.write.noProject" as const } };
      const refusal = issued.refusal(calls);
      if (refusal) throw new Error(`project:applyBatch: ${refusal}`);
      const dir = s.dir;
      // the write itself would follow project.json's link
      const asar =
        draft && (await forDraft(async () => void (await projectFileOf(dir, services.io))));
      if (asar) {
        const { refusal } = asar;
        const problem = { key: "project.write.refused" as const };
        return { problem, reason: refusal.message, refusal };
      }
      // hard rule 3: the undo of this change must pass the same check as this change
      const r = await applyProjectBatch(
        dir,
        calls,
        services.io ?? {},
        projectPrefProblem,
        // bytes to put back verbatim only with the very undo batch main issued them with
        issued.exactFor(calls, meta.exact),
        // the ids the page made, so main writes the clip the page shows
        seededContext(createOperationContext(table), meta.ids ?? []),
        // another program's save it finds is told first; ours is numbered as it is written
        s.writeWatch(),
        // an undo or redo never writes over such a save unasked (the page asks again)
        {
          ...(draft
            ? acceptanceHooks(
                dir,
                draft,
                calls,
                meta.ids ?? [],
                createOperationContext(table),
                async () => ({ values: services.settings.all().user }),
                services.io ?? {},
              )
            : {}),
          step,
          ...(meta.relink && sessionId !== undefined
            ? { relink: { ...meta.relink, sessionId } }
            : {}),
          flip: step !== "change" || meta.retry === true,
          // other programs' saves the page hadn't heard of when it asked: the session's reload
          // may have read them before this write, so its own read finds nothing new
          unheard:
            meta.heard === undefined
              ? []
              : outsideSaves.filter((o) => o.write > (meta.heard ?? 0)).flatMap((o) => o.touched),
          // a snapshot first when one is due (every 10 minutes, before a migration write)
          // never waited for inside the write's lock: the snapshot holds the bytes it is given
          // (a slow copy must not hold up this write or the next)
          ...(snaps
            ? {
                beforeWrite: async (w) => {
                  void snaps.beforeWrite(w);
                },
              }
            : {}),
        },
      );
      if (draft) draftsChanged(); // not left to the watch, as for a discard
      if ("problem" in r) {
        services.diagnostics?.log("warn", "A project change wasn't saved", {
          types: calls.map((c) => c.type),
          reason: r.reason,
          ...(r.code ? { code: r.code } : {}),
        });
        // a disk error's code goes with it: the page keeps the change and Output names the code
        // which call, and the operation's own refusal, go to the page for the agent-facing shape
        return {
          problem: r.problem,
          reason: r.reason,
          ...(r.code ? { code: r.code } : {}),
          ...(r.at ? { at: r.at } : {}),
          ...(r.refusal ? { refusal: r.refusal } : {}),
        };
      }
      // an open (or close) during the write: its undo belongs to no history now (#205), so it is
      // never issued to the project open after it
      const current = session === s;
      // nothing changed, so nothing was written: no number, no record, nothing used up
      if (!r.exact) {
        // the issued calls it ran are used up even so: a no-op's undo is issued in their place
        if (current) {
          issued.spend(calls);
          issued.remember(r.inverse);
        }
        return { inverse: r.inverse, touched: r.touched };
      }
      // the issued calls it ran are used up; its own undo is issued with its bytes' hashes
      if (current) {
        issued.spend(calls);
        issued.remember(r.inverse, r.exact);
      }
      if (current) snaps?.edited();
      const by = meta.authors ? meta.authors.join("+") : meta.by;
      services.diagnostics?.recordOperation(operationRecord(calls, by, step));
      // numbered by the session it was written for (see ProjectPayload.writes)
      return { inverse: r.inverse, touched: r.touched, write: r.write, exact: r.exact };
    });
    projectWrites = run.catch(() => {});
    return run;
  });
  /** Where a resource's folder is, for the starter fonts. */
  const starterFolder = (call: string) => {
    const { resourceRoot } = services;
    if (!resourceRoot) throw new Error(`${call} needs services.resourceRoot`);
    return (resource: string) => resourceFolder(resourceRoot, resource, services.packaged ?? false);
  };
  handle("project:starterFonts", (e) => {
    requireUi(e, "project:starterFonts");
    return readStarterFonts(
      starterFolder("project:starterFonts"),
      services.io ?? REAL_IO,
      (font, error) =>
        services.diagnostics?.log("warn", "A starter font can't be read", { font, error }),
    );
  });
  // in the writes' queue, so closing the project or the app waits for a copy under way
  handle("project:copyStarterFont", (e, owner: unknown, name?: unknown) => {
    requireUi(e, "project:copyStarterFont");
    const folderOf = starterFolder("project:copyStarterFont");
    const font = name === undefined ? STARTER_FONTS[0] : STARTER_FONTS.find((f) => f.name === name);
    if (!font) throw new Error("project:copyStarterFont: Kinetic has no such starter font");
    const run = projectWrites.then(async (): Promise<StarterFontAnswer> => {
      const s = session;
      const open = () => !leaving && session === s && ownsSession(owner);
      if (!s || !open()) return { problem: "closed" };
      const r = await copyStarterFont(s.dir, font, folderOf, services.io ?? REAL_IO, open);
      if ("problem" in r) services.diagnostics?.log("warn", "A starter font wasn't copied", r);
      return r;
    });
    projectWrites = run.catch(() => {});
    return run;
  });
  // ---- importing files (app-import.ts), exporting (app-export.ts, app-frame.ts) ----
  const jobs = services.jobs ?? createJobs();
  const imports = registerAppImport({
    handle,
    listen: (channel, fn) => listen(channel, fn),
    requireUi(e, call) {
      requireUi(e, call);
      refuseWhileRestarting(call);
    },
    fromUi,
    jobs,
    folderOf: (id) => (!leaving && ownsSession(id) ? session?.dir : undefined),
    writesDone: () => projectWrites,
    lookAgain: () => session?.lookAgain(),
    io: services.io,
    testHooks: services.testHooks,
  });
  const exporting: AppExportHost = {
    handle,
    requireUi(e, call) {
      requireUi(e, call);
      if (["exports:start", "frames:save", "frames:replace", "frames:copy"].includes(call))
        refuseWhileRestarting(call);
    },
    page: uiContents,
    jobs,
    folderOf: (id) => (!leaving && ownsSession(id) ? session?.dir : undefined),
    writesDone: () => inTime(writesDone()),
    state: services.settings.state,
    startHost: async () => {
      if (!services.exportHost) throw new Error("an export needs services.exportHost");
      return services.exportHost();
    },
    keepAwake: services.keepAwake ?? (() => () => {}),
    show: services.videoFiles?.show ?? ((file) => shell.showItemInFolder(file)),
    play: services.videoFiles?.play ?? ((file) => shell.openPath(file)),
    log: (message, data) => services.diagnostics?.log("warn", message, data),
    testHooks: services.testHooks,
  };
  registerAppExport(exporting);
  registerFrameSave(exporting);
  // ---- agents' drafts (#401) ----
  // Listed, reviewed and discarded for the creator; accepting one is project:applyBatch with
  // `draft`, so it is one History entry. A draft Kinetic can't use answers its refusal.
  const forDraft = async <T>(run: (dir: string) => Promise<T>) => {
    if (!session) return { refusal: NO_PROJECT_REFUSAL };
    try {
      return await run(session.dir);
    } catch (e) {
      if (e instanceof DraftError) return { refusal: draftRefusal(e.code) };
      if (e instanceof AsarPathError)
        return { refusal: { code: "project.asar", message: e.why, item: e.item } };
      throw e;
    }
  };
  handle("drafts:list", async (e) => {
    requireUi(e, "drafts:list");
    return session ? listDrafts(session.dir, services.io ?? {}) : [];
  });
  handle("drafts:waiting", async (e) => {
    requireUi(e, "drafts:waiting");
    return session ? waitingDrafts(session.dir, services.io ?? {}) : [];
  });
  handle("drafts:review", (e, agent: unknown, id: unknown, revision: unknown, choices: unknown) => {
    requireUi(e, "drafts:review");
    const key = draftKeyOf(agent, id);
    const ask = reviewAskOf(revision, choices);
    const ctx = createOperationContext(components.get());
    return forDraft((dir) =>
      reviewForCreator(dir, key, ask.revision, ask.choices, ctx, services.io ?? {}),
    );
  });
  /** The read of a version's files that runs now: never two of one version. */
  const drawing = new Map<DraftVersion, Promise<void>>();
  handle(
    "drafts:preview",
    (e, agent: unknown, id: unknown, revision: unknown, choices: unknown, version: unknown) => {
      requireUi(e, "drafts:preview");
      const key = draftKeyOf(agent, id);
      const ask = reviewAskOf(revision, choices);
      const shown = draftVersionOf(version);
      const ctx = createOperationContext(components.get());
      return forDraft(async (dir) => {
        const turn = preview?.askDraft(shown);
        // an overtaken read stops at its next step; every asset is in memory for each one that runs
        while (drawing.has(shown)) await drawing.get(shown);
        const reading = previewForCreator(dir, key, ask.revision, ask.choices, ctx, shown, {
          io: services.io ?? {},
          drawing: (doc) => session?.dir === dir && session.follow(doc),
          over: () => turn !== undefined && !preview?.asksDraft(shown, turn),
        });
        const ended = () => void drawing.delete(shown);
        drawing.set(shown, reading.then(ended, ended));
        const p = await reading;
        if (!p) return { superseded: true as const };
        if (!preview || turn === undefined || !p.load) return p;
        const load = preview.prepareDraft(shown, turn, dir, p.load);
        if (load === "crashed") return { ...p, load: null, crashed: true as const };
        return load ? { ...p, load } : { superseded: true as const };
      });
    },
  );
  listen("drafts:endPreview", (e) => {
    if (!fromUi(e)) return;
    preview?.endDrafts();
    session?.follow(null);
  });
  handle("drafts:discard", (e, agent: unknown, id: unknown, revision: unknown) => {
    requireUi(e, "drafts:discard");
    const key = draftKeyOf(agent, id);
    const { revision: seen } = reviewAskOf(revision, []);
    return forDraft(async (dir) => {
      await discardForCreator(dir, key, seen, services.io ?? {});
      draftsChanged();
      return { ok: true as const };
    });
  });
  // by its file name alone, checked in agent-drafts.ts: only a draft file of this project's folder
  handle("drafts:discardUnreadable", (e, file: unknown) => {
    requireUi(e, "drafts:discardUnreadable");
    return forDraft(async (dir) => {
      await discardUnreadableDraft(dir, file, services.io ?? {});
      draftsChanged();
      return { ok: true as const };
    });
  });
  // ---- code files (plan Task 48A) ----
  // The open project's files under components/ only (code-files.ts), for the app's own window;
  // every refusal is a `Refusal` with a `code.*` code, never a throw (a throw: not the window).
  const noProject = { refusal: NO_PROJECT_REFUSAL };
  handle("code:list", async (e) => {
    requireUi(e, "code:list");
    return session ? listCodeFiles(session.dir, services.io ?? REAL_IO) : [];
  });
  handle("code:read", async (e, file: unknown) => {
    requireUi(e, "code:read");
    return session ? readCodeFile(session.dir, file, services.io ?? REAL_IO) : noProject;
  });
  handle("code:apply", (e, change: unknown) => {
    requireUi(e, "code:apply");
    // the open it was asked in, as for project:applyBatch: after a close and an open of the same
    // folder the page's history is new, so a change still queued from before is refused
    const opened = session;
    const run = codeWrites.then(async () => {
      if (leaving || !opened || session !== opened) return noProject;
      const result = await applyCodeChange(opened.dir, change, services.io ?? REAL_IO);
      if (session === opened && !("refusal" in result) && result.touched.length) {
        void snapshots?.afterCodeWrite();
      }
      return result;
    });
    codeWrites = run.catch(() => {});
    return run;
  });
  // ---- app ----
  // "Restart now": project writes already asked for land first, and those that arrive while it
  // saves land before the exit; settings writes are refused meanwhile.
  handle("app:restart", async (e) => {
    requireUi(e, "app:restart");
    if (!services.restart) throw new Error("app:restart is not available");
    restarting = true;
    try {
      return await services.restart({
        project: session?.dir,
        writesDone: async (phase) => {
          if (phase === "prepare") return writesDone();
          if (!(await releaseSnapshots("restart"))) throw new ProjectError(stillSaving);
        },
      });
    } finally {
      restarting = false;
    }
  });
  handle("project:localPrefs", async () => {
    if (!local) return {};
    return { ...(await local).values() };
  });
  handle("project:listSnapshots", async (e) => {
    requireUi(e, "project:listSnapshots");
    const active = browser;
    const list = await active?.store.list();
    return active === browser ? (list ?? []) : [];
  });
  handle("project:previewSnapshot", async (e, name: unknown) => {
    requireUi(e, "project:previewSnapshot");
    const active = browser;
    const result = await active?.preview(name);
    return active === browser && result ? result : snapshotExpired();
  });
  handle("project:beginSnapshot", (e, id: unknown, frame: unknown) => {
    requireUi(e, "project:beginSnapshot");
    return preview?.beginSnapshot(id, frame) ?? false;
  });
  listen("project:endSnapshot", (e, id: unknown) => {
    if (fromUi(e)) preview?.endSnapshot(id);
  });
  handle("project:restoreSnapshot", (e, request: unknown) => {
    requireUi(e, "project:restoreSnapshot");
    refuseWhileRestarting("project:restoreSnapshot");
    const active = browser;
    // Join both queues, then make later writes on either side wait for the entire restore.
    const run = Promise.all([projectWrites, codeWrites]).then(async () => {
      if (leaving || !active || active !== browser) return snapshotExpired();
      return active.restore(request, () => active === browser);
    });
    projectWrites = codeWrites = run.catch(() => {});
    return run;
  });
  handle("project:snapshotCount", async () =>
    session ? (await listSnapshots(session.dir, services.io ?? {})).length : 0,
  );
  // the project's cache folder (Task 39): view data the page makes again at any time
  // Match the last successful open, not latest (a pending or failed open changes latest).
  // Decoding can outlive its project, even when the same folder opens again (#340).
  const ownsSession = (id: unknown) => typeof id === "number" && id === lastPayload?.sessionId;
  handle("project:cacheRead", async (e, name: unknown, owner: unknown) => {
    requireUi(e, "project:cacheRead");
    return session && ownsSession(owner) ? readCache(services.io ?? {}, session.dir, name) : null;
  });
  handle("project:waveformKey", async (e, source: unknown, owner: unknown) => {
    requireUi(e, "project:waveformKey");
    return session && ownsSession(owner) ? session.waveformKey(source) : null;
  });
  handle("project:audioBytes", async (e, id: unknown, owner: unknown) => {
    requireUi(e, "project:audioBytes");
    return session && ownsSession(owner) ? session.audioBytes(id) : null;
  });
  handle(
    "project:soundPiece",
    async (e, source: unknown, position: unknown, length: unknown, owner: unknown) => {
      requireUi(e, "project:soundPiece");
      if (!session || !ownsSession(owner)) return null;
      const piece = await session.soundPiece(source, position, length);
      return ownsSession(owner) ? piece : null;
    },
  );
  handle("project:cacheWrite", async (e, name: unknown, bytes: unknown, owner: unknown) => {
    requireUi(e, "project:cacheWrite");
    if (!(bytes instanceof Uint8Array)) throw new Error("A cache file's bytes are a Uint8Array");
    if (session && ownsSession(owner))
      await writeCache(services.io ?? {}, session.dir, name, bytes);
  });
  handle("project:setLocalPref", async (e, id: unknown, value: unknown, over: unknown) => {
    requireUi(e, "project:setLocalPref");
    refuseWhileRestarting("project:setLocalPref");
    if (!local) throw new Error("Open a project first");
    checkScopedWrite("project-local", id, value === undefined ? undefined : { value });
    if (over !== undefined) checkScopedWrite("project-local", id, { value: over });
    const prefs = await local;
    const changed = new Error("the stored value is another one now");
    try {
      await prefs.set(id as string, value, (found) => {
        if (over !== undefined && !isDeepStrictEqual(found[id as string], over)) throw changed;
      });
    } catch (err) {
      const cause = err instanceof LocalPrefsError ? err.cause : err;
      // as asked: that value stays, and the answer has it
      if (cause === changed) return { ...prefs.values() };
      services.diagnostics?.log("warn", "A project-local setting wasn't saved", {
        id,
        error: String(cause ?? err),
      });
      // the page gets the strings key (`projectWriteProblemOf`), never raw English
      throw new Error(err instanceof LocalPrefsError ? err.key : "project.local.failed");
    }
    // what is stored now: a file read again on this write brings back its other values
    return { ...prefs.values() };
  });

  return {
    async rendererGone(close) {
      listening = false;
      void imports.end(); // the page that asked is gone
      preview?.lost();
      browser?.discardPreview();
      if (!close || !lastPayload) return;
      const name = lastPayload.name;
      if ((await closeProject()) !== null) return name;
    },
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
      else {
        // the page opens it as its own Open does: changes a disk error kept unsaved ask first,
        // never dropped by an open the user didn't see coming (a second launch with a folder)
        const wc = uiContents();
        if (wc && !wc.isDestroyed() && !restore) wc.send("project:openRequested", dir);
        else void runRequest(dir, restore);
      }
    },
    whenSnapshotsTaken: () => snapshots?.whenIdle() ?? Promise.resolve(),
    finishSnapshots,
    dispose() {
      browser?.discardPreview();
      preview?.clear();
      unwatchRecovery?.();
      offChanged();
      offNotice();
      for (const c of handled.splice(0)) ipcMain.removeHandler(c);
      for (const c of listened.splice(0)) ipcMain.removeAllListeners(c);
      relay.endAll();
    },
  };
}

const HASH = /^[0-9a-f]{64}$/;
/** An undo's byte hashes from the page (`ProjectWriteExact`), or undefined when absent; anything
    else is refused. */
/** At most this many calls in one batch, and this many bytes of payloads in all. */
const MAX_BATCH_CALLS = 10_000;
const MAX_BATCH_BYTES = 32 * 1024 * 1024;
/** At most this many ids the page made for one batch. */
const MAX_BATCH_IDS = 10_000;
const BY = CHANGE_BY;

/** The calls of a batch, checked: a non-empty list of `{ type, payload }` with plain JSON. */
function batchOf(v: unknown): OperationCall[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_BATCH_CALLS)
    throw new Error("project:applyBatch expects a list of calls");
  const calls = v.map((c: unknown) => {
    const x = c as { type?: unknown; payload?: unknown } | null;
    if (typeof x?.type !== "string" || x.type.length > MAX_ID_LENGTH)
      throw new Error("project:applyBatch expects calls of { type, payload }");
    return { type: x.type, payload: x.payload ?? null };
  });
  // all payloads together first, measured without writing them out (#78): calls may share one
  // payload, so each alone within the cap says nothing of the batch
  if (
    jsonBytes(
      calls.map((c) => c.payload),
      MAX_BATCH_BYTES,
    ) > MAX_BATCH_BYTES
  )
    throw new Error(`project:applyBatch: the value is over ${MAX_BATCH_BYTES / 1024} KiB`);
  // each payload by the project's rule (#264): an undo main issued may put back a -0 the file held
  for (const c of calls)
    checkPlainJson(c.payload, MAX_BATCH_BYTES, "project:applyBatch", PROJECT_PAYLOAD);
  return calls;
}

function batchMetaOf(v: unknown, calls: readonly OperationCall[]): ProjectBatchMeta {
  const m = v as {
    by?: unknown;
    step?: unknown;
    exact?: unknown;
    ids?: unknown;
    authors?: unknown;
    heard?: unknown;
    retry?: unknown;
    relink?: unknown;
    draft?: unknown;
  } | null;
  if (typeof m?.by !== "string" || !BY.test(m.by))
    throw new Error("project:applyBatch: by must name who made the change");
  if (m.step !== undefined && m.step !== "change" && m.step !== "undo" && m.step !== "redo")
    throw new Error("project:applyBatch: step must be change, undo or redo");
  if (
    m.ids !== undefined &&
    (!Array.isArray(m.ids) ||
      m.ids.length > MAX_BATCH_IDS ||
      m.ids.some((id) => typeof id !== "string" || id.length > MAX_ID_LENGTH))
  )
    throw new Error("project:applyBatch: ids must be a list of ids");
  if (
    m.authors !== undefined &&
    (!Array.isArray(m.authors) ||
      m.authors.length > MAX_AUTHORS ||
      m.authors.some((a) => typeof a !== "string" || !BY.test(a)))
  )
    throw new Error("project:applyBatch: authors must name who made the changes");
  if (
    m.heard !== undefined &&
    (typeof m.heard !== "number" || !Number.isSafeInteger(m.heard) || m.heard < 0)
  )
    throw new Error("project:applyBatch: heard must be a write number");
  if (m.retry !== undefined && typeof m.retry !== "boolean")
    throw new Error("project:applyBatch: retry must be true or false");
  const exact = exactOf(m.exact);
  let relink: ProjectBatchMeta["relink"];
  if (m.relink !== undefined) {
    const { files, choice } = (m.relink ?? {}) as Partial<NonNullable<ProjectBatchMeta["relink"]>>;
    if (
      m.by !== "you" ||
      (m.step ?? "change") !== "change" ||
      m.draft !== undefined ||
      exact ||
      typeof choice?.missing !== "boolean" ||
      typeof choice.version !== "string" ||
      !HASH.test(choice.version) ||
      typeof choice.seal !== "string" ||
      !HASH.test(choice.seal) ||
      !Array.isArray(files) ||
      files.length !== calls.length
    )
      throw new Error("project:applyBatch: relink must name one original file per change");
    checkPlainJson(files, MAX_BATCH_BYTES, "project:applyBatch");
    const originals: Asset[] = [];
    const seen = new Set<string>();
    for (const [i, call] of calls.entries()) {
      const file: unknown = files[i];
      if (
        !isAssetFile(file) ||
        seen.has(file.id) ||
        call.type !== "setAssetPath" ||
        (call.payload as { asset?: unknown } | null)?.asset !== file.id
      )
        throw new Error("project:applyBatch: relink must match the assets being changed");
      seen.add(file.id);
      originals.push({ id: file.id, path: file.path, type: file.type });
    }
    const { missing, version, seal } = choice;
    relink = { files: originals, choice: { missing, version, seal } };
  }
  return {
    by: m.by as ProjectBatchMeta["by"],
    ...(m.step ? { step: m.step } : {}),
    ...(exact ? { exact } : {}),
    ...(m.ids ? { ids: m.ids as string[] } : {}),
    ...(m.authors ? { authors: m.authors as ProjectBatchMeta["by"][] } : {}),
    ...(m.heard !== undefined ? { heard: m.heard as number } : {}),
    ...(m.retry === true ? { retry: true } : {}),
    ...(relink ? { relink } : {}),
  };
}

/** How many outside saves main keeps by number for `heard` (an undo asked further behind than
    this is refused by its own write's read, as before). */
const MAX_OUTSIDE_KEPT = 256;

/** Authors one undo may name (each distinct; there are two tracks of a few kinds). */
const MAX_AUTHORS = 16;

function exactOf(v: unknown): { before: string; after: string } | undefined {
  if (v === undefined || v === null) return undefined;
  const x = v as { before?: unknown; after?: unknown };
  if (
    typeof x.before !== "string" ||
    typeof x.after !== "string" ||
    !HASH.test(x.before) ||
    !HASH.test(x.after)
  )
    throw new Error("project:applyBatch: exact must be two SHA-256 hashes");
  return { before: x.before, after: x.after };
}
