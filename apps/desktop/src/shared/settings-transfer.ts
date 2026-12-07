/**
 * Settings import and export (plan Task 11) as main and the page share them: the result of an
 * import, and why a file wasn't imported or exported, as strings keys, never text (owner
 * decision 3). `settingsFileParts` is the only place a problem becomes words: what failed, then
 * what to do (the page says them in the Settings dialog's footer, or as an error toast). Shared
 * by main, preload and UI: no Node, no electron.
 */
import { t, type UiText } from "./strings/index.js";

export type SettingsFileProblem =
  /** The import file is over 1 MiB. `file`: its name, when main knows it. */
  | { key: "settings.import.tooLarge"; file?: string }
  /** The import file holds more than 1000 ids. `file`: its name, when main knows it. */
  | { key: "settings.import.tooMany"; file?: string }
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

/** What the page learns about a chosen file before anything is written (a dry run). */
export interface ImportPlan {
  /** Hands the file back to `importApply`: main keeps what it read, once. */
  token: string;
  /** The ids that would really change (an id whose imported value is already in use is not one). */
  changes: string[];
  /** Of `changes`, the ids now holding a value the user set: an import would replace those. */
  lost: string[];
  /** How many ids the file holds, and how many of them it skips. */
  total: number;
  skipped: number;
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
  /** True: applied, but the user settings are in memory only (settings.json couldn't be read
      or set aside), so nothing reached the disk. */
  notSaved?: true;
}

/** The two sentences of a problem: what failed, then what to do. */
export function settingsFileParts(p: SettingsFileProblem): {
  what: UiText<"errorWhat">;
  fix: UiText<"errorFix">;
} {
  switch (p.key) {
    case "settings.import.tooLarge":
      return {
        what:
          p.file === undefined
            ? t("settings.import.tooLarge.what")
            : t("settings.import.tooLargeNamed.what", { file: p.file }),
        fix: t("settings.import.chooseExport"),
      };
    case "settings.import.tooMany":
      return {
        what:
          p.file === undefined
            ? t("settings.import.tooMany.what")
            : t("settings.import.tooManyNamed.what", { file: p.file }),
        fix: t("settings.import.chooseExport"),
      };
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
