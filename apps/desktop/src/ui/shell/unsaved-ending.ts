/**
 * Quitting or closing with unsaved changes (plan Task 20): changes a disk error kept on screen
 * (history.ts, `unsavedCount`) are never dropped silently. While any are unsaved the window's
 * close is held (main's close guard, as for an open question: close-hold.ts), and a held close
 * asks "Quit without saving changes?"; Close Project and opening another project ask "Close
 * without saving changes?" (`confirmLoseUnsaved`). The danger answer drops them
 * (`discardUnsaved`) and goes on; Cancel keeps everything, and Retry Save is still there. A quit
 * the system asks for (logout, shutdown, Ctrl+C) is never held: the ending tries once more to save
 * them (`saveUnsavedForEnding`) and logs what it couldn't.
 *
 * Other things whose saves a disk refused join the same count and the same one question
 * (`registerUnsavedSource`): the Code Editor's typing (plan Task 48). Each names its files so the
 * question can (`files`), and lets go of them when the user chose to go on without (`discard`).
 */
import { t, userText } from "../../shared/strings/index.js";
import { changesAnswered, discardUnsaved, subscribeHistory, unsavedCount } from "../history.js";
import { closeHeld } from "../look/kit/close-guard.js";
import { confirm } from "../look/kit/confirm.js";
import { mainWindow } from "../look/kit/host-window.js";
import { useStore } from "../store.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { requestCloseWindow } from "../windows/index.js";

/** Something besides the project's changes that a refused save holds (the Code Editor's typing). */
export interface UnsavedSource {
  /** The files whose changes a refused save holds (empty: none). */
  files(): readonly string[];
  /** Finish pending saves before deciding whether the quit needs a question. */
  flush?(): Promise<void>;
  subscribe(fn: () => void): () => void;
  /** Release the hold for this quit. Return how to restore it if the app runs on. */
  discard(): () => void;
}

const sources = new Set<UnsavedSource>();
// A launch can turn back a quit even after the page's final save. Restore
// the draft holds before main asks the page to open the parked folder.
const restoreHolds = new Map<UnsavedSource, () => void>();
function quitCancelled(): void {
  for (const restore of restoreHolds.values()) restore();
  restoreHolds.clear();
}

const sourceListeners = new Set<() => void>();
const sourcesChanged = () => {
  for (const fn of [...sourceListeners]) fn();
};
const sourceSubs = new Map<UnsavedSource, () => void>();

/** Adds a source of unsaved changes to the held close and its question; returns its removal. */
export function registerUnsavedSource(src: UnsavedSource): () => void {
  sources.add(src);
  sourceSubs.set(src, src.subscribe(sourcesChanged));
  sourcesChanged();
  return () => {
    sources.delete(src);
    restoreHolds.delete(src);
    sourceSubs.get(src)?.();
    sourceSubs.delete(src);
    sourcesChanged();
  };
}

/** The files the sources hold unsaved, in order. */
const sourceFiles = (): string[] => [...sources].flatMap((src) => [...src.files()]);

/** Everything unsaved: the project's changes and each source's files. */
export const unsavedTotal = (): number => unsavedCount() + sourceFiles().length;

// Text the field cannot save yet holds a user's exit without adding to the unsaved file count.
const blockingInputs = new Map<() => void, string>();

/** Hold while the input cannot be saved. A quit may ask its window to close too. */
export function holdEndingInput(key: string, show: () => void): () => void {
  blockingInputs.set(show, key);
  sourcesChanged();
  return () => {
    blockingInputs.delete(show);
    sourcesChanged();
  };
}

/** The first field to show. A restart confirmation must let go of focus before showing it. */
export function blockingInput(key?: string): (() => void) | undefined {
  for (const [show, owner] of blockingInputs) if (key === undefined || key === owner) return show;
  return undefined;
}

function showBlockingInput(key?: string): boolean {
  const show = blockingInput(key);
  show?.();
  return show !== undefined;
}

/** A kit question is open (close-guard.ts `onHeldChange`). */
let question = false;
/** What main was last told; undefined: nothing yet. */
let reported: string | undefined;
// Subscriber callbacks can send the release first. Reuse their acknowledgement
// so the retried close never reaches main while the previous hold is still set.
let acknowledged = Promise.resolve();

/** Tells main whether to hold the close (a question, invalid input or changes unsaved) and how
    many changes are unsaved (a Windows session end, which nothing holds, logs them). */
function report(): Promise<void> {
  const count = unsavedTotal();
  const on = question || count > 0 || blockingInputs.size > 0;
  const next = `${on}/${question}/${count}`;
  if (next === reported) return acknowledged;
  reported = next;
  acknowledged =
    window.kinetic?.window.setCloseHeld(on, count, question).catch(() => {}) ?? Promise.resolve();
  return acknowledged;
}

/** A kit question opened (true) or the last one closed (false). */
export function questionHeld(on: boolean): void {
  question = on;
  void report();
}

/** Holds the window's close while changes are unsaved, from now on; returns its end. */
export function holdCloseWhileUnsaved(): () => void {
  reported = undefined;
  void report();
  const offResume = window.kinetic.app.onRunsOn(quitCancelled);
  const offHistory = subscribeHistory(() => void report());
  const offSources = (() => {
    const fn = () => void report();
    sourceListeners.add(fn);
    return () => sourceListeners.delete(fn);
  })();
  return () => {
    offResume();
    offHistory();
    offSources();
  };
}

/** The question's line: the project's changes, the files a source holds, or both. */
function body(count: number, files: readonly string[]) {
  const first = files[0] ?? "";
  const file = userText(first.slice(first.lastIndexOf("/") + 1));
  if (files.length === 0) return t("project.unsaved.body", { count });
  if (count === 0) return t("project.unsaved.codeBody", { files: files.length, file });
  return t("project.unsaved.bothBody", { count, files: files.length, file });
}

/** How long a close waits for changes still on their way: longer than a write waits for another
    Kinetic's (10 s). Past it the project stays open: closing then would lose them. */
export const ANSWER_WAIT_MS = 15_000;

/** True when the project may close (nothing unsaved, or the user chose to drop them). */
export async function confirmLoseUnsaved(kind: "quit" | "close"): Promise<boolean> {
  // closing forgets the changes still queued, and one the disk is about to refuse: wait for them
  if (kind === "close") {
    let bound: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((r) => {
      bound = setTimeout(() => r("late"), ANSWER_WAIT_MS);
    });
    const first = await Promise.race([changesAnswered(), late]);
    clearTimeout(bound);
    if (first === "late") {
      useStore.getState().toast(t("project.unsaved.stillSaving"), "bad");
      return false;
    }
  }
  const count = unsavedCount();
  const files = sourceFiles();
  if (count === 0 && files.length === 0) return true;
  const yes = await confirm({
    title: kind === "quit" ? t("project.unsaved.quit.title") : t("project.unsaved.close.title"),
    body: body(count, files),
    action: kind === "quit" ? t("project.unsaved.quit.action") : t("project.unsaved.close.action"),
    variant: "danger",
  });
  if (!yes) return false;
  // A switch that fails leaves the same project and drafts open. Its successful
  // replacement resets the editor. Only an actual quit may release its close hold.
  if (kind === "quit") {
    for (const src of [...sources]) {
      if (!restoreHolds.has(src)) restoreHolds.set(src, src.discard());
    }
  }
  await discardUnsaved();
  return true;
}

let quitting = false;

/** Main held the close of window `key`: an open question comes forward; else, with changes
    unsaved, the main window's close (the quit) asks first and closes the window again once they
    are dropped. Another window's close is never the quit (ADR 0016): main holds it only because
    the one page's hold covers every window. It goes on as its X does (`requestCloseWindow`)
    unless that window has invalid input too. */
export async function closeBlocked(key: string = MAIN_WINDOW, forQuestion = false): Promise<void> {
  // A question may already have closed by delivery. Never replay its X as a quit.
  if (closeHeld() || forQuestion) return;
  if (showBlockingInput(key === MAIN_WINDOW ? undefined : key)) return;
  // whatever main held it for (changes unsaved, maybe saved since it was told), it is no quit
  if (key !== MAIN_WINDOW) {
    await requestCloseWindow(key);
    return;
  }
  // A save may also have finished in transit. In that case the quit goes ahead.
  if (quitting) return;
  quitting = true;
  let requested = false;
  try {
    for (const src of [...sources]) await src.flush?.();
    if (closeHeld() || showBlockingInput() || !(await confirmLoseUnsaved("quit"))) return;
    // main must know before the close comes back: the window's close then quits the app
    await report();
    if (!question && unsavedTotal() === 0 && !showBlockingInput()) {
      mainWindow().close();
      requested = true;
    }
  } finally {
    quitting = false;
    // New input or a question can stop us before main even starts its ending.
    if (!requested) quitCancelled();
  }
}
