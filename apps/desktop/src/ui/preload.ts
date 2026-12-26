/** Sandboxed preload of the UI window: the only door from the page to the app (`window.kinetic`). */
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  KineticBridge,
  OpenFailure,
  ProjectOutsideChange,
  ProjectPayload,
} from "../shared/bridge.js";
import { DIAGNOSTICS_CHANNEL, DIAGNOSTICS_WORKER_CHANNEL } from "../shared/diagnostics-channel.js";
import type { ExportState } from "../shared/exports.js";
import type { ImportWrite, ShownJob } from "../shared/imports.js";
import { factsFromArgv } from "../shared/machine-facts.js";
import type { Notice } from "../shared/notices.js";
import type { RenderState } from "../shared/render-recovery.js";
import { testHooksFromArgv } from "../shared/test-hooks-arg.js";
import type { UpdateNotice } from "../shared/update-notice.js";
import type { SavedPlace } from "../shared/windows.js";

// The main process passes its version as `--kinetic-version=<x>` (additionalArguments).
const version =
  process.argv
    .find((a) => a.startsWith("--kinetic-version="))
    ?.slice("--kinetic-version=".length) ?? "0.0.0-dev";

const bridge: KineticBridge = {
  app: {
    version,
    testHooks: testHooksFromArgv(process.argv),
    facts: factsFromArgv(process.argv),
    restart: () => ipcRenderer.invoke("app:restart"),
    onEnding(save) {
      const on = (_e: unknown, id: number) => {
        void save().then(
          (saved) => ipcRenderer.send("app:endingSaved", id, saved),
          () => ipcRenderer.send("app:endingSaved", id, false),
        );
      };
      ipcRenderer.on("app:ending", on);
      return () => ipcRenderer.off("app:ending", on);
    },
    onRunsOn(fn) {
      const on = () => fn();
      ipcRenderer.on("app:runsOn", on);
      return () => ipcRenderer.off("app:runsOn", on);
    },
  },
  help: {
    openSandboxGuide: () => ipcRenderer.invoke("help:openSandboxGuide"),
  },
  updates: {
    notice: () => ipcRenderer.invoke("updates:notice"),
    onNotice(cb) {
      const on = (_e: unknown, notice: UpdateNotice | null) => cb(notice);
      ipcRenderer.on("updates:notice", on);
      return () => ipcRenderer.off("updates:notice", on);
    },
    check: () => ipcRenderer.invoke("updates:check"),
    open: () => ipcRenderer.invoke("updates:open"),
    download: () => ipcRenderer.invoke("updates:download"),
    cancelDownload: () => ipcRenderer.invoke("updates:cancelDownload"),
    showDownload: () => ipcRenderer.invoke("updates:showDownload"),
  },
  settings: {
    all: () => ipcRenderer.invoke("settings:all"),
    atStart: () => ipcRenderer.invoke("settings:atStart"),
    set: (scope, id, value) => ipcRenderer.invoke("settings:set", scope, id, value),
    reset: (scope, id) => ipcRenderer.invoke("settings:reset", scope, id),
    onChanged(cb) {
      const on = (_e: unknown, scope: "user" | "machine", id?: string) => cb(scope, id);
      ipcRenderer.on("settings:changed", on);
      return () => ipcRenderer.off("settings:changed", on);
    },
    notice: () => ipcRenderer.invoke("settings:notice"),
    exportTo: () => ipcRenderer.invoke("settings:exportTo"),
    importPlan: () => ipcRenderer.invoke("settings:importPlan"),
    importApply: (token) => ipcRenderer.invoke("settings:importApply", token),
    importDrop: (token) => ipcRenderer.invoke("settings:importDrop", token),
    restore: (previous) => ipcRenderer.invoke("settings:restore", previous),
    onNotice(cb) {
      const on = (_e: unknown, notice: Notice) => cb(notice);
      ipcRenderer.on("app:notice", on);
      return () => ipcRenderer.off("app:notice", on);
    },
  },
  strings: {
    locales: () => ipcRenderer.invoke("strings:locales"),
    load: (code) => ipcRenderer.invoke("strings:load", code),
  },
  state: {
    get: () => ipcRenderer.invoke("state:get"),
    update: (patch) => ipcRenderer.invoke("state:update", patch),
  },
  diagnostics: {
    lastSession: () => ipcRenderer.invoke("diagnostics:lastSession"),
    dismissLastSession: () => ipcRenderer.invoke("diagnostics:dismissLastSession"),
    listReports: () => ipcRenderer.invoke("diagnostics:listReports"),
    readReport: (id) => ipcRenderer.invoke("diagnostics:readReport", id),
    copyReport: (id, opts) => ipcRenderer.invoke("diagnostics:copyReport", id, opts),
    openFolder: () => ipcRenderer.invoke("diagnostics:openFolder"),
    send: (msg) => ipcRenderer.send(DIAGNOSTICS_CHANNEL, msg),
    sendWorker: (msg) => ipcRenderer.send(DIAGNOSTICS_WORKER_CHANNEL, msg),
  },
  output: {
    append: (entry) => ipcRenderer.invoke("output:append", entry),
    onLine(cb) {
      const on = (_e: unknown, line: unknown) => cb(line);
      ipcRenderer.on("output:line", on);
      return () => ipcRenderer.off("output:line", on);
    },
  },
  window: {
    setZoom: (factor) => ipcRenderer.invoke("window:setZoom", factor),
    setFullScreen: (on) => ipcRenderer.invoke("window:setFullScreen", on),
    isFullScreen: () => ipcRenderer.invoke("window:isFullScreen"),
    setTitle: (title) => ipcRenderer.invoke("window:setTitle", title),
    setCloseHeld: (held, unsaved, question) =>
      ipcRenderer.invoke("window:setCloseHeld", held, unsaved, question),
    onCloseBlocked(cb) {
      const on = (_e: unknown, key?: unknown, question?: unknown) =>
        cb(typeof key === "string" ? key : "main", question === true);
      ipcRenderer.on("window:closeBlocked", on);
      return () => ipcRenderer.off("window:closeBlocked", on);
    },
    close: () => ipcRenderer.invoke("window:close"),
  },
  menu: {
    show: (menu) => ipcRenderer.invoke("menu:show", menu),
    onRun(cb) {
      const on = (_e: unknown, id: string) => cb(id);
      ipcRenderer.on("menu:run", on);
      return () => ipcRenderer.off("menu:run", on);
    },
  },
  windows: {
    prepare: (spec) => ipcRenderer.invoke("windows:prepare", spec),
    close: (key) => ipcRenderer.invoke("windows:close", key),
    closeHeard: (key) => ipcRenderer.invoke("windows:closeHeard", key),
    focus: (key) => ipcRenderer.invoke("windows:focus", key),
    setKeepOnTop: (key, on) => ipcRenderer.invoke("windows:setKeepOnTop", key, on),
    displays: () => ipcRenderer.invoke("windows:displays"),
    onCloseRequested(cb) {
      const on = (_e: unknown, key: string) => cb(key);
      ipcRenderer.on("windows:closeRequested", on);
      return () => ipcRenderer.off("windows:closeRequested", on);
    },
    onClosed(cb) {
      const on = (_e: unknown, key: string) => cb(key);
      ipcRenderer.on("windows:closed", on);
      return () => ipcRenderer.off("windows:closed", on);
    },
    onPlaceChanged(cb) {
      const on = (_e: unknown, key: string, place: SavedPlace) => cb(key, place);
      ipcRenderer.on("windows:placeChanged", on);
      return () => ipcRenderer.off("windows:placeChanged", on);
    },
  },
  library: {
    safeZones: () => ipcRenderer.invoke("library:safeZones"),
    openSafeZoneSet: (file) => ipcRenderer.invoke("library:openSafeZoneSet", file),
    saveSafeZoneSet: (set, source) => ipcRenderer.invoke("library:saveSafeZoneSet", set, source),
    importSafeZoneSet: () => ipcRenderer.invoke("library:importSafeZoneSet"),
    exportSafeZoneSet: (set) => ipcRenderer.invoke("library:exportSafeZoneSet", set),
    showSafeZonesFolder: () => ipcRenderer.invoke("library:showSafeZonesFolder"),
  },
  clipboard: {
    writeText: (text) => ipcRenderer.invoke("clipboard:writeText", text),
  },
  imports: {
    choose: (title, relink) => ipcRenderer.invoke("imports:choose", title, relink),
    run: (run, sessionId, from) => ipcRenderer.invoke("imports:run", run, sessionId, from),
    cancel: (job) => ipcRenderer.invoke("imports:cancel", job),
    onWrite(cb) {
      const on = (_e: unknown, write: ImportWrite) => cb(write);
      ipcRenderer.on("imports:write", on);
      return () => ipcRenderer.off("imports:write", on);
    },
    written: (id, made) => ipcRenderer.send("imports:written", id, made),
    onJobs(cb) {
      const on = (_e: unknown, jobs: ShownJob[]) => cb(jobs);
      ipcRenderer.on("imports:jobs", on);
      return () => ipcRenderer.off("imports:jobs", on);
    },
  },
  sound: {
    measure: (sessionId, run) => ipcRenderer.invoke("sound:measure", sessionId, run),
    cancel: (sessionId, run) => ipcRenderer.invoke("sound:cancel", sessionId, run),
    onProgress(cb) {
      const on = (_e: unknown, run: number, done: number, total: number) => cb(run, done, total);
      ipcRenderer.on("sound:progress", on);
      return () => ipcRenderer.off("sound:progress", on);
    },
  },
  exports: {
    place: (sessionId) => ipcRenderer.invoke("exports:place", sessionId),
    chooseFolder: (sessionId, title) =>
      ipcRenderer.invoke("exports:chooseFolder", sessionId, title),
    room: (sessionId, video) => ipcRenderer.invoke("exports:room", sessionId, video),
    start: (ask) => ipcRenderer.invoke("exports:start", ask),
    cancel: (id) => ipcRenderer.invoke("exports:cancel", id),
    show: (id) => ipcRenderer.invoke("exports:show", id),
    play: (id) => ipcRenderer.invoke("exports:play", id),
    state: () => ipcRenderer.invoke("exports:state"),
    onState(cb) {
      const on = (_e: unknown, state: ExportState) => cb(state);
      ipcRenderer.on("exports:state", on);
      return () => ipcRenderer.off("exports:state", on);
    },
  },
  frames: {
    save: (ask) => ipcRenderer.invoke("frames:save", ask),
    replace: (yes) => ipcRenderer.invoke("frames:replace", yes),
    show: (id) => ipcRenderer.invoke("frames:show", id),
    copy: (ask) => ipcRenderer.invoke("frames:copy", ask),
  },
  project: {
    openDialog: (title) => ipcRenderer.invoke("project:openDialog", title),
    open: (dir, replaceRecent) => ipcRenderer.invoke("project:open", dir, replaceRecent),
    missingRecents: () => ipcRenderer.invoke("project:missingRecents"),
    removeRecent: (dir) => ipcRenderer.invoke("project:removeRecent", dir),
    newDefaults: (parent) => ipcRenderer.invoke("project:newDefaults", parent),
    create: (req) => ipcRenderer.invoke("project:create", req),
    chooseParent: (start, title) => ipcRenderer.invoke("project:chooseParent", start, title),
    close: () => ipcRenderer.invoke("project:close"),
    ...(testHooksFromArgv(process.argv)
      ? {
          testRegisterTemplates: (defs: unknown) =>
            ipcRenderer.invoke("project:testRegisterTemplates", defs),
        }
      : {}),
    onPayload(cb) {
      const on = (_e: unknown, p: ProjectPayload) => cb(p);
      ipcRenderer.on("project:payload", on);
      // Tells main the page is listening: a project it queued while loading comes now.
      ipcRenderer.send("project:listening");
      return () => {
        ipcRenderer.off("project:payload", on);
      };
    },
    onOutside(cb) {
      const on = (_e: unknown, c: ProjectOutsideChange) => cb(c);
      ipcRenderer.on("project:outside", on);
      return () => {
        ipcRenderer.off("project:outside", on);
      };
    },
    onError(cb) {
      const on = (_e: unknown, failure: OpenFailure) => cb(failure);
      ipcRenderer.on("project:error", on);
      return () => {
        ipcRenderer.off("project:error", on);
      };
    },
    onOpenRequested(cb) {
      const on = (_e: unknown, dir: unknown) => {
        if (typeof dir === "string") cb(dir);
      };
      ipcRenderer.on("project:openRequested", on);
      return () => {
        ipcRenderer.off("project:openRequested", on);
      };
    },
    revealFolder: () => ipcRenderer.invoke("project:revealFolder"),
    copyAiSetup: () => ipcRenderer.invoke("project:copyAiSetup"),
    openInEditor: (file, line) => ipcRenderer.invoke("project:openInEditor", file, line),
    locateClip: (clip) => ipcRenderer.invoke("project:locateClip", clip),
    // Only the path of a file the user dropped; the page never gets other file access.
    pathForFile: (file) => webUtils.getPathForFile(file),
    applyBatch: (calls, meta) => ipcRenderer.invoke("project:applyBatch", calls, meta),
    starterFonts: () => ipcRenderer.invoke("project:starterFonts"),
    copyStarterFont: (sessionId, font) =>
      ipcRenderer.invoke("project:copyStarterFont", sessionId, font),
    publishComponents: (dir, components, complete) =>
      ipcRenderer.send("project:components", dir, components, complete),
    beginPreview: (id, revision) => ipcRenderer.invoke("project:beginPreview", id, revision),
    slowDraw: (id, draw) => ipcRenderer.send("project:slowDraw", id, draw),
    retryRender: (id, revision, clip) =>
      ipcRenderer.invoke("project:retryRender", id, revision, clip),
    onRenderState(cb) {
      const on = (_e: unknown, id: number, state: RenderState | undefined) => cb(id, state);
      ipcRenderer.on("project:renderState", on);
      return () => ipcRenderer.off("project:renderState", on);
    },
    localPrefs: () => ipcRenderer.invoke("project:localPrefs"),
    snapshotCount: () => ipcRenderer.invoke("project:snapshotCount"),
    listSnapshots: () => ipcRenderer.invoke("project:listSnapshots"),
    drafts: () => ipcRenderer.invoke("drafts:list"),
    waitingDrafts: () => ipcRenderer.invoke("drafts:waiting"),
    onDrafts(cb) {
      const on = () => cb();
      ipcRenderer.on("drafts:changed", on);
      return () => ipcRenderer.off("drafts:changed", on);
    },
    reviewDraft: (agent, id, revision, choices) =>
      ipcRenderer.invoke("drafts:review", agent, id, revision, choices),
    previewDraft: (agent, id, revision, choices, version) =>
      ipcRenderer.invoke("drafts:preview", agent, id, revision, choices, version),
    endDraftPreview: () => ipcRenderer.send("drafts:endPreview"),
    discardDraft: (agent, id, revision) =>
      ipcRenderer.invoke("drafts:discard", agent, id, revision),
    discardUnreadableDraft: (file) => ipcRenderer.invoke("drafts:discardUnreadable", file),
    previewSnapshot: (name) => ipcRenderer.invoke("project:previewSnapshot", name),
    beginSnapshot: (id, frame) => ipcRenderer.invoke("project:beginSnapshot", id, frame),
    endSnapshot: (id) => ipcRenderer.send("project:endSnapshot", id),
    restoreSnapshot: (request) => ipcRenderer.invoke("project:restoreSnapshot", request),

    waveformKey: (source, owner) => ipcRenderer.invoke("project:waveformKey", source, owner),
    audioBytes: (id, owner) => ipcRenderer.invoke("project:audioBytes", id, owner),
    soundPiece: (source, position, length, owner) =>
      ipcRenderer.invoke("project:soundPiece", source, position, length, owner),
    cacheRead: (name, owner) => ipcRenderer.invoke("project:cacheRead", name, owner),
    cacheWrite: (name, bytes, owner) =>
      ipcRenderer.invoke("project:cacheWrite", name, bytes, owner),
    setLocalPref: (id, value, over) => ipcRenderer.invoke("project:setLocalPref", id, value, over),
  },
  code: {
    list: () => ipcRenderer.invoke("code:list"),
    read: (file) => ipcRenderer.invoke("code:read", file),
    apply: (change) => ipcRenderer.invoke("code:apply", change),
  },
};
contextBridge.exposeInMainWorld("kinetic", bridge);

// Whether a drag that began in this page may still be under way: what it carries is the page's own
// choice, a file dropped here earlier included, so its drop is no drop from outside. `dragend` goes
// to the element it began on, which may have left the page. A drag the page calls off as it begins
// has none: the button's release or next press, which no drag under way lets through, ends it.
let ownDrag = false;
const ownDragOver = (e: Event) => {
  if (e.isTrusted) ownDrag = false;
};
const ownDragBegins = (e: Event) => {
  if (!e.isTrusted) return;
  ownDrag = true;
  e.target?.addEventListener("dragend", ownDragOver, { once: true });
};
window.addEventListener("dragstart", ownDragBegins, true);
for (const type of ["dragend", "pointerup", "pointerdown"])
  window.addEventListener(type, ownDragOver, true);

// Main imports only what was chosen or dropped (main/app-import.ts), so a drop's paths come from
// here and not from the page. Heard before any listener of the page; `isTrusted` is false for a
// drop that a script made, and a file made in the page has no path.
window.addEventListener(
  "drop",
  (e) => {
    if (!e.isTrusted) return;
    const dropped = Array.from(e.dataTransfer?.files ?? []);
    if (ownDrag && dropped.length > 0) {
      // nor may the page open it as a folder, or the window go to it
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const paths = dropped.map((f) => webUtils.getPathForFile(f));
    const files = paths.filter((path) => path !== "");
    if (files.length === 0) return;
    ipcRenderer.send("imports:dropped", files);
    // over once the page's own listeners have run
    setTimeout(() => ipcRenderer.send("imports:dropped", []), 0);
  },
  true,
);
