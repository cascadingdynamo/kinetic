/**
 * The window app: what `kinetic` with no arguments (or a project folder) starts. One instance
 * only: a second launch hands its folder to the first and exits (during the first one's ending,
 * it turns the ending back and the app runs on: later-launch.ts). Closing the window quits.
 */

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { quoted, say } from "@kinetic/engine";
import {
  app,
  type BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  powerMonitor,
  powerSaveBlocker,
  screen,
  shell,
} from "electron";
import { diagnosticsDir } from "../diagnostics/index.js";
import type { LastSession } from "../shared/bridge.js";
import { type Notice, restartFailure } from "../shared/notices.js";
import {
  AUTOMATIC_UPDATES_ID,
  coreSetting,
  coreSettings,
  LANGUAGE_ID,
  START_WITH_ID,
} from "../shared/settings/core.js";
import type { CheckResult, UpdateNotice } from "../shared/update-notice.js";
import { jobsToPage } from "./app-import.js";
import { appMenuTemplate, createSystemMenu } from "./app-menu.js";
import { type FileIo, REAL_IO, slowIo, traceIo } from "./atomic-file.js";
import {
  beginSystemQuit,
  closeHeld,
  holdWindowClose,
  keptChanges,
  systemQuitting,
} from "./close-hold.js";
import {
  clearFatalCrash,
  lastSession,
  markCleanExit,
  markFatalCrash,
  markRunning,
} from "./crash-marker.js";
import {
  boundLogFlush,
  type EndRun,
  exitAfterEnd,
  holdQuitForWrites,
  makeEndRun,
  TurnedBackError,
} from "./end-run.js";
import {
  type BridgeHandlers,
  type JsonFileDialogs,
  registerBridgeHandlers,
  systemJsonFileDialogs,
} from "./ipc.js";
import { createJobs } from "./jobs.js";
import { laterLaunches } from "./later-launch.js";
import { reportedAppVersion, slowIoMs } from "./launch-args.js";
import { safeZonesDir } from "./library.js";
import { listLocales, localesDirFor } from "./locales.js";
import { machineFacts } from "./machine-facts.js";
import { type OutputRun, outputLimits, REPORT_OUTPUT_LINES, startOutputRun } from "./output-log.js";
import { endingPage, savePage } from "./page-ending.js";
import { whenPrefsWritten } from "./project-local.js";
import { RenderHost } from "./render-host.js";
import { RenderRecovery, WindowRestarts } from "./render-recovery.js";
import {
  createRestart,
  type LaunchFacts,
  RESTART_EXIT,
  type RelaunchPlan,
  relaunchPlan,
} from "./restart.js";
import { handleSessionEnd } from "./session-end.js";
import { SettingsService, SettingsStores } from "./settings.js";
import { watchSettings } from "./settings-watch.js";
import {
  installSmokeHook,
  readyWhenShellMounts,
  settingsWindowFact,
  smokeExit,
  smokeKeysFromEnv,
} from "./smoke.js";
import { SNAPSHOT_STEPS } from "./snapshots.js";
import { startApp } from "./start.js";
import { projectAtStart } from "./start-project.js";
import { finishQuitWrites, flushBoundMs, hiddenWaitBoundMs, LOG_SLICE_MS } from "./store-flush.js";
import { CreatesInFlight, endingCreates } from "./templates/creates-in-flight.js";
import { resourceRoot } from "./templates/resource-dir.js";
import { sweepStaleBuilds } from "./templates/stale-builds.js";
import { createUiWindow, PARTITION } from "./ui-window.js";
import { createUpdateChecks } from "./update-checks.js";
import { createUpdateDownload } from "./update-download.js";
import {
  createWindowHost,
  type HostWindowLike,
  lockDownNewContents,
  PLACE_DEBOUNCE_MS,
  type WindowHost,
} from "./window-host.js";
import { placeBook, placeOf, trackPlace } from "./window-place.js";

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
  /** Tests on a private display: the extra windows are real (shown) windows, not off-screen
      like the main one (an off-screen extra window has no size in Electron 45: no layout, input
      or pixels). Only with `testHooks`. */
  realExtraWindows?: boolean;
  /** Called with the folder of a later launch (the first instance keeps running). */
  onFolder?: (folder: string) => void;
  /** Tests: language files from this folder instead of the bundle's; needs `testHooks`. */
  localesDir?: string;
  /** Tests: settings and Safe Zones use this file instead of asking. Needs `testHooks`. */
  settingsFile?: string;
  /** Tests: what "Restart now" does after saving, in place of relaunching and exiting (a test
      can't follow a new process); needs `testHooks`. */
  restartSeam?: RestartSeam;
  /** Tests: wraps the stores' file io (a test holds a write at quit with it); needs `testHooks`. */
  ioSeam?: (io: FileIo) => FileIo;
  /** Tests: the hidden wait's base (`TEST_HIDDEN_WAIT_MS`), so a test's quit ends before the test
      runner's timeouts; only the test driver passes it. */
  hiddenWaitBaseMs?: number;
}

/** The two last steps of a restart (main/restart.ts), which tests replace. */
export interface RestartSeam {
  relaunch(plan: RelaunchPlan): void;
  exit(code: number): void;
}

export interface WindowApp {
  window: BrowserWindow;
  /** The extra windows the page opens (window-host.ts, ADR 0016). */
  windows: WindowHost;
  /** How long each file step of the stores waits first (the slow-disk mode; 0 when off). */
  slowIoMs: number;
  /** What the endings so far logged as going wrong (a page that didn't save, a write still
      running at the bound, with the file steps under way): the test driver's failed quit says it. */
  endingNotes(): string[];
  /**
   * The session's one ending sequence (`end-run.ts`): the agents' work stopped, the last writes,
   * the log, the clean-exit mark. Every way out runs it and adds only its exit; a restart takes
   * it from here (`{ strict: true }` throws when a write was still running).
   */
  endRun: EndRun;
  /**
   * `endRun`, then the exit (`exitAfterEnd`), which runs whatever fails before it.
   * `beforeExit` hears whether every settings write landed (false: one was still running at the
   * bound) and any error of the ending, and may hold the exit until it is done (the test driver
   * answers first).
   */
  quit(beforeExit?: (written: boolean, error?: unknown) => Promise<void>): Promise<void>;
}

let currentWindow: BrowserWindow | undefined;

export async function startWindowApp(o: WindowAppOptions = {}): Promise<WindowApp> {
  // The dev wrapper's request (bin/kinetic.mjs) is for this process only: read once, then removed,
  // so nothing this app starts (an editor, a CLI run) inherits it.
  const launchEnv = { ...process.env };
  delete process.env.KINETIC_RESTART_BY_PARENT;
  const diagnostics = startApp({
    proc: "app",
    ...(o.userDataDir ? { userDataDir: o.userDataDir } : {}),
  });
  if (!app.requestSingleInstanceLock({ folder: o.folder ?? null })) {
    // Another instance owns the window; it gets our folder through its second-instance event.
    await diagnostics.flush();
    app.exit(0);
    return await new Promise<never>(() => {});
  }
  // The folder travels as additionalData (resolved by the second launch), not re-parsed from
  // argv, which Electron may extend or reorder with Chromium switches.
  let handlers: BridgeHandlers | undefined;
  // the extra windows; made with the main window, below (the bridge asks for it later)
  let windowHost: WindowHost | undefined;
  // the app's quit is under way past its ending: every window may close (holdQuitForWrites's
  // lettingGo sets it)
  let quitting = false;
  // a launch during the ending turns it back (#147); the ending is made below
  let turnBack: () => void = () => {};
  const later = laterLaunches({
    open: (folder) => {
      if (folder !== undefined) {
        o.onFolder?.(folder);
        handlers?.openFolder(folder);
      }
      const win = currentWindow;
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.focus();
        // a Mac keeps the app in front that was there, unless told that the user asked for this one
        if (process.platform === "darwin" && !o.offscreen && !o.hidden) app.focus({ steal: true });
      }
    },
    turnBack: () => turnBack(),
    lost: (folder) =>
      diagnostics.log("warn", "A launch came as the app was exiting: not opened", {
        withFolder: folder !== undefined,
      }),
    canTurnBack: () => !systemQuitting(),
  });
  app.on("second-instance", (_e, _argv, _cwd, data) => {
    const folder = (data as { folder?: unknown } | null)?.folder;
    later.arrived(typeof folder === "string" ? folder : undefined);
  });
  await app.whenReady();
  // Tests only: a Documents folder of their own, so New Project never touches the real one.
  const testDocuments = process.env.KINETIC_TEST_DOCUMENTS;
  if (o.testHooks === true && testDocuments) app.setPath("documents", testDocuments);
  // None where the app draws its own menu bar; on a Mac, the one the page then fills (app-menu.ts).
  const menu = appMenuTemplate(process.platform);
  Menu.setApplicationMenu(menu && Menu.buildFromTemplate(menu));
  // The languages this build has decide which language settings are valid (main and page alike).
  const localesDir = localesDirFor(dirname(fileURLToPath(import.meta.url)), o);
  // the one file-I/O seam for the settings stores and the project writer; KINETIC_SLOW_IO slows it
  const slowMs = slowIoMs(process.env, app.isPackaged);
  // traced, so an ending that gives up at its bound names the write that held it
  const base = slowMs > 0 ? slowIo(REAL_IO, slowMs) : REAL_IO;
  const traced = traceIo(o.testHooks === true && o.ioSeam ? o.ioSeam(base) : base);
  const io = traced.io;
  const stores = await SettingsStores.load(
    app.getPath("userData"),
    io,
    (message, data) => diagnostics.log("warn", message, data),
    coreSettings(await listLocales(localesDir)),
  );
  const { notices } = stores;
  for (const n of notices) diagnostics.log("warn", "Settings notice", { ...n });
  if (stores.badIds.length > 0)
    diagnostics.log("warn", "Settings with values that can't be used", { ids: stores.badIds });
  const settings = new SettingsService(stores);
  // what the settings that apply after a restart are using in this run (`settings:atStart`)
  const settingsAtStart = settings.all();
  // How the last session ended, read before this one marks itself as running. Only the window app
  // uses the marker; a crash leaves it behind, a normal quit clears it.
  const userData = app.getPath("userData");
  const reports = await diagnostics.listReports().catch(() => []);
  // this session's marker first written here: one that can't be written (a full disk, a profile
  // folder Kinetic can't write to) can't record a clean quit either, so the last session's verdict
  // would come back at every start; the notice below says what is wrong instead
  const read = lastSession(userData, reports);
  const marked = markRunning(userData);
  const previous = marked ? read : { crashed: false };
  const prior: LastSession = previous.crashed
    ? {
        ...previous,
        ...(settings.state.get().lastProject
          ? { lastProject: settings.state.get().lastProject }
          : {}),
      }
    : previous;
  // This run's Output file. Without it Output still works on screen; only the saving is lost.
  let outputRun: OutputRun | undefined;
  try {
    outputRun = startOutputRun(diagnosticsDir(), new Date(), process.pid, outputLimits(settings));
    const run = outputRun;
    diagnostics.setOutputTail(() => run.tail(REPORT_OUTPUT_LINES));
  } catch (e) {
    diagnostics.log("warn", "Could not start the Output run file", { error: String(e) });
  }
  if (!marked || diagnostics.problem !== undefined) {
    const reason = String(diagnostics.problem ?? "the session marker couldn't be written");
    process.stderr.write(`${say`kinetic: this run isn't logged: ${quoted(reason)}`}\n`);
    notices.push({ key: "app.notice.notLogged", reason });
  }
  const stopWatch = watchSettings(userData, () => void settings.refresh());
  // the version the window shows (pinned under the test hooks)
  const appVersion = reportedAppVersion(
    typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-dev",
    process.env,
    o.testHooks === true,
    app.isPackaged,
  );
  // Update checks (#27): they only tell; the page shows the badge, and the user may download the
  // release. Tests give the check's answer and the file instead, in a folder of their own.
  const testCheck = o.testHooks === true ? process.env.KINETIC_TEST_UPDATE_CHECK : undefined;
  const notify = () => settings.value(AUTOMATIC_UPDATES) === "notify";
  let updateNotice: UpdateNotice | undefined;
  const updateDownload = createUpdateDownload({
    check: () => updates.check(),
    folder: () => (o.testHooks ? join(userData, "downloads") : app.getPath("downloads")),
    show: (path) => {
      // tests never open a file manager
      if (!o.testHooks) shell.showItemInFolder(path);
    },
    publish: (notice) => {
      updateNotice = notice;
      const win = currentWindow;
      if (win && !win.isDestroyed()) win.webContents.send("updates:notice", notice ?? null);
    },
    ...(o.testHooks
      ? {
          request: async () =>
            new Response(await readFile(String(process.env.KINETIC_TEST_UPDATE_FILE))),
        }
      : {}),
  });
  const { os, install } = machineFacts();
  const updates = createUpdateChecks(
    { os, install, arch: process.arch, version: appVersion },
    {
      automatic: notify(),
      timing: stores.updateTiming,
      save: (updateChecks) => settings.state.update({ updateChecks }),
      publish: (notice) => updateDownload.offer(notice),
      onOff: () => updateDownload.cancel(),
      ...(testCheck ? { look: async () => JSON.parse(testCheck) as CheckResult } : {}),
    },
  );
  settings.onChanged(() => updates.setAutomatic(notify()));
  app.on("will-quit", () => {
    // a locked settings file is no longer tried; its pending file waits for the next start
    // (the clean-exit mark is endRun's, held in before-quit)
    settings.stop();
    stopWatch();
    updates.stop();
  });
  // everything is saved by now; also reached by a restart, which skips will-quit
  app.on("quit", () => updateDownload.stop());
  // The system asking us to end (logout, shutdown, Ctrl+C) is a normal quit, not a crash. On
  // Windows, logoff and shutdown come as the window's session-end instead (below).
  // Linux and macOS shutdown or logout that arrives as a power event rather than a signal
  powerMonitor.on("shutdown", () => beginSystemQuit());
  for (const sig of ["SIGTERM", "SIGINT"] as const)
    process.on(sig, () => {
      // a question held open would stop the quit, and the system will not wait for an answer
      beginSystemQuit();
      app.quit();
    });
  // "Restart now": the open project becomes the last project, which the next start reopens with
  // the saved layout; everything is written before the relaunch (main/restart.ts)
  let reopen: string | undefined;
  const facts = (): LaunchFacts => ({
    argv: process.argv,
    execPath: process.execPath,
    defaultApp: process.defaultApp === true,
    isPackaged: app.isPackaged,
    env: launchEnv,
    platform: process.platform,
  });
  const plan = (): RelaunchPlan => relaunchPlan(facts());
  const seam: RestartSeam =
    o.testHooks === true && o.restartSeam
      ? o.restartSeam
      : {
          relaunch: (p) => {
            if (p.by === "self") app.relaunch({ execPath: p.execPath, args: p.args });
          },
          exit: (code) => app.exit(code),
        };
  let writesDone: (phase: "prepare" | "settle") => Promise<void> = async () => {};
  /** A quit's ending is under way (it may have joined a restart's): the app is exiting. */
  let quitEnding = false;
  // the one ending (`endRun`, strict) between the prepare and the relaunch: nothing else saves
  const restart = createRestart({
    prepare: async () => {
      // the project writes asked for land first; the open project becomes the last project
      await writesDone("prepare");
      await settings.state.update({ lastProject: reopen, reopenAtStart: true });
      diagnostics.log("info", "Restarting", { by: plan().by });
    },
    endRun: (o) => endRun(o),
    // an edit that arrived during the ending lands before the exit (project.json is written by
    // it); a launch that came meanwhile turns the restart back (#147): the app runs on
    settle: async () => {
      await writesDone("settle");
      if (later.turnedBack()) throw new TurnedBackError();
    },
    relaunch: () => {
      endRun.aboutToExit();
      seam.relaunch(plan());
    },
    exit: () => seam.exit(plan().by === "parent" ? RESTART_EXIT : 0),
    // failed after its ending: the app runs on (unless a quit is ending it anyway)
    resume: () => {
      if (!quitEnding) runOn();
    },
  });
  // New Project creates under way: the ending waits for them briefly, then removes their build
  // folders (templates/creates-in-flight.ts)
  const creates = new CreatesInFlight();
  /** What the slow-disk mode adds to a snapshot (nothing on a real disk): a close and a restart
      wait for one under way. */
  const snapshotMs = SNAPSHOT_STEPS * slowMs;
  const dialogs = jsonFileDialogs(o);
  // imports and exports: whatever outlives a click runs through this list
  const jobs = createJobs(
    jobsToPage(() => {
      const win = currentWindow;
      return win && !win.isDestroyed() ? win.webContents : undefined;
    }),
  );
  handlers = registerBridgeHandlers({
    ...(process.platform === "darwin"
      ? {
          showMenu: createSystemMenu({
            build: (template) => Menu.buildFromTemplate(template),
            set: (m) => Menu.setApplicationMenu(m),
            run: (id) => {
              if (currentWindow && !currentWindow.isDestroyed())
                currentWindow.webContents.send("menu:run", id);
            },
          }),
        }
      : {}),
    creates,
    recovery: new RenderRecovery(userData, diagnostics),
    snapshotWaitMs: flushBoundMs(slowMs) + snapshotMs,
    settings,
    settingsAtStart,
    restart: async (open) => {
      reopen = open.project;
      writesDone = open.writesDone;
      try {
        await restart();
        return undefined;
      } catch (e) {
        // the app runs on: a later normal start follows the setting again
        void settings.state.update({ reopenAtStart: undefined }).catch(() => {});
        // a launch turned it back (#147): nothing failed; the app runs on, the folder opens
        if (e instanceof TurnedBackError) {
          diagnostics.log("info", "Restart: a launch turned it back, so the app keeps running");
          return "cancelled";
        }
        diagnostics.log("warn", "Restart: couldn't save first, so the app keeps running", {
          error: String(e),
        });
        throw e;
      }
    },
    diagnostics,
    outputRun,
    lastSession: prior,
    settingsNotices: notices,
    io,
    getWindow: () => currentWindow,
    windows: () => windowHost,
    onCrashSeen: () => clearFatalCrash(userData),
    localesDir,
    jobs,
    // one of its own: a crash of its process fails the export only
    exportHost: () => RenderHost.start({ diagnostics }),
    keepAwake: () => {
      const id = powerSaveBlocker.start("prevent-app-suspension");
      return () => powerSaveBlocker.stop(id);
    },
    settingsFiles: dialogs,
    safeZoneFiles: dialogs,
    appVersion,
    updates: {
      check: () => updates.check(),
      notice: () => updateNotice,
      download: updateDownload,
    },
    safeZonesDir: safeZonesDir(userData),
    documentsDir: app.getPath("documents"),
    resourceRoot: resourceRoot({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      repoRoot: join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".."),
    }),
    packaged: app.isPackaged,
    // Tests never open a file manager (it could appear on the owner's desktop): the folder is
    // still made, so a test can see it.
    // Nor a browser: the update badge's page is never opened. Nor a video player.
    ...(o.testHooks
      ? {
          openFolder: async () => "",
          openExternal: async () => {},
          videoFiles: { show: () => {}, play: async () => "" },
          testHooks: true,
        }
      : {}),
  });
  const bridge = handlers;
  // build folders a crash left in the folder New Project used last (older than an hour)
  const lastParent = settings.state.get().lastNewProjectParent;
  if (lastParent) {
    void sweepStaleBuilds(lastParent, io, Date.now(), (m) => diagnostics.log("warn", m)).catch(
      () => {},
    );
  }
  settings.onSaveFailed = (e) => {
    diagnostics.log("warn", "Could not save settings", { error: String(e) });
    bridge.notify(SAVE_FAILED);
  };
  // who places windows (a machine fact): on Wayland the compositor does, and a saved x/y is never
  // passed (window-place.ts)
  const placement = machineFacts().windowPlace;
  const displays = () =>
    screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea, bounds: d.bounds }));
  const saved = settings.state.get().window;
  // the main window's x/y is saved on every platform, as the mark that a place was saved at all
  // (its size and maximized are what Wayland keeps)
  const hasSaved = saved.x !== undefined || saved.maximized;
  const placed = hasSaved
    ? placeOf(saved, displays(), screen.getPrimaryDisplay().id, placement)
    : undefined;
  const bounds =
    placed?.width !== undefined && placed.height !== undefined
      ? { ...placed, width: placed.width, height: placed.height }
      : undefined;
  const window = createUiWindow({
    ...(o.offscreen ? { offscreen: true } : {}),
    ...(o.hidden ? { hidden: true } : {}),
    ...(o.testHooks ? { testHooks: true } : {}),
    ...(bounds ? { bounds } : o.size ? { size: o.size } : {}),
    zoom: settings.value(UI_SCALE),
    diagnostics,
  });
  if (bounds?.maximized) window.maximize();
  const smoke = installSmokeHook({
    env: process.env,
    userData,
    sandbox: machineFacts().sandbox === "on",
    // the languages this package has, the one set and what the window shows for the keys the smoke
    // check names: it starts a package set to a shipped language and compares them with its file
    facts: async () => ({
      languages: await listLocales(localesDir),
      language: settings.all().user[LANGUAGE_ID] ?? "en",
      ...((await window.webContents.executeJavaScript(
        `window.kineticSmokeTexts(${JSON.stringify(smokeKeysFromEnv(process.env))})`,
      )) as Record<string, unknown>),
      // a second window works in this package (#120): Settings opens in its own and is drawn
      settingsWindow: await settingsWindowFact({
        open: () => window.webContents.executeJavaScript("window.kineticSmokeSettings()"),
        shown: () => {
          const w = windowHost?.byKey("settings");
          return w !== undefined && !w.isDestroyed() && w.isVisible();
        },
      }),
    }),
    print: (line) => process.stdout.write(`${line}\n`),
    exit: (code) =>
      smokeExit(code, {
        aboutToExit: () => endRun.aboutToExit(),
        end: () => endRun(),
        drain: () => new Promise<void>((resolve) => process.stdout.write("", () => resolve())),
        exit: (c) => app.exit(c),
      }),
  });
  // the remember:"state" windows' places: one map, written whole (two saves in a tick both keep)
  const places = placeBook({
    initial: settings.state.get().windows,
    write: (windows) => {
      void settings.state.update({ windows }).catch((e: unknown) => {
        diagnostics.log("warn", "Could not save a window's place", { error: String(e) });
      });
    },
  });
  // the extra windows: made before the crash recovery, so a dead page's windows go before its reload
  const host = createWindowHost({
    main: () => (window.isDestroyed() ? undefined : (window as unknown as HostWindowLike)),
    partition: PARTITION,
    // under the test harness, as the main window (a child doesn't inherit off-screen)
    ...(o.hidden
      ? { test: { hidden: true } }
      : o.testHooks === true && o.realExtraWindows === true
        ? { test: { largerThanScreen: true } }
        : o.offscreen
          ? { test: { offscreen: true } }
          : {}),
    placement: () => placement,
    displays,
    primaryId: () => screen.getPrimaryDisplay().id,
    displayOf: (r) => screen.getDisplayMatching(r).id,
    savedPlace: (key) => places.get(key),
    savePlace: (key, place) => places.save(key, place),
    quitting: () => quitting,
  });
  windowHost = host;
  // A work area can shrink even while every display stays connected.
  screen.on("display-removed", host.displaysChanged);
  screen.on("display-added", host.displaysChanged);
  screen.on("display-metrics-changed", host.displaysChanged);
  // the zoom main gave the page at start (later changes come through window:setZoom)
  host.setZoom(settings.value(UI_SCALE));
  // every new webContents of the page's session (a window the page opens) is locked down as it
  // is made, before Electron says which window it is (window-host.ts, lockDown)
  lockDownNewContents(app, window.webContents, host);
  // Not did-finish-load: a page can load and still fail to start the UI.
  readyWhenShellMounts(ipcMain, window.webContents, smoke);
  recoverFromRendererCrash(window, userData, diagnostics, handlers, () => host.closeAll());
  // The main window's place: saved 300 ms after it moves (its x/y too, see hasSaved above).
  const saveBounds = trackPlace(window, {
    save: (p) => {
      void settings.state
        .update({ window: { ...p, maximized: p.maximized ?? false } })
        .catch((e: unknown) => {
          diagnostics.log("warn", "Could not save window state", { error: String(e) });
        });
    },
    debounceMs: PLACE_DEBOUNCE_MS,
    placement: "app",
    displayOf: (r) => screen.getDisplayMatching(r).id,
  });
  host.setMainPlace(saveBounds);
  /**
   * The ending's last saves (`endRun`'s second step): the window's bounds, then every settings,
   * state and project-local write queued so far, in flight or folded, all within one bound
   * (`finishQuitWrites`; on a slow disk `flushBoundMs`). True once every write has landed; for a
   * restart (`strict`), also only once nothing is held in memory alone.
   */
  /** What the last ending said went wrong (the test driver reports it with a failed quit). */
  const endingNotes: string[] = [];
  /** The ending a launch turned back (#147): its writes go on in the background of a running
      app, so what they say is no quit's. */
  let endingTurnedBack = false;
  const endingLog = (message: string, data?: Record<string, unknown>) => {
    if (endingTurnedBack) {
      diagnostics.log(
        "warn",
        `${message.replace(/ at quit$/, "")}, after an ending a launch turned back`,
        data,
      );
      return;
    }
    endingNotes.push(data ? `${message} ${JSON.stringify(data)}` : message);
    diagnostics.log("warn", message, data);
  };
  // the ending's one deadline (store-flush.ts): the page's saves and the writes share it
  const endingBoundMs = flushBoundMs(slowMs);
  /** Settings writes failed before the ending began (`saveRest`). */
  let failedBefore = 0;
  const endingWork = endingCreates(creates, io, endingLog);
  const finishWrites = ({
    strict,
    boundMs,
    lateAfterMs,
  }: {
    strict: boolean;
    boundMs: number;
    lateAfterMs?: number;
  }) =>
    finishQuitWrites({
      saveBounds: () => host.saveAllNow(),
      // a create gets its share of the shown bound, not of a quit's hidden wait
      waits: [
        () => settings.whenWritten(),
        whenPrefsWritten,
        bridge.finishSnapshots,
        () => endingWork.writes(lateAfterMs ?? boundMs),
      ],
      log: endingLog,
      boundMs: strict ? boundMs + snapshotMs : boundMs,
      ...(lateAfterMs !== undefined ? { lateAfterMs } : {}),
      strict,
      // what is under way, and the slow steps that came before it (the ending's timeline)
      running: () => ({ now: traced.running(), before: traced.recent() }),
      // a restart loses nothing: what is still waiting is written now, and a file that can't be
      // saved, or holds changes in memory alone, stops it (naming the file)
      saveRest: () => {
        // the page hands its writes over without their answers: one that failed since the
        // ending began would be lost by the restart
        if (settings.failedWrites() > failedBefore)
          throw new Error("A settings write failed during the ending");
        settings.flushOrThrow();
        if (!bridge.flushProjectPrefs())
          throw new Error("Couldn't save the project's .kinetic/prefs.json");
      },
    });
  // every window goes as the ending starts (the page saves hidden); they come back if the app
  // runs on after all
  const duringEnding = {
    hide: () => host.hideAll(),
    // every way the app runs on after an ending began passes here (a restart that failed, a
    // launch that turned it back): the page is told, so it is not ending any more (review I5)
    runOn: () => {
      jobs.resume();
      host.showAll();
      if (!window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send("app:runsOn");
    },
  };
  const runOn = () => {
    creates.reopen();
    markRunning(userData);
    duringEnding.runOn();
    later.runOn();
  };
  const ending = makeEndRun({
    boundMs: endingBoundMs,
    // a quit's writes wait on with the window hidden (#182); a system quit keeps the shown bound
    hiddenBoundMs: () =>
      systemQuitting()
        ? undefined
        : hiddenWaitBoundMs(
            slowMs,
            process.platform,
            o.testHooks === true ? o.hiddenWaitBaseMs : undefined,
          ),
    // first of all: a create that finishes from here on remembers and opens nothing
    hideWindow: endingWork.hideWindow(() => {
      endingTurnedBack = false;
      failedBefore = settings.failedWrites();
      duringEnding.hide();
    }),
    // M3's agent work stops here first; nothing runs yet
    stopAgents: async () => {},
    stopJobs: (boundMs) => jobs.stop(boundMs),
    // the page saves what it holds (its layout autosave, its unanswered settings writes)
    savePage: (boundMs) =>
      savePage(endingPage(window, ipcMain), {
        boundMs,
        log: endingLog,
      }),
    finishWrites,
    flushLog: () => boundLogFlush(() => diagnostics.flush(), { boundMs: LOG_SLICE_MS }),
    markClean: () => markCleanExit(userData),
    // a restart's ending that failed, with no quit joined: the app runs on
    resumed: runOn,
    aboutToExit: () => later.aboutToExit(),
  });
  // a launch during any ending turns it back (#147): the window shows at once, the waits end
  turnBack = () => {
    endingTurnedBack = true;
    // a create that finishes from now on opens its project (not only once the ending is over)
    creates.reopen();
    duringEnding.runOn();
    ending.turnBack();
  };
  const endRun: EndRun = Object.assign(
    (opts?: { strict?: boolean }) => {
      later.ending();
      return ending(opts);
    },
    { turnBack: ending.turnBack, aboutToExit: ending.aboutToExit },
  );
  // the close button is the quit: the ending runs while the page can still save (lettingGo: the
  // quit's own close after the ending passes, the extra windows' closes too)
  holdQuitForWrites(
    app,
    () => {
      quitEnding = true;
      return endRun();
    },
    {
      // a question holding the window's close cancels the quit: then nothing is ended
      closeHeld: () => closeHeld(window),
      // a question opened during the ending: the app runs on, so the session is running again
      resumed: () => {
        quitEnding = false;
        runOn();
      },
      failed: (error) => diagnostics.log("warn", "Could not end the session cleanly", { error }),
      lettingGo: () => {
        quitting = true;
      },
      // a launch turned the ending back: the app runs on, as after a question
      turnedBack: () => later.turnedBack(),
      // The single-instance lock is kept until the process exits: after this, Chromium still
      // runs its whole shutdown on the profile (Local State, Preferences, the GPU and code
      // caches), so a launch let in now would start a second browser on the same profile
      // (on Windows: cache access-denied errors, Preferences overwritten). A launch in these
      // last milliseconds is logged and lost instead (later-launch.ts).
      exiting: () => endRun.aboutToExit(),
    },
  );
  holdWindowClose(window, {
    quitFirst: {
      quitting: () => quitting,
      quit: () => app.quit(),
      // a question held the quit's close: the quit is cancelled, so the next close is a new quit
      cancelled: () => {
        quitting = false;
      },
    },
  });
  // Windows logoff or shutdown sends neither will-quit nor SIGTERM, only this, and Electron ends
  // the process right after it: everything it does is synchronous.
  handleSessionEnd({
    platform: process.platform,
    window,
    markCleanExit: () => markCleanExit(userData),
    flushSettings: () => {
      settings.flushSync(() => {
        const now = saveBounds.now();
        const extra = host.statePlacesNow();
        return {
          ...(now ? { window: { ...now, maximized: now.maximized ?? false } } : {}),
          ...(Object.keys(extra).length > 0 ? { windows: { ...places.all(), ...extra } } : {}),
        };
      });
    },
    flushProjectPrefs: () => handlers.flushProjectPrefs(),
    keptChanges: () => keptChanges(window),
    log: (message, data) => diagnostics.log("warn", message, data),
    flushDiagnostics: () => diagnostics.flushSync(),
  });
  // last, once everything is saved; synchronous too
  window.on("session-end", () => updateDownload.stop());
  currentWindow = window;
  // A restart's mark is for this start only, also when a folder came instead (a launch that took
  // the lock first): left behind, a later plain start would reopen the last project
  const { lastProject, reopenAtStart } = settings.state.get();
  if (reopenAtStart) void settings.state.update({ reopenAtStart: undefined }).catch(() => {});
  if (o.folder) {
    o.onFolder?.(o.folder);
    handlers.openFolder(o.folder);
  } else {
    // No folder asked for: the start screen, or the last project (the setting, or a restart)
    const last = projectAtStart({
      startWith: settings.value(START_WITH),
      ...(lastProject ? { lastProject } : {}),
      crashed: prior.crashed,
      restarting: reopenAtStart === true,
    });
    if (last) handlers.openFolder(last.folder, { restore: last.restore });
  }
  app.on("window-all-closed", () => app.quit());
  await new Promise<void>((resolve) => {
    window.webContents.once("did-finish-load", () => resolve());
    window.webContents.once("did-fail-load", () => resolve());
  });
  return {
    window,
    windows: host,
    slowIoMs: slowMs,
    endingNotes: () => [...endingNotes],
    endRun,
    quit: (beforeExit) => exitAfterEnd({ endRun, beforeExit, exit: (code) => app.exit(code) }),
  };
}

declare const __APP_VERSION__: string | undefined;

/** Settings and Safe Zones use the same JSON pickers. Tests never open a native dialog. */
function jsonFileDialogs(o: WindowAppOptions): JsonFileDialogs {
  if (o.testHooks) {
    const pick = async () => o.settingsFile ?? null;
    return { chooseExport: pick, chooseImport: pick };
  }
  let start = "";
  try {
    start = app.getPath("documents");
  } catch {
    // no Documents folder known: the dialog's own starting folder
  }
  return systemJsonFileDialogs(start);
}

const SAVE_FAILED: Notice = { key: "settings.notice.saveFailed" };
const RESTARTED: Notice = { key: "app.notice.restarted" };

const UI_SCALE = coreSetting("kinetic.appearance.uiScale", "number");
const START_WITH = coreSetting(START_WITH_ID, "enum");
const AUTOMATIC_UPDATES = coreSetting(AUTOMATIC_UPDATES_ID, "enum");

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
  /** Closes the dead page's extra windows (the host's `closeAll`), before the reload. */
  closeWindows: () => void,
): void {
  const restarts = new WindowRestarts();
  win.webContents.on("render-process-gone", (_e, details) => {
    if (details.reason === "clean-exit") return;
    markFatalCrash(userData);
    diagnostics.log("error", "UI window renderer gone", { reason: details.reason });
    if (win.isDestroyed()) return;
    closeWindows();
    const next = restarts.next();
    if (next === "stop") {
      // Even the start screen cannot load. Do not leave a dead window or keep restarting it.
      const { title, message } = restartFailure();
      dialog.showErrorBox(title, message);
      app.quit();
      return;
    }
    void handlers
      .rendererGone(next === "close-project")
      .catch(() => {
        // The normal close may still be waiting for a save. Keep the project and its hold.
        diagnostics.log("error", "Could not close the project after repeated renderer losses");
      })
      .then((project) => {
        if (win.isDestroyed()) return;
        if (project) restarts.projectClosed();
        handlers.queueNotice(project ? { key: "app.notice.crashClosed", project } : RESTARTED);
        win.webContents.reload();
      });
  });
}
