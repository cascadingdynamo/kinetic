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
  | { key: "project.write.refused" };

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
  }
}

/** The error toast's text for a problem, in the current language. */
export function projectWriteText(p: ProjectWriteProblem): UiText<"toast"> {
  const { what, fix } = projectWriteParts(p);
  return t("app.error.toast", { what, fix });
}
