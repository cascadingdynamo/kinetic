/**
 * Quitting or closing with unsaved changes (plan Task 20): changes a disk error kept on screen
 * (history.ts, `unsavedCount`) are never dropped silently. While any are unsaved the window's
 * close is held (main's close guard, as for an open question: close-hold.ts), and a held close
 * asks "Quit without saving changes?"; Close Project and opening another project ask "Close
 * without saving changes?" (`confirmLoseUnsaved`). The danger answer drops them
 * (`discardUnsaved`) and goes on; Cancel keeps everything, and Retry Save is still there. A quit
 * the system asks for (logout, shutdown, Ctrl+C) is never held: the ending tries once more to save
 * them (`saveUnsavedForEnding`) and logs what it couldn't.
 */
import { t } from "../../shared/strings/index.js";
import { discardUnsaved, subscribeHistory, unsavedCount } from "../history.js";
import { closeHeld } from "../look/kit/close-guard.js";
import { confirm } from "../look/kit/confirm.js";

/** A kit question is open (close-guard.ts `onHeldChange`). */
let question = false;
/** What main was last told ("held/count"); undefined: nothing yet. */
let reported: string | undefined;

/** Tells main whether to hold the window's close (a question open, or changes unsaved) and how
    many changes are unsaved (a Windows session end, which nothing holds, logs them). */
function report(): Promise<void> {
  const count = unsavedCount();
  const on = question || count > 0;
  if (`${on}/${count}` === reported) return Promise.resolve();
  reported = `${on}/${count}`;
  return window.kinetic?.window.setCloseHeld(on, count).catch(() => {}) ?? Promise.resolve();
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
  return subscribeHistory(() => void report());
}

/** True when the project may close (nothing unsaved, or the user chose to drop them). */
export async function confirmLoseUnsaved(kind: "quit" | "close"): Promise<boolean> {
  const count = unsavedCount();
  if (count === 0) return true;
  const yes = await confirm({
    title: kind === "quit" ? t("project.unsaved.quit.title") : t("project.unsaved.close.title"),
    body: t("project.unsaved.body", { count }),
    action: kind === "quit" ? t("project.unsaved.quit.action") : t("project.unsaved.close.action"),
    variant: "danger",
  });
  if (!yes) return false;
  await discardUnsaved();
  return true;
}

/** Main held a close of the window: an open question comes forward; else, with changes unsaved,
    the quit asks first and closes the window again once they are dropped. */
export async function closeBlocked(): Promise<void> {
  if (closeHeld() || unsavedCount() === 0) return;
  if (!(await confirmLoseUnsaved("quit"))) return;
  // main must know before the close comes back: the window's close then quits the app
  await report();
  if (!question && unsavedCount() === 0) window.close();
}
