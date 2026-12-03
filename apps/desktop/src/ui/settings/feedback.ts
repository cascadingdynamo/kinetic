/**
 * What the page says when a setting it asked to change couldn't be saved, and the reset toasts
 * with Undo. One failure is said once: main's own notice (`settings.notice.saveFailed`) is only
 * for writes nobody asked for (state, a migration); a write the page asks for rejects, and its
 * caller reports it here.
 * - user and machine: "Couldn't save {setting}." then what to do (the value in use goes back to
 *   the one before, so the change is not kept);
 * - project-local: main's reason, a strings key (`projectWriteText`);
 * - project: nothing here: the history's own error toast already says why.
 */
import { ipcMessage } from "../../shared/project-error.js";
import { projectWriteProblemOf, projectWriteText } from "../../shared/project-write.js";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { t } from "../../shared/strings/index.js";
import { useStore } from "../store.js";
import { getValue, isChanged, resetValue, setValue, storedValue } from "./registry.js";
import { keyText } from "./text.js";

const toast = (...args: Parameters<ReturnType<typeof useStore.getState>["toast"]>) =>
  useStore.getState().toast(...args);

/** The toast for a write of `def` that was refused or failed (none for the project scope). */
export function saveFailedText(def: AnySettingDef, error: unknown): string | undefined {
  if (def.scope === "project") return undefined;
  if (def.scope === "project-local") {
    const problem = projectWriteProblemOf(ipcMessage(error));
    if (problem) return projectWriteText(problem);
  }
  return t("app.error.toast", {
    what: t("settings.save.failed.what", { setting: keyText(def.title) }),
    fix: t("settings.save.fix"),
  });
}

/** Shows the error toast for a failed write of `def` (see `saveFailedText`). */
export function reportSaveFailed(def: AnySettingDef, error: unknown): void {
  const text = saveFailedText(def, error);
  if (text !== undefined) toast(text, "bad");
}

/** `setValue`, with its failure reported. Resolves true when it was saved. */
export async function saveSetting(def: AnySettingDef, value: unknown): Promise<boolean> {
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

/** Puts back what a reset took away (the value in use then). */
async function restore(list: readonly Before[]): Promise<void> {
  for (const b of list) if (b.stored) await saveSetting(b.def, b.value);
}

/**
 * Resets each changed setting of `defs` at once, then one toast with Undo, which puts the values
 * back. `name`: the toast names that setting ("Interface Size reset"); otherwise "Settings reset".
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
  toast(text, "ok", [{ label: t("settings.reset.undo"), run: () => void restore(done) }]);
  return done.length;
}
