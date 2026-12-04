/**
 * Why a project change wasn't saved (plan Task 10): main's write of project.json
 * (`main/project-write.ts`) answers with one of these, as a strings key, never as text, so the page
 * shows it in its own language (owner decision 3). `projectWriteText` is the only place one
 * becomes words: an error toast, what failed, then what to do. The English reason for the log
 * travels apart from it. Shared by main, preload and UI: no Node, no electron.
 */
import { t, type UiText } from "./strings/index.js";

export type ProjectWriteProblem =
  /** No project is open (a write arrived after it closed). */
  | { key: "project.write.noProject" }
  /** project.json couldn't be read, or isn't UTF-8 text. */
  | { key: "project.write.unreadable" }
  /** project.json has errors (invalid JSON, or its schema fails): a damaged file is never written. */
  | { key: "project.write.hasErrors" }
  /** project.json is read-only. */
  | { key: "project.write.readOnly" }
  /** The write itself failed (a full disk, a folder Kinetic can't write in). */
  | { key: "project.write.failed" }
  /** The file changed on disk during every try, so Kinetic's change was not written over it. */
  | { key: "project.write.changedOutside" }
  /** `prefs` in project.json isn't an object. */
  | { key: "project.write.prefsNotObject" }
  /** The change can't be undone (hard rule 3): the pref's current value can't be written back. */
  | { key: "project.write.undoImpossible"; id: string }
  /** Any other refusal (a bad id, a value too large): the reason is in Output. */
  | { key: "project.write.refused" }
  /** A version 1 project's first change: its upgrade to the current format couldn't be written,
      so nothing was (the reason is in Output). */
  | { key: "project.write.upgradeFailed" }
  /** A version 1 project's first change: the backup before its upgrade couldn't be written, so
      nothing was. */
  | { key: "project.write.backupFailed" }
  /** The project is from a newer Kinetic, so it is read-only (`LoadPayload.readOnly`). */
  | { key: "project.readOnly.newer" }
  // project-local prefs (main/project-local.ts): the message of a rejected `setLocalPref`
  /** `.kinetic/prefs.json` is broken or can't be read, so it isn't written over. */
  | { key: "project.local.unreadable" }
  /** `.kinetic` (or prefs.json in it) is a link, or `.kinetic` is a file. */
  | { key: "project.local.notFolder" }
  /** The write itself failed (no permission, a full disk). */
  | { key: "project.local.failed" };

const KEYS = new Set<string>([
  "project.write.noProject",
  "project.write.unreadable",
  "project.write.hasErrors",
  "project.write.readOnly",
  "project.write.failed",
  "project.write.changedOutside",
  "project.write.prefsNotObject",
  "project.write.refused",
  "project.write.upgradeFailed",
  "project.write.backupFailed",
  "project.readOnly.newer",
  "project.local.unreadable",
  "project.local.notFolder",
  "project.local.failed",
]);

/** The problem a key names (a rejected call's message), or undefined for any other text. */
export function projectWriteProblemOf(key: string): ProjectWriteProblem | undefined {
  return KEYS.has(key) ? ({ key } as ProjectWriteProblem) : undefined;
}

/** The two sentences of a problem: what failed, then what to do. */
export function projectWriteParts(p: ProjectWriteProblem): {
  what: UiText<"errorWhat">;
  fix: UiText<"errorFix">;
} {
  switch (p.key) {
    case "project.write.noProject":
      return { what: t("project.write.noProject.what"), fix: t("project.write.noProject.fix") };
    case "project.write.unreadable":
      return { what: t("project.write.unreadable.what"), fix: t("project.write.unreadable.fix") };
    case "project.write.hasErrors":
      return { what: t("project.write.save.what"), fix: t("project.write.hasErrors.fix") };
    case "project.write.readOnly":
      return { what: t("project.write.save.what"), fix: t("project.write.readOnly.fix") };
    case "project.write.failed":
      return { what: t("project.write.save.what"), fix: t("project.write.failed.fix") };
    case "project.write.changedOutside":
      return {
        what: t("project.write.changedOutside.what"),
        fix: t("project.write.changedOutside.fix"),
      };
    case "project.write.prefsNotObject":
      return { what: t("project.write.save.what"), fix: t("project.write.prefsNotObject.fix") };
    case "project.write.undoImpossible":
      return {
        what: t("project.write.undoImpossible.what", { id: p.id }),
        fix: t("project.write.undoImpossible.fix"),
      };
    case "project.write.refused":
      return { what: t("project.write.save.what"), fix: t("project.write.refused.fix") };
    case "project.write.upgradeFailed":
      return { what: t("project.write.save.what"), fix: t("project.write.upgradeFailed.fix") };
    case "project.write.backupFailed":
      return { what: t("project.write.backupFailed.what"), fix: t("project.write.failed.fix") };
    case "project.readOnly.newer":
      return { what: t("project.readOnly.newer.what"), fix: t("project.readOnly.newer.fix") };
    case "project.local.unreadable":
      return { what: t("project.local.save.what"), fix: t("project.local.unreadable.fix") };
    case "project.local.notFolder":
      return { what: t("project.local.save.what"), fix: t("project.local.notFolder.fix") };
    case "project.local.failed":
      return { what: t("project.local.save.what"), fix: t("project.local.failed.fix") };
  }
}

/** The error toast's text for a problem, in the current language. */
export function projectWriteText(p: ProjectWriteProblem): UiText<"toast"> {
  const { what, fix } = projectWriteParts(p);
  return t("app.error.toast", { what, fix });
}
