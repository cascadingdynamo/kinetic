/**
 * The UI's side of opening projects: asks main to open a folder, feeds each payload into the
 * store, keeps the recent list and the window title in step, and routes failures (see failOpen).
 * Main does the opening (see main/ipc.ts); nothing here touches files.
 */
import { useSyncExternalStore } from "react";
import type { OpenFailure, ProjectPayload } from "../shared/bridge.js";
import { isProjectError, type OpenCause, ProjectError } from "../shared/project-error.js";
import {
  currentLocale,
  subscribeLocale,
  t,
  type UiText,
  userText,
} from "../shared/strings/index.js";
import type { CreateResult, NewProjectRequest } from "../shared/templates/index.js";
import { reportFailure } from "./command-errors.js";
import { sendDiag } from "./diagnostics.js";
import {
  clearHistory,
  gatePayload,
  gateRenderState,
  recordOutside,
  subscribeHistory,
  unsavedCount,
} from "./history.js";
import type { ToastTone } from "./look/kit/Toast.js";
import { appendOutput } from "./output/log.js";
import {
  clearProjectValues,
  markProjectOpen,
  setLocalValues,
  setProjectValues,
} from "./settings/registry.js";
import { confirmLoseUnsaved } from "./shell/unsaved-ending.js";
import { allProblems, useStore } from "./store.js";

// ---- recent projects (a copy of settings.recent, refreshed after every open or close) ----

let recent: string[] = [];
const listeners = new Set<() => void>();

function setRecent(next: string[]): void {
  if (next.length === recent.length && next.every((d, i) => d === recent[i])) return;
  recent = next;
  for (const l of listeners) l();
}

export function getRecent(): string[] {
  return recent;
}
export function subscribeRecent(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useRecent(): string[] {
  return useSyncExternalStore(subscribeRecent, getRecent);
}
/** A modal supplies its own visible error outlet. The normal shell uses a toast. */
export type ProjectActionError = (message: UiText<"toast">) => void;
const actionToast: ProjectActionError = (message) => useStore.getState().toast(message, "bad");

/** Remove just the shortcut. A failed write keeps the old row and recovery options. */
export async function removeRecent(
  dir: string,
  report: ProjectActionError = actionToast,
): Promise<boolean> {
  try {
    await window.kinetic.project.removeRecent(dir);
    await refreshRecent();
    if (startFailure?.dir === dir) clearStartFailure();
    return true;
  } catch {
    report(t("start.recent.removeFailed"));
    return false;
  }
}

export async function refreshRecent(): Promise<void> {
  try {
    setRecent((await window.kinetic.state.get()).recent);
  } catch {
    // keep the list we have
  }
}

/** The last part of a folder path. */
export function folderName(dir: string): string {
  return dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;
}
/** Everything before the last part of a folder path. */
export function parentPath(dir: string): string {
  const i = Math.max(dir.lastIndexOf("/"), dir.lastIndexOf("\\"));
  return i > 0 ? dir.slice(0, i) : "";
}

// ---- opening ----

/** Where on the start screen the user acted: a recent row, or the actions (also used for opens
    that did not start there: the command line, a second launch, the last project, a drop). */
export type StartSlot = "actions" | "recent";

/** An open failure shown on Start or while recovering a recent entry. */
export interface StartFailure {
  /** What failed and what to do, in the window's language (E16); Output has main's English. */
  text: { what: UiText<"errorWhat">; fix?: UiText<"errorFix"> };
  slot: StartSlot;
  /** The recent row's folder (slot "recent"). */
  dir?: string;
  /** A failed replacement. Keep the old folder for retry and removal. */
  attempted?: string;
}

let startFailure: StartFailure | null = null;
const failureListeners = new Set<() => void>();
function setStartFailure(f: StartFailure | null): void {
  if (f === startFailure) return;
  startFailure = f;
  for (const l of failureListeners) l();
}
export function getStartFailure(): StartFailure | null {
  return startFailure;
}
export function clearStartFailure(): void {
  setStartFailure(null);
}
export function subscribeStartFailure(l: () => void): () => void {
  failureListeners.add(l);
  return () => failureListeners.delete(l);
}
export function useStartFailure(): StartFailure | null {
  useSyncExternalStore(subscribeLocale, currentLocale, currentLocale);
  return useSyncExternalStore(subscribeStartFailure, getStartFailure);
}

/**
 * The one route for a project that would not open, however the open started. The user's own
 * project problems go to Output (the status bar counts them as new); while the start screen is up
 * they also show there, where the user acted. Anything else is an application issue (the
 * internal-error toast).
 */
function failOpen(
  id: string,
  title: string,
  r: Omit<OpenFailure, "ok">,
  slot: StartSlot = "actions",
  dir?: string,
): void {
  const path = r.dir ?? dir;
  if (r.cause === "stillSaving") actionToast(t("project.unsaved.stillSaving"));
  if (r.project && (slot === "recent" || useStore.getState().project === null)) {
    setStartFailure({
      // Resolve the wording at render time. A language switch keeps the path and reason.
      get text() {
        return openFailureText(path, r.cause, r.item);
      },
      slot,
      ...(slot === "recent" && dir
        ? { dir, ...(path && path !== dir ? { attempted: path } : {}) }
        : {}),
    });
  }
  // Keep the summary short. Output's expanded detail includes the full attempted path.
  const detail = path && !r.message.includes(path) ? `${r.message}\n${path}` : r.message;
  reportFailure({ id, title }, r.project ? new ProjectError(detail) : new Error(r.message));
}

/** Full wording shared by the row tooltip and recovery announcement. */
export function failureWords({ text }: StartFailure): string {
  return text.fix === undefined
    ? text.what
    : t("app.error.toast", { what: text.what, fix: text.fix });
}

/** The start screen's words for a project that didn't open (E16): the folder, and what to do. */
export function openFailureText(
  dir: string | undefined,
  cause: OpenCause | undefined,
  item = "",
): StartFailure["text"] {
  const what = t("start.failed.what", { folder: userText(dir ? folderName(dir) : "") });
  switch (cause) {
    case "missing":
      return { what, fix: t("start.failed.missing") };
    case "noProjectJson":
      return { what, fix: t("start.failed.noProjectJson") };
    case "unreadable":
      return { what, fix: t("start.failed.unreadable") };
    case "errors":
      return { what, fix: t("start.failed.errors") };
    case "asar":
      return { what, fix: t("project.asar.fix", { item: userText(item) }) };
    default:
      return { what };
  }
}

/** A failed open that main started (command line, second launch, last project). */
export function failOpenRequest(r: Omit<OpenFailure, "ok">): void {
  failOpen("file.open", t("command.file.open"), r);
}

/** Steps that run before the open project closes for another (or none): true to go on. */
const leaving = new Set<() => Promise<boolean>>();

/**
 * Adds a step that runs before the open project closes (Close Project, opening another, New
 * Project): the Code Editor saves its typing there. A step that answers false keeps the project
 * open. Returns its removal.
 */
export function onProjectLeaving(step: () => Promise<boolean>): () => void {
  leaving.add(step);
  return () => {
    leaving.delete(step);
  };
}

/**
 * The one gate before the open project gives way to another or to none (review 48B I3): every
 * path that changes the project calls it (Close Project, Open, a recent project, a drop, a second
 * launch, the crash dialog's reopen, New Project's Create). It runs the leaving steps in turn,
 * then asks the one "Close without saving changes?" question about what a disk refused (Task 20's,
 * the Code Editor's typing too). True to go on; with no project open there are no steps.
 */
export async function leaveProject(): Promise<boolean> {
  if (useStore.getState().project !== null)
    for (const step of [...leaving]) if (!(await step())) return false;
  return confirmLoseUnsaved("close");
}

/** Freeze editing before the last save, through any discard question and until
    main answers. Overlapping requests release input only after the last one (#345). */
const switches = new Set<() => void>();
let switching = 0;
export const isSwitchingProject = () => switching > 0;
export function subscribeProjectSwitch(fn: () => void): () => void {
  switches.add(fn);
  return () => {
    switches.delete(fn);
  };
}

export async function duringSwitch<T>(fn: () => Promise<T>): Promise<T> {
  switching++;
  try {
    if (switching === 1) for (const notify of [...switches]) notify();
    return await fn();
  } finally {
    switching--;
    if (switching === 0) for (const notify of [...switches]) notify();
  }
}

/** Runs `fn`, a call that opens a project (an open, a create), as one the page asked for: the
    open payload it brings is expected (nothing unsaved is dropped unasked). */
export async function asOpening<T>(fn: () => Promise<T>): Promise<T> {
  opening++;
  try {
    return await fn();
  } finally {
    opening--;
  }
}

/** Opens the page asked for that haven't answered: an open payload meanwhile is expected. */
let opening = 0;

// Main only installs the latest open, and a superseded success also returns ok.
// Ignore late replies in the page too, so they cannot show or dismiss recovery.
let latestOpen = 0;

/** Opens a project folder. Resolves true when it opened. `slot`: where on the start screen. */
export async function openProjectFolder(
  dir: string,
  slot: StartSlot = "actions",
  replaceRecent?: string,
): Promise<boolean> {
  return duringSwitch(async () => {
    if (slot !== "recent") clearStartFailure();
    // opening another project closes this one: the leaving gate saves and asks first
    if (!(await leaveProject())) return false;
    const mine = ++latestOpen;
    try {
      const project = window.kinetic.project;
      const r = await asOpening(() =>
        replaceRecent === undefined ? project.open(dir) : project.open(dir, replaceRecent),
      );
      if (mine !== latestOpen) return false;
      if (!r.ok) failOpen("file.open", t("command.file.open"), r, slot, replaceRecent ?? dir);
      else clearStartFailure();
      return r.ok;
    } catch (e) {
      if (mine === latestOpen) reportFailure({ id: "file.open", title: t("command.file.open") }, e);
      return false;
    } finally {
      void refreshRecent();
    }
  });
}

/** New Project's Create: makes the project and opens it, once the leaving gate let the open
    project go. Null when the user kept it (nothing made). */
export async function createProject(req: NewProjectRequest): Promise<CreateResult | null> {
  return duringSwitch(async () => {
    if (!(await leaveProject())) return null;
    latestOpen++;
    return asOpening(() => window.kinetic.project.create(req));
  });
}

/** Open and Locate use the same picker, validation and unsaved-changes gate. */
export async function chooseAndOpenProject(
  replaceRecent?: string,
  report: ProjectActionError = actionToast,
): Promise<void> {
  let dir: string | null;
  try {
    dir = await window.kinetic.project.openDialog(t("start.title"));
  } catch {
    report(t("project.pickerFailed"));
    return;
  }
  if (dir) await openProjectFolder(dir, replaceRecent ? "recent" : "actions", replaceRecent);
}

export async function closeProject(): Promise<void> {
  return duringSwitch(async () => {
    if (!(await leaveProject())) return;
    latestOpen++;
    const closed = await window.kinetic.project.close().catch((e: unknown) => {
      // main's one expected refusal: it is still saving, and the project stays open
      if (isProjectError(e)) actionToast(t("project.unsaved.stillSaving"));
      throw e;
    });
    // A later open can install a new session or fail while the close answer is in flight.
    if (closed === null || closed !== useStore.getState().project?.sessionId) return;
    clearHistory();
    clearProjectValues();
    useStore.getState().closeProject();
    void refreshRecent();
  });
}

/**
 * The window's title: the project's name and Kinetic's, marked while the project is read-only
 * (a lasting state, as office apps mark a read-only document; it wins, since a newer file isn't
 * checked), has changes a disk error kept unsaved (plan Task 20; the status bar's badge says the
 * same) or has errors.
 */
export const titleFor = (
  name: string | null,
  hasErrors = false,
  readOnly = false,
  unsaved = false,
): string =>
  name === null
    ? t("app.name")
    : readOnly
      ? t("app.window.titleReadOnly", { project: userText(name) })
      : unsaved
        ? t("app.window.titleUnsaved", { project: userText(name) })
        : hasErrors
          ? t("app.window.titleErrors", { project: userText(name) })
          : t("app.window.title", { project: userText(name) });

/**
 * The one toast after a payload: only a failure (the folder is gone, or a broken change is not
 * shown). A reload that worked shows itself, so it gets no toast (copy.md, What goes unsaid): its
 * words go to Output (`reloadLines`). Null when there is nothing to say.
 */
export function reloadToast(p: ProjectPayload): { text: UiText<"toast">; tone?: ToastTone } | null {
  if (p.reason === "gone") return { text: t("project.reload.gone"), tone: "bad" };
  if (p.reason !== "open" && p.load === null)
    return { text: t("project.reload.errors"), tone: "bad" };
  return null;
}

/** Output's lines for a reload that worked (E22): what changed, one line per kind of file. */
export function reloadLines(p: ProjectPayload): string[] {
  if (p.reason !== "reload" || p.load === null) return [];
  const lines: string[] = [];
  if (p.changed.includes("project.json")) lines.push(t("project.reload.json"));
  const comps = p.changed.filter((c) => c.startsWith("components/")).length;
  if (comps > 0) lines.push(t("project.reload.components", { count: comps }));
  const assets = p.changed.filter((c) => c !== "project.json" && !c.startsWith("components/"));
  if (assets.length > 0) lines.push(t("project.reload.assets", { count: assets.length }));
  return lines.length > 0 ? lines : [t("project.reload.same")];
}

/** Reads the open project's `.kinetic/prefs.json` (none: no values). */
async function loadLocalPrefs(dir: string): Promise<void> {
  try {
    const values = await window.kinetic.project.localPrefs();
    // a project opened meanwhile has its own
    if (useStore.getState().project?.dir === dir) setLocalValues(values);
  } catch {
    // the defaults stay in use; a write will say what is wrong
  }
}

// A project.json write can supersede a payload without superseding a change
// to component source. Notify file observers before the JSON history filter.
const reloads = new Set<() => void>();
export function onProjectReload(fn: () => void): () => void {
  reloads.add(fn);
  return () => {
    reloads.delete(fn);
  };
}

/** Connects the page to main: payloads into the store, failed opens on their route, the title in step. */
export function connectProject(): () => void {
  const { project: bridge, window: win } = window.kinetic;
  const offError = bridge.onError(failOpenRequest);
  // a folder the app was asked to open (a second launch): opened as the user's own Open is
  const offRequested = bridge.onOpenRequested?.((dir) => void openProjectFolder(dir)) ?? (() => {});
  const offPayload = bridge.onPayload((p) => {
    // every open goes through the page's own (it asks about unsaved changes first): one it
    // didn't ask for would drop them unasked, so it is logged
    if (p.reason === "open" && opening === 0 && unsavedCount() > 0)
      sendDiag({
        type: "log",
        payload: {
          t: new Date().toISOString(),
          level: "warn",
          proc: "ui",
          msg: "An open the page didn't ask for dropped unsaved project changes",
          data: { count: unsavedCount() },
        },
      });
    // a newly opened project starts with an empty history
    if (p.reason === "open") clearHistory();
    // the payload filter (spec §4.3): a payload read before the newest answered write is dropped,
    // and the changes main hasn't answered yet stay on what it read
    if (p.reason === "reload" && p.dir === useStore.getState().project?.dir) {
      for (const reload of [...reloads]) reload();
    }
    gatePayload(p, show);
  });
  // another program's save: one entry on the others track (plan Task 19)
  const offOutside = bridge.onOutside(recordOutside);
  const offRecovery = bridge.onRenderState?.(gateRenderState);
  function show(p: ProjectPayload): void {
    // ... and its own project-local prefs
    if (p.reason === "open") {
      clearProjectValues();
      // what its restart settings are using: the values it opened with
      markProjectOpen(p.prefs ?? {}, p.localPrefs);
      // main sends them with the open, so the first frame has them (the remembered safe-zone
      // set, never None first); asked for only if a payload came without them
      if (p.localPrefs) setLocalValues(p.localPrefs);
      else void loadLocalPrefs(p.dir);
    }
    if (p.prefs) setProjectValues(p.prefs);
    useStore.getState().applyPayload(p);
    if (p.reason === "open") clearStartFailure();
    // Marks where a project began within this run (clearing the panel doesn't touch the run file).
    if (p.reason === "open")
      appendOutput({ level: "info", source: "Project", text: `Opened ${p.name}` });
    for (const text of reloadLines(p)) appendOutput({ level: "info", source: "Project", text });
    const said = reloadToast(p);
    // a gone folder a failed write already said (its toast is up) is one event: one toast
    const saidByWrite =
      p.reason === "gone" && useStore.getState().toasts.some((x) => x.key === "project.write.gone");
    if (said && !saidByWrite) useStore.getState().toast(said.text, said.tone);
    void refreshRecent();
  }
  const titleOf = (s: ReturnType<typeof useStore.getState>): string =>
    titleFor(
      s.project?.name ?? null,
      allProblems(s).some((p) => p.severity === "error"),
      // the same check as the badge's and the Preview notice's, so the three never disagree
      s.project?.load.readOnly === "newer-version",
      unsavedCount() > 0,
    );
  let shown = titleOf(useStore.getState());
  void win.setTitle(shown).catch(() => {});
  const retitle = () => {
    const title = titleOf(useStore.getState());
    if (title === shown) return;
    shown = title;
    void win.setTitle(title).catch(() => {});
  };
  const offStore = useStore.subscribe(retitle);
  // the unsaved state lives in the history, not the store
  const offHistory = subscribeHistory(retitle);
  void refreshRecent();
  return () => {
    offStore();
    offHistory();
    offPayload();
    offOutside();
    offRecovery?.();
    offError();
    offRequested();
  };
}
