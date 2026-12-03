/**
 * The UI's side of opening projects: asks main to open a folder, feeds each payload into the
 * store, keeps the recent list and the window title in step, and routes failures (see failOpen).
 * Main does the opening (see main/ipc.ts); nothing here touches files.
 */
import { useSyncExternalStore } from "react";
import type { ProjectPayload } from "../shared/bridge.js";
import { ProjectError } from "../shared/project-error.js";
import { reportFailure } from "./command-errors.js";
import { clearHistory, readBeforeLatestWrite } from "./history.js";
import type { ToastTone } from "./look/kit/Toast.js";
import { appendOutput } from "./output/log.js";
import {
  clearProjectValues,
  markProjectOpen,
  setLocalValues,
  setProjectValues,
} from "./settings/registry.js";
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

const fail = (message: string) => useStore.getState().toast(message, "bad");

/** Where on the start screen the user acted: a recent row, or the actions (also used for opens
    that did not start there: the command line, a second launch, the last project, a drop). */
export type StartSlot = "actions" | "recent";

/** A project that failed to open while the start screen was up, shown where the user acted. */
export interface StartFailure {
  message: string;
  slot: StartSlot;
  /** The recent row's folder (slot "recent"). */
  dir?: string;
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
export function useStartFailure(): StartFailure | null {
  return useSyncExternalStore((l) => {
    failureListeners.add(l);
    return () => failureListeners.delete(l);
  }, getStartFailure);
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
  r: { message: string; project?: true },
  slot: StartSlot = "actions",
  dir?: string,
): void {
  if (r.project && useStore.getState().project === null) {
    setStartFailure({ message: r.message, slot, ...(slot === "recent" && dir ? { dir } : {}) });
  }
  reportFailure({ id, title }, r.project ? new ProjectError(r.message) : new Error(r.message));
}

/** A failed open that main started (command line, second launch, last project). */
export function failOpenRequest(r: { message: string; project?: true }): void {
  failOpen("file.open", "Open project", r);
}

/** Opens a project folder. Resolves true when it opened. `slot`: where on the start screen. */
export async function openProjectFolder(
  dir: string,
  slot: StartSlot = "actions",
): Promise<boolean> {
  clearStartFailure();
  try {
    const r = await window.kinetic.project.open(dir);
    if (!r.ok) failOpen("file.open", "Open project", r, slot, dir);
    return r.ok;
  } catch (e) {
    reportFailure({ id: "file.open", title: "Open project" }, e);
    return false;
  } finally {
    void refreshRecent();
  }
}

/** Shows the folder picker, then opens the chosen folder. */
export async function chooseAndOpenProject(): Promise<void> {
  let dir: string | null;
  try {
    dir = await window.kinetic.project.openDialog();
  } catch {
    fail("Couldn't show the folder picker");
    return;
  }
  if (dir) await openProjectFolder(dir);
}

export async function closeProject(): Promise<void> {
  await window.kinetic.project.close();
  clearHistory();
  clearProjectValues();
  useStore.getState().closeProject();
  void refreshRecent();
}

export const titleFor = (name: string | null, hasErrors = false): string =>
  name ? `${name} · Kinetic${hasErrors ? " — errors" : ""}` : "Kinetic";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * The one toast for a reload or a vanished folder: says what changed, or that the broken change
 * is not being shown. Returns null when there is nothing to say.
 */
export function reloadToast(p: ProjectPayload): { text: string; tone?: ToastTone } | null {
  if (p.reason === "open") return null;
  if (p.reason === "gone") {
    return { text: "Project folder is gone · showing the last good version", tone: "bad" };
  }
  if (p.load === null) {
    return { text: "Project has errors · showing the last good version", tone: "bad" };
  }
  const parts: string[] = [];
  if (p.changed.includes("project.json")) parts.push("project.json reloaded");
  const comps = p.changed.filter((c) => c.startsWith("components/")).length;
  if (comps > 0) parts.push(`${plural(comps, "component", "components")} rebuilt`);
  const assets = p.changed.filter((c) => c !== "project.json" && !c.startsWith("components/"));
  if (assets.length > 0) parts.push(`${plural(assets.length, "asset", "assets")} reloaded`);
  return parts.length > 0 ? { text: parts.join(" · ") } : { text: "Project reloaded" };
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

/** Connects the page to main: payloads into the store, failed opens on their route, the title in step. */
export function connectProject(): () => void {
  const { project: bridge, window: win } = window.kinetic;
  const offError = bridge.onError(failOpenRequest);
  const offPayload = bridge.onPayload((p) => {
    // a newly opened project starts with an empty history and its own project-local prefs
    if (p.reason === "open") {
      clearHistory();
      clearProjectValues();
      markProjectOpen();
      void loadLocalPrefs(p.dir);
    }
    // a payload read before the newest write (an Undo the page already shows) has older prefs;
    // the reload main sends after that write brings them
    if (p.prefs && !readBeforeLatestWrite(p.writes)) setProjectValues(p.prefs);
    useStore.getState().applyPayload(p);
    if (p.reason === "open") clearStartFailure();
    // Marks where a project began within this run (clearing the panel doesn't touch the run file).
    if (p.reason === "open")
      appendOutput({ level: "info", source: "Project", text: `Opened ${p.name}` });
    const t = reloadToast(p);
    if (t) useStore.getState().toast(t.text, t.tone);
    void refreshRecent();
  });
  const titleOf = (s: ReturnType<typeof useStore.getState>): string =>
    titleFor(
      s.project?.name ?? null,
      allProblems(s).some((p) => p.severity === "error"),
    );
  let shown = titleOf(useStore.getState());
  void win.setTitle(shown).catch(() => {});
  const offStore = useStore.subscribe((s) => {
    const title = titleOf(s);
    if (title === shown) return;
    shown = title;
    void win.setTitle(title).catch(() => {});
  });
  void refreshRecent();
  return () => {
    offStore();
    offPayload();
    offError();
  };
}
