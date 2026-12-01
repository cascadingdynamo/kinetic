/**
 * The UI's side of opening projects: asks main to open a folder, feeds each payload into the
 * store, keeps the recent list and the window title in step, and reports failures as toasts.
 * Main does the opening (see main/ipc.ts); nothing here touches files.
 */
import { useSyncExternalStore } from "react";
import { useStore } from "./store.js";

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

/** Opens a project folder; a failure becomes a toast. Resolves true when it opened. */
export async function openProjectFolder(dir: string): Promise<boolean> {
  try {
    const r = await window.kinetic.project.open(dir);
    if (!r.ok) fail(r.message);
    return r.ok;
  } catch {
    fail("Couldn't open this project");
    return false;
  } finally {
    void refreshRecent();
  }
}

export async function openExampleProject(): Promise<boolean> {
  try {
    const r = await window.kinetic.project.openExample();
    if (!r.ok) fail(r.message);
    return r.ok;
  } catch {
    fail("Couldn't open the example project");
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

export const titleFor = (name: string | null): string => (name ? `${name} · Kinetic` : "Kinetic");

/** Connects the page to main: payloads into the store, errors into toasts, the title in step. */
export function connectProject(): () => void {
  const { project: bridge, window: win } = window.kinetic;
  const offError = bridge.onError(fail);
  const offPayload = bridge.onPayload((p) => {
    useStore.getState().applyPayload(p);
    void refreshRecent();
  });
  const setTitle = (name: string | null) => {
    void win.setTitle(titleFor(name)).catch(() => {});
  };
  setTitle(useStore.getState().project?.name ?? null);
  let shown = useStore.getState().project?.name ?? null;
  const offStore = useStore.subscribe((s) => {
    const name = s.project?.name ?? null;
    if (name === shown) return;
    shown = name;
    setTitle(name);
  });
  void refreshRecent();
  return () => {
    offStore();
    offPayload();
    offError();
  };
}
