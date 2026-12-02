/**
 * Settings import and export (plan Task 11) as main and the page share them: the result of an
 * import, and why a file wasn't imported or exported, as strings keys, never text (owner
 * decision 3). `settingsFileText` is the only place a problem becomes words: an error toast, what
 * failed, then what to do. Shared by main, preload and UI: no Node, no electron.
 */
import { t, type UiText } from "./strings/index.js";

export type SettingsFileProblem =
  /** The import file is over 1 MiB. */
  | { key: "settings.import.tooLarge" }
  /** The import file holds more than 1000 ids. */
  | { key: "settings.import.tooMany" }
  /** The import file isn't a settings export (not UTF-8 JSON of its shape, not a regular file). */
  | { key: "settings.import.notSettings" }
  /** The import file couldn't be opened (missing, no permission). */
  | { key: "settings.import.unreadable" }
  /** settings.json couldn't be written, so nothing was imported. */
  | { key: "settings.import.failed" }
  /** The export file couldn't be written. */
  | { key: "settings.export.failed" }
  /** The settings are over 1 MiB even written compact: a file import couldn't read back. */
  | { key: "settings.export.tooLarge" }
  /** Undo of an import couldn't write the old values back. */
  | { key: "settings.import.restoreFailed" };

/** One id's value before an import: `had` false when it had none (restore removes it). */
export interface PreviousValue {
  id: string;
  had: boolean;
  value?: unknown;
}

export interface ImportResult {
  /** Kinetic's own settings, set. */
  applied: string[];
  /** Ids Kinetic doesn't know that may belong to an extension not installed yet (or a bare key
      from an older Kinetic): stored as they are, like any unknown id. */
  kept: string[];
  /** Ids not imported, each with its reason (English, for Output). */
  skipped: { id: string; reason: string }[];
  /** What `settings.restore` puts back: every applied and kept id as it was. */
  previous: PreviousValue[];
}

/** The two sentences of a problem: what failed, then what to do. */
export function settingsFileParts(p: SettingsFileProblem): {
  what: UiText<"errorWhat">;
  fix: UiText<"errorFix">;
} {
  switch (p.key) {
    case "settings.import.tooLarge":
      return { what: t("settings.import.tooLarge.what"), fix: t("settings.import.chooseExport") };
    case "settings.import.tooMany":
      return { what: t("settings.import.tooMany.what"), fix: t("settings.import.chooseExport") };
    case "settings.import.notSettings":
      return {
        what: t("settings.import.notSettings.what"),
        fix: t("settings.import.chooseExport"),
      };
    case "settings.import.unreadable":
      return {
        what: t("settings.import.unreadable.what"),
        fix: t("settings.import.unreadable.fix"),
      };
    case "settings.import.failed":
      return { what: t("settings.import.failed.what"), fix: t("settings.save.fix") };
    case "settings.import.restoreFailed":
      return { what: t("settings.import.restoreFailed.what"), fix: t("settings.save.fix") };
    case "settings.export.tooLarge":
      return { what: t("settings.export.tooLarge.what"), fix: t("settings.export.tooLarge.fix") };
    case "settings.export.failed":
      return { what: t("settings.export.failed.what"), fix: t("settings.export.failed.fix") };
  }
}

/** The error toast's text for a problem, in the current language. */
export function settingsFileText(p: SettingsFileProblem): UiText<"toast"> {
  const { what, fix } = settingsFileParts(p);
  return t("app.error.toast", { what, fix });
}
