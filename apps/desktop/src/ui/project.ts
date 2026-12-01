/**
 * The UI's side of opening projects: asks main to open a folder, feeds each payload into the
 * store, keeps the recent list and the window title in step, and reports failures as toasts.
 * Main does the opening (see main/ipc.ts); nothing here touches files.
 */
import { useSyncExternalStore } from "react";
import type { ProjectPayload } from "../shared/bridge.js";
import { ProjectError } from "../shared/project-error.js";
import { reportFailure } from "./command-errors.js";
import type { ToastTone } from "./look/kit/Toast.js";
import { appendOutput } from "./output/log.js";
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
    setRecent((await window.kinetic.settings.get()).recent);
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

/**
 * A project that would not open. The user's own project problems go to Output (the status bar
 * says "1 new error"); anything else is an application issue.
 */
function failOpen(id: string, title: string, r: { message: string; project?: true }): void {
  reportFailure({ id, title }, r.project ? new ProjectError(r.message) : new Error(r.message));
}

/** Opens a project folder; a failure becomes a toast. Resolves true when it opened. */
export async function openProjectFolder(dir: string): Promise<boolean> {
  try {
    const r = await window.kinetic.project.open(dir);
    if (!r.ok) failOpen("file.open", "Open project", r);
    return r.ok;
  } catch (e) {
    reportFailure({ id: "file.open", title: "Open project" }, e);
    return false;
  } finally {
    void refreshRecent();
  }
}

export async function openExampleProject(): Promise<boolean> {
  try {
    const r = await window.kinetic.project.openExample();
    if (!r.ok) failOpen("file.openExample", "Open example project", r);
    return r.ok;
  } catch (e) {
    reportFailure({ id: "file.openExample", title: "Open example project" }, e);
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
  useStore.getState().closeProject();
  void refreshRecent();
}

export const titleFor = (name: string | null, hasErrors = false): string =>
  name ? `${name} · Kinetic${hasErrors ? " — problems" : ""}` : "Kinetic";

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

/** Connects the page to main: payloads into the store, errors into toasts, the title in step. */
export function connectProject(): () => void {
  const { project: bridge, window: win } = window.kinetic;
  const offError = bridge.onError(fail);
  const offPayload = bridge.onPayload((p) => {
    useStore.getState().applyPayload(p);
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
