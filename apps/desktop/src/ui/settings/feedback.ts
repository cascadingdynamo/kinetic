/**
 * What the page says when a setting it asked to change couldn't be saved, and a reset or an
 * import with Undo: in the Settings dialog's footer while it is open (`routeFeedback`), else as a
 * toast (a failure) or a toast with its Undo (an import run with the dialog closed). The footer's
 * Undo is offered until the dialog closes or another setting change is the newest (the settings registry's change subscription, in the dialog);
 * closing never turns it into a toast. One
 * failure is said once: main's own notice (`settings.notice.saveFailed`) is only
 * for writes nobody asked for (state, a migration); a write the page asks for rejects, and its
 * caller reports it here.
 * - user and machine: "Couldn't save {setting}." then what to do (the value in use goes back to
 *   the one before, so the change is not kept);
 * - project-local: main's reason, a strings key (`projectWriteText`);
 * - project: nothing here: the history's own error toast already says why.
 */
import { ipcMessage } from "../../shared/project-error.js";
import { projectWriteParts, projectWriteProblemOf } from "../../shared/project-write.js";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { listText, t, type UiText } from "../../shared/strings/index.js";
import { useStore } from "../store.js";
import { carryWindow, runningInWindow } from "../window-scope.js";
import { SettingDeclined } from "./guards.js";
import { isChanged, listSettings, resetValue, setValue } from "./registry.js";
import { keyText } from "./text.js";
import {
  recordAction,
  redoSetting,
  type SettingsUndoEntry,
  type Skipped,
  undoSetting,
  undoSettingEntry,
} from "./undo.js";

const toast = (...args: Parameters<ReturnType<typeof useStore.getState>["toast"]>) =>
  useStore.getState().toast(...args);

/** A failed save's two sentences: what failed, then what to do. */
export interface FailedParts {
  what: UiText<"errorWhat">;
  fix: UiText<"errorFix">;
}

/**
 * What the Settings dialog says in its footer slot instead of a toast while it is open (a toast
 * would sit behind the modal dialog): a reset with its Undo, or a failed save.
 */
export type Feedback =
  | { kind: "reset"; text: UiText<"toast">; undo: () => Promise<void> }
  | { kind: "failed"; error: FailedParts }
  | {
      /** Something finished (an export, an import, its undo), with an Undo when it can be. */
      kind: "done";
      tone: "info" | "warn";
      text: UiText<"toast">;
      undo?: { label: UiText<"button">; run: () => Promise<void> };
      /** A follow-up to the message before (a failed restart after an import): it keeps that
          message's Undo while the offer stands (`sayFollowUp`). */
      keepUndo?: true;
    };

let sink: { fn: (f: Feedback) => void; at: string } | null = null;

/** While the Settings window (`at`) is open, what an action run in it says goes to `fn`, its
    footer, never to a toast. An action run anywhere else is said in its own window (review I1).
    Returns the stop function. */
export function routeFeedback(fn: (f: Feedback) => void, at: string): () => void {
  const mine = { fn, at };
  sink = mine;
  return () => {
    if (sink === mine) sink = null;
  };
}

/** The footer to say it in: the routed one when the action running now ran in its window. */
function footer(): ((f: Feedback) => void) | null {
  return sink && runningInWindow() === sink.at ? sink.fn : null;
}

/** Says that something finished: in the open dialog's footer, else as a toast (`ok` tone for
    `info`), with its Undo as the toast's action. */
export function sayDone(
  text: UiText<"toast">,
  tone: "info" | "warn",
  undo?: { label: UiText<"button">; run: () => Promise<void> },
): void {
  const to = footer();
  if (to) to({ kind: "done", tone, text, ...(undo ? { undo } : {}) });
  else
    toast(
      text,
      tone === "info" ? "ok" : "warn",
      undo ? [{ label: undo.label, run: () => void undo.run() }] : undefined,
    );
}

/** Says a follow-up to the message before it (a ticked restart that failed after an import or a
    reset): in the open dialog's footer it takes the slot but keeps that message's Undo, while
    it is still offered; else a toast of its own (the toast before keeps its Undo). */
export function sayFollowUp(text: UiText<"toast">, tone: "info" | "warn"): void {
  const to = footer();
  if (to) to({ kind: "done", tone, text, keepUndo: true });
  else toast(text, tone === "info" ? "ok" : "warn");
}

/** Says that something failed, in two sentences: in the open dialog's footer, else a toast. */
export function sayFailed(error: FailedParts): void {
  const to = footer();
  if (to) to({ kind: "failed", error });
  else toast(t("app.error.toast", { what: error.what, fix: error.fix }), "bad");
}

/** A failed write of `def`, in two sentences (none for the project scope: the history's own
    toast says why). */
export function saveFailedParts(def: AnySettingDef, error: unknown): FailedParts | undefined {
  if (def.scope === "project") return undefined;
  if (def.scope === "project-local") {
    const problem = projectWriteProblemOf(ipcMessage(error));
    if (problem) return projectWriteParts(problem);
  }
  return {
    what: t("settings.save.failed.what", { setting: keyText(def.title) }),
    fix: t("settings.save.fix"),
  };
}

/** The toast for a write of `def` that failed (none for the project scope). */
export function saveFailedText(def: AnySettingDef, error: unknown): UiText<"toast"> | undefined {
  const parts = saveFailedParts(def, error);
  return parts && t("app.error.toast", { what: parts.what, fix: parts.fix });
}

/** Says that a write of `def` failed, once: in the open dialog's footer, else as a toast. */
export function reportSaveFailed(def: AnySettingDef, error: unknown): void {
  const parts = saveFailedParts(def, error);
  if (parts !== undefined) sayFailed(parts);
}
/** `setValue`, with its failure reported. Resolves true when it was saved. */
export async function saveSetting(def: AnySettingDef, value: unknown): Promise<boolean> {
  const back = carryWindow();
  try {
    await setValue(def.id, value);
    return true;
  } catch (e) {
    // declined by its guard's question (Cancel): the value stays, nothing failed
    if (!(e instanceof SettingDeclined)) back(() => reportSaveFailed(def, e));
    return false;
  }
}

/** `resetValue`, with its failure reported (by `report`, default at once). Resolves true when it
    was saved. */
export async function resetSetting(
  def: AnySettingDef,
  report: (def: AnySettingDef, error: unknown) => void = reportSaveFailed,
): Promise<boolean> {
  const back = carryWindow();
  try {
    await resetValue(def.id);
    return true;
  } catch (e) {
    if (!(e instanceof SettingDeclined)) back(() => report(def, e));
    return false;
  }
}

/**
 * Resets each changed setting of `defs` at once, then says so once with Undo in Settings' footer
 * (the only place a reset is made). The reset is one entry of Settings' undo: the footer's Undo and
 * Ctrl+Z are the same undo (review I3). `name`: it names that setting or section ("Interface Size
 * reset"); otherwise "Settings reset". Resolves with how many were reset.
 */
export async function resetWithUndo(
  defs: readonly AnySettingDef[],
  name?: string,
): Promise<number> {
  const { count, say } = await resetSayLater(defs, name);
  say();
  return count;
}

/**
 * `resetWithUndo` for a reset made inside a question (Reset All): it resets now and gives what to
 * say (each failure, then the reset with its Undo) for once the question has closed, when the
 * footer is no longer inert behind it.
 */
export async function resetSayLater(
  defs: readonly AnySettingDef[],
  name?: string,
): Promise<{ count: number; say: () => void }> {
  const back = carryWindow();
  const changed = defs.filter((d) => isChanged(d.id));
  const failed: [AnySettingDef, unknown][] = [];
  let count = 0;
  let entry: SettingsUndoEntry | undefined;
  await recordAction(
    changed.map((d) => d.id),
    async () => {
      for (const d of changed)
        if (await resetSetting(d, (def, e) => failed.push([def, e]))) count++;
    },
    { entry: (e) => (entry = e) },
  );
  const text =
    name !== undefined ? t("settings.reset.done", { setting: name }) : t("settings.resetAll.done");
  const say = () =>
    back(() => {
      for (const [def, e] of failed) reportSaveFailed(def, e);
      const mine = entry;
      if (count > 0 && mine)
        footer()?.({ kind: "reset", text, undo: () => undoAndSay(() => undoSettingEntry(mine)) });
    });
  return { count, say };
}

/** Runs an undo or redo of Settings' list and says, in the window it ran in, which settings it
    left because the main window or an agent changed them after (review I3). */
export async function undoAndSay(run: () => Promise<Skipped>): Promise<void> {
  const back = carryWindow();
  const { skipped } = await run();
  if (skipped.length === 0) return;
  const byId = new Map(listSettings().map((d) => [d.id, d]));
  const names = listText(skipped.map((id) => (byId.get(id) ? keyText(byId.get(id)!.title) : id)));
  back(() => sayDone(t("settings.undo.notUndone", { count: skipped.length, names }), "warn"));
}

/** Ctrl+Z in Settings' window. */
export const undoSettings = (): Promise<void> => undoAndSay(undoSetting);
/** Ctrl+Shift+Z (and Ctrl+Y) in Settings' window. */
export const redoSettings = (): Promise<void> => undoAndSay(redoSetting);
