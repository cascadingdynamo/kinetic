/**
 * Export Settings… and Import Settings… (plan Task 11; main/settings-transfer.ts does the work).
 * An import ends with one toast: "Settings imported" with an Undo action that calls
 * `settings.restore` (its own undo: the project history and Ctrl+Z are for project changes only).
 * Each skipped and kept id is one Output line; Output stays English (owner decision 3).
 */
import type { ImportResult, SettingsFileProblem } from "../../shared/settings-transfer.js";
import { settingsFileText } from "../../shared/settings-transfer.js";
import { t } from "../../shared/strings/index.js";
import { appendOutput } from "../output/log.js";
import { useStore } from "../store.js";

const toast = (...args: Parameters<ReturnType<typeof useStore.getState>["toast"]>) =>
  useStore.getState().toast(...args);

const RESTORE_FAILED: SettingsFileProblem = { key: "settings.import.restoreFailed" };

/** Asks where to save, writes the file, and says how it went. */
export async function exportSettingsToFile(): Promise<void> {
  const r = await window.kinetic.settings.exportTo();
  if ("cancelled" in r) return;
  if ("problem" in r) toast(settingsFileText(r.problem), "bad");
  else toast(t("settings.export.done"), "ok");
}

/** One Output line per id the import didn't apply as a Kinetic setting. */
function report(r: ImportResult): void {
  const source = "Settings";
  for (const id of r.kept)
    appendOutput({
      level: "info",
      source,
      text: `Settings import kept ${id} for an extension that isn't installed`,
    });
  for (const s of r.skipped)
    appendOutput({
      level: "warn",
      source,
      text: `Settings import skipped ${s.id}: ${s.reason}`,
    });
  if (r.previous.length === 0 && r.skipped.length === 0)
    appendOutput({ level: "warn", source, text: "Settings import: the file holds no settings" });
}

/** Undo of one import: puts back exactly what it changed. */
async function undoImport(r: ImportResult): Promise<void> {
  try {
    await window.kinetic.settings.restore(r.previous);
    toast(t("settings.import.undone"), "ok");
  } catch {
    toast(settingsFileText(RESTORE_FAILED), "bad");
  }
}

/** Asks for a file, imports it, and says how it went (with Undo when anything changed). */
export async function importSettingsFromFile(): Promise<void> {
  const r = await window.kinetic.settings.importFrom();
  if ("cancelled" in r) return;
  if ("problem" in r) {
    toast(settingsFileText(r.problem), "bad");
    return;
  }
  report(r);
  if (r.previous.length === 0) {
    toast(t("settings.import.none"), "warn");
    return;
  }
  const text = r.skipped.length > 0 ? t("settings.import.partial") : t("settings.import.done");
  toast(text, "ok", [{ label: t("settings.import.undo"), run: () => void undoImport(r) }]);
}
