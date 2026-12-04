/**
 * What the page says when a setting it asked to change couldn't be saved, and a reset or an
 * import with Undo: in the Settings dialog's footer while it is open (`routeFeedback`), else as a
 * toast (a failure) or a toast with its Undo (an import run with the dialog closed). The footer's
 * Undo is offered until the dialog closes or another setting change is the newest (`onChange`);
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
import { t, type UiText } from "../../shared/strings/index.js";
import { useStore } from "../store.js";
import { getValue, isChanged, resetValue, setValue, storedValue } from "./registry.js";
import { keyText } from "./text.js";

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
    };

let sink: ((f: Feedback) => void) | null = null;
let changeSink: (() => void) | null = null;

/** While the dialog is open, its feedback goes to `fn`, never to a toast; `onChange` hears each
    setting change made through `saveSetting` and `resetSetting`. Returns the stop function. */
export function routeFeedback(fn: (f: Feedback) => void, onChange?: () => void): () => void {
  sink = fn;
  changeSink = onChange ?? null;
  return () => {
    if (sink === fn) {
      sink = null;
      changeSink = null;
    }
  };
}

/** Says that something finished: in the open dialog's footer, else as a toast (`ok` tone for
    `info`), with its Undo as the toast's action. */
export function sayDone(
  text: UiText<"toast">,
  tone: "info" | "warn",
  undo?: { label: UiText<"button">; run: () => Promise<void> },
): void {
  if (sink) sink({ kind: "done", tone, text, ...(undo ? { undo } : {}) });
  else
    toast(
      text,
      tone === "info" ? "ok" : "warn",
      undo ? [{ label: undo.label, run: () => void undo.run() }] : undefined,
    );
}

/** Says that something failed, in two sentences: in the open dialog's footer, else a toast. */
export function sayFailed(error: FailedParts): void {
  if (sink) sink({ kind: "failed", error });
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
  if (JSON.stringify(getValue(def.id)) !== JSON.stringify(value)) changeSink?.();
  try {
    await setValue(def.id, value);
    return true;
  } catch (e) {
    reportSaveFailed(def, e);
    return false;
  }
}

/** `resetValue`, with its failure reported. Resolves true when it was saved. */
export async function resetSetting(def: AnySettingDef): Promise<boolean> {
  if (isChanged(def.id)) changeSink?.();
  try {
    await resetValue(def.id);
    return true;
  } catch (e) {
    reportSaveFailed(def, e);
    return false;
  }
}

/** What a setting held before a reset: its stored value, or nothing stored. */
type Before = { def: AnySettingDef; stored: boolean; value: unknown };

function before(def: AnySettingDef): Before {
  const raw = storedValue(def.id);
  return raw === undefined
    ? { def, stored: false, value: undefined }
    : { def, stored: true, value: getValue(def.id) };
}

/** Puts back what a reset took away (the value in use then), for each setting still at its
    reset value: one changed again since keeps its new value. */
async function restore(list: readonly Before[]): Promise<void> {
  for (const b of list) if (b.stored && !isChanged(b.def.id)) await saveSetting(b.def, b.value);
}

/**
 * Resets each changed setting of `defs` at once, then says so once with Undo in the open
 * dialog's footer (the only place a reset is made), which puts the values back. `name`: it names that setting or
 * section ("Interface Size reset"); otherwise "Settings reset".
 * Resolves with how many were reset.
 */
export async function resetWithUndo(
  defs: readonly AnySettingDef[],
  name?: string,
): Promise<number> {
  const changed = defs.filter((d) => isChanged(d.id));
  const was = changed.map(before);
  const done: Before[] = [];
  for (const b of was) if (await resetSetting(b.def)) done.push(b);
  if (done.length === 0) return 0;
  const text =
    name !== undefined ? t("settings.reset.done", { setting: name }) : t("settings.resetAll.done");
  sink?.({ kind: "reset", text, undo: () => restore(done) });
  return done.length;
}
