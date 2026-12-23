/**
 * Quitting or closing with unsaved changes (plan Task 20): changes a disk error kept on screen
 * (history.ts, `unsavedCount`) are never dropped silently. While any are unsaved the window's
 * close is held (main's close guard, as for an open question: close-hold.ts), and a held close
 * asks "Quit without saving changes?"; Close Project and opening another project ask "Close
 * without saving changes?" (`confirmLoseUnsaved`). The danger answer drops them
 * (`discardUnsaved`) and goes on: the page's ending still runs, and writes none of them. Cancel
 * keeps everything, and Retry Save is still there. A quit the system asks for (logout, shutdown, Ctrl+C) is never held: the ending tries once more to save
 * them (`saveUnsavedForEnding`) and logs what it couldn't.
 *
 * A running export holds the close too, and asks "Stop the export and quit?" first; main's ending
 * then stops it. Closing the project doesn't touch it.
 *
 * Code Editor files and Safe Zones drafts join the same count and question
 * through `registerUnsavedSource` (unsaved-sources.ts).
 */
import { t, userText } from "../../shared/strings/index.js";
import { confirmStopExport, exportRunning, subscribeExport } from "../export-job.js";
import {
  answeredInTime,
  changesAnsweredInTime,
  discardUnsaved,
  subscribeHistory,
  unsavedCount,
} from "../history.js";
import { closeHeld } from "../look/kit/close-guard.js";
import { confirm } from "../look/kit/confirm.js";
import { useStore } from "../store.js";
import {
  sourceFiles,
  sourcesChanged,
  subscribeSources,
  type UnsavedSource,
  unsavedSources,
  unsavedTotal,
} from "../unsaved-sources.js";
import { MAIN_WINDOW, runInWindow } from "../window-scope.js";
import { requestCloseWindow } from "../windows/index.js";

// A launch can turn back a quit even after the page's final save. Restore
// the draft holds before main asks the page to open the parked folder.
const restoreHolds = new Map<UnsavedSource, () => void>();
/** The user lets this quit stop the running export: it no longer holds the close. */
let stopExport = false;
function quitCancelled(): void {
  stopExport = false;
  for (const [src, restore] of restoreHolds) if (unsavedSources.has(src)) restore();
  restoreHolds.clear();
  void report();
}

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

/** Tells main whether to hold the close (a question, invalid input, an export or changes unsaved) and how
    many changes are unsaved (a Windows session end, which nothing holds, logs them). */
function report(): Promise<void> {
  const count = unsavedTotal();
  const exporting = exportRunning() && !stopExport;
  const on = question || count > 0 || blockingInputs.size > 0 || exporting;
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
  const offExport = subscribeExport(() => void report());
  const offSources = subscribeSources(() => void report());
  return () => {
    offResume();
    offHistory();
    offExport();
    offSources();
  };
}

/** The question names one unsaved file or draft and counts several. */
function body(count: number, files: readonly string[]) {
  if (files.length === 0) return t("project.unsaved.body", { count });
  const name = userText(files[0]?.split(/[\\/]/).at(-1) ?? "");
  if (count === 0) return t("project.unsaved.sourceBody", { items: files.length, name });
  return t("project.unsaved.bothBody", { count, items: files.length, name });
}

/** True when the project may close (nothing unsaved, or the user chose to drop them). */
export async function confirmLoseUnsaved(kind: "quit" | "close"): Promise<boolean> {
  // the question must name a change the disk is about to refuse, and closing forgets the ones still
  // queued: wait for them. A quit goes on without an answer: its ending waits once more, bounded
  if (!(await changesAnsweredInTime()) && kind === "close") {
    useStore.getState().toast(t("project.unsaved.stillSaving"), "bad");
    return false;
  }
  const count = unsavedCount();
  const files = sourceFiles();
  if (count === 0 && files.length === 0) return true;
  const ask = () =>
    confirm({
      title: kind === "quit" ? t("project.unsaved.quit.title") : t("project.unsaved.close.title"),
      body: body(count, files),
      action:
        kind === "quit" ? t("project.unsaved.quit.action") : t("project.unsaved.close.action"),
      variant: "danger",
    });
  const yes = await (kind === "quit" ? runInWindow(MAIN_WINDOW, ask) : ask());
  if (!yes) return false;
  // A switch that fails leaves the same project and drafts open. Its successful
  // replacement resets the editor. Only an actual quit may release its close hold.
  if (kind === "quit") {
    for (const src of [...unsavedSources]) {
      if (!restoreHolds.has(src)) restoreHolds.set(src, src.discard());
    }
  }
  await discardUnsaved(kind === "quit");
  return true;
}

let quitting = false;

/** Main held the close of window `key`: an open question comes forward; else, with changes
    unsaved, the main window's close (the quit) asks first and closes the window again once they
    are dropped. Another window's close is never the quit (ADR 0016): main holds it only because
    the one page's hold covers every window. It goes on as its X does (`requestCloseWindow`)
    unless that window has invalid input too. */
export async function closeBlocked(key: string = MAIN_WINDOW, forQuestion = false): Promise<void> {
  // main held the close, so a quit already answered for didn't happen: its answers are forgotten
  if (key === MAIN_WINDOW && !quitting) quitCancelled();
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
    // bounded: a save that never answers can't hold the quit for ever (its file is asked about)
    await answeredInTime(
      (async () => {
        for (const src of [...unsavedSources]) await src.flush?.();
      })(),
    );
    if (closeHeld() || showBlockingInput()) return;
    // both questions are the main window's, which main brought forward: another window may still
    // count as the current one, as its focus can lag or be refused
    if (!(await runInWindow(MAIN_WINDOW, confirmStopExport))) return;
    stopExport = true;
    if (showBlockingInput() || !(await confirmLoseUnsaved("quit"))) return;
    // main must know before the close comes back: the window's close then quits the app
    await report();
    if (!question && unsavedTotal() === 0 && !showBlockingInput()) {
      // no answer comes once the window has gone
      void window.kinetic.window.close().catch(() => {});
      requested = true;
    }
  } finally {
    quitting = false;
    // New input or a question can stop us before main even starts its ending.
    if (!requested) quitCancelled();
  }
}
