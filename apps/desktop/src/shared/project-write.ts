/**
 * Why a project change wasn't saved (plan Task 10): main's write of project.json
 * (`main/project-write.ts`) answers with one of these, as a strings key, never as text, so the page
 * shows it in its own language (owner decision 3). `projectWriteText` is the only place one
 * becomes words: an error toast, what failed, then what to do. The English reason for the log
 * travels apart from it. Shared by main, preload and UI: no Node, no electron.
 */
import type { Refusal } from "@kinetic/project";
import { oneLine } from "./one-line.js";
import { t, type UiText } from "./strings/index.js";

export type ProjectWriteProblem =
  /** No project is open (a write arrived after it closed). */
  | { key: "project.write.noProject" }
  /** project.json couldn't be read, or isn't UTF-8 text. */
  | { key: "project.write.unreadable" }
  /** project.json has errors (invalid JSON, or its schema fails): a damaged file is never written. */
  | { key: "project.write.hasErrors" }
  // Disk errors (plan Task 20, spec §4.2): the page keeps the change on screen, unsaved, and
  // writes it on the next change or Retry Save (`keepsChange`). Main sends the system's code too.
  /** project.json, or the folder it is in, is read-only (EACCES, EPERM). */
  | { key: "project.write.readOnly" }
  /** The disk is full (ENOSPC, EDQUOT). */
  | { key: "project.write.diskFull" }
  /** The disk is read-only (EROFS). */
  | { key: "project.write.readOnlyDisk" }
  /** Another program holds the file, through every retry (EBUSY). */
  | { key: "project.write.busy" }
  /** Another Kinetic (a window, `kinetic apply`) held the project's write lock through the wait. */
  | { key: "project.write.locked" }
  | { key: "project.write.legacyLock" }
  /** project.json or the project folder is gone (ENOENT, ENOTDIR): a USB stick pulled out. */
  | { key: "project.write.gone" }
  /** Any other error the system named (EIO, say): the code is in Output. */
  | { key: "project.write.ioFailed" }
  /** The write failed with no system code (not a disk error: the change is not kept). */
  | { key: "project.write.failed" }
  /** The file kept changing on disk, or a value the change depends on changed. */
  | { key: "project.write.changedOutside"; relink?: "initial" | "retry" }
  /** `prefs` in project.json isn't an object. */
  | { key: "project.write.prefsNotObject" }
  /** The change can't be undone (hard rule 3): the pref's current value can't be written back. */
  | { key: "project.write.undoImpossible"; id: string }
  /** Any other refusal (a bad id, a value too large): the reason is in Output. */
  | { key: "project.write.refused" }
  /** The change would touch a clip of a locked track (the shared lock rule, #55): `track` is the
      track's id (the page shows that track's lock toggle as the cause), `name` its name. */
  | { key: "project.write.trackLocked"; track: string; name: string }
  /** Undo would reinstate a lock before changing the clips. The track is currently unlocked. */
  | { key: "project.write.relock"; track: string; change: string }
  /** An older project's first change: its upgrade to the current format couldn't be written,
      so nothing was (the reason is in Output). */
  | { key: "project.write.upgradeFailed" }
  /** An older project's first change: the backup before its upgrade couldn't be written, so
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
  "project.write.diskFull",
  "project.write.readOnlyDisk",
  "project.write.busy",
  "project.write.locked",
  "project.write.legacyLock",
  "project.write.gone",
  "project.write.ioFailed",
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

/** The disk errors: the change stays on screen, unsaved, for the next change or Retry Save. */
const KEPT = new Set<ProjectWriteProblem["key"]>([
  "project.write.readOnly",
  "project.write.diskFull",
  "project.write.readOnlyDisk",
  "project.write.busy",
  "project.write.locked",
  "project.write.legacyLock",
  "project.write.gone",
  "project.write.ioFailed",
]);

/** True when the page keeps a change main couldn't write for this problem (a disk error):
    nothing was wrong with the change, the disk refused it. */
export const keepsChange = (p: ProjectWriteProblem): boolean => KEPT.has(p.key);

/**
 * True when the change itself was refused (a bad value, a locked track, an undo that couldn't be
 * written back), not the file or the disk: a kept change refused so on Retry is dropped, and
 * `kinetic apply` names the refused call.
 */
export const refusesChange = (p: ProjectWriteProblem): boolean =>
  p.key === "project.write.refused" ||
  p.key === "project.write.trackLocked" ||
  p.key === "project.write.relock" ||
  p.key === "project.write.undoImpossible";

/** The problem a key names (a rejected call's message), or undefined for any other text. */
export function projectWriteProblemOf(key: string): ProjectWriteProblem | undefined {
  return KEYS.has(key) ? ({ key } as ProjectWriteProblem) : undefined;
}

/** The two sentences of a problem: what failed, then what to do. */
export function projectWriteParts(
  p: ProjectWriteProblem,
  /** What wasn't saved: the change as its History row names it, or a project-local setting's
      name; without one the file is named. */
  change?: string,
): {
  what: UiText<"errorWhat">;
  fix: UiText<"errorFix">;
} {
  const localWhat = (): UiText<"errorWhat"> =>
    change === undefined
      ? t("project.local.save.what")
      : t("project.local.saveNamed.what", { setting: change });
  const saveWhat = (): UiText<"errorWhat"> =>
    change === undefined
      ? t("project.write.save.what")
      : t("project.write.saveNamed.what", { name: change });
  switch (p.key) {
    case "project.write.noProject":
      return {
        what:
          change === undefined
            ? t("project.write.noProject.what")
            : t("project.write.noProjectNamed.what", { name: change }),
        fix: t("project.write.noProject.fix"),
      };
    case "project.write.unreadable":
      return { what: t("project.write.unreadable.what"), fix: t("project.write.unreadable.fix") };
    case "project.write.hasErrors":
      return { what: saveWhat(), fix: t("project.write.hasErrors.fix") };
    case "project.write.readOnly":
      return { what: t("project.write.readOnly.what"), fix: t("project.write.readOnly.fix") };
    case "project.write.diskFull":
      return { what: t("project.write.diskFull.what"), fix: t("project.write.diskFull.fix") };
    case "project.write.readOnlyDisk":
      return {
        what: t("project.write.readOnlyDisk.what"),
        fix: t("project.write.readOnlyDisk.fix"),
      };
    case "project.write.busy":
      return { what: t("project.write.busy.what"), fix: t("project.write.busy.fix") };
    case "project.write.legacyLock":
      return { what: t("project.write.legacyLock.what"), fix: t("project.write.legacyLock.fix") };
    case "project.write.locked":
      return { what: t("project.write.locked.what"), fix: t("project.write.locked.fix") };
    case "project.write.gone":
      return { what: t("project.write.gone.what"), fix: t("project.write.gone.fix") };
    case "project.write.ioFailed":
      return { what: t("project.write.ioFailed.what"), fix: t("project.write.ioFailed.fix") };
    case "project.write.failed":
      return { what: saveWhat(), fix: t("project.write.failed.fix") };
    case "project.write.changedOutside":
      if (p.relink)
        return {
          what: saveWhat(),
          fix: p.relink === "retry" ? t("import.assetChanged.retry") : t("import.assetChanged.fix"),
        };
      return {
        what: t("project.write.changedOutside.what"),
        fix: t("project.write.changedOutside.fix"),
      };
    case "project.write.prefsNotObject":
      return { what: saveWhat(), fix: t("project.write.prefsNotObject.fix") };
    case "project.write.undoImpossible":
      return {
        what: t("project.write.undoImpossible.what", { id: p.id }),
        fix: t("project.write.undoImpossible.fix"),
      };
    case "project.write.refused":
      return {
        what:
          change === undefined
            ? t("project.write.refused.what")
            : t("project.write.refusedNamed.what", { name: change }),
        fix: t("project.write.refused.fix"),
      };
    case "project.write.relock":
      return {
        what: t("project.write.relock.what", { track: p.track, change: p.change }),
        fix: t("project.write.relock.fix"),
      };
    case "project.write.trackLocked":
      return {
        what:
          change === undefined
            ? t("project.write.trackLocked.what", { track: p.name })
            : t("project.write.trackLockedNamed.what", { name: change, track: p.name }),
        fix: t("project.write.trackLocked.fix", { track: p.name }),
      };
    case "project.write.upgradeFailed":
      return { what: saveWhat(), fix: t("project.write.upgradeFailed.fix") };
    case "project.write.backupFailed":
      return { what: t("project.write.backupFailed.what"), fix: t("project.write.failed.fix") };
    case "project.readOnly.newer":
      return { what: t("project.readOnly.newer.what"), fix: t("project.readOnly.newer.fix") };
    case "project.local.unreadable":
      return { what: localWhat(), fix: t("project.local.unreadable.fix") };
    case "project.local.notFolder":
      return { what: localWhat(), fix: t("project.local.notFolder.fix") };
    case "project.local.failed":
      return { what: localWhat(), fix: t("project.local.failed.fix") };
  }
}

/** The error toast's text for a problem, in the current language. */
export function projectWriteText(
  p: ProjectWriteProblem,
  change?: string,
  refusal?: Refusal,
): UiText<"toast"> {
  if (p.key === "project.write.refused" && refusal?.code === "clip.overlap" && refusal.overlap) {
    const start = refusal.field === "from" || refusal.field === "clip.from";
    return t("app.error.toast", {
      what: t("project.write.overlap.what", refusal.overlap),
      fix:
        start && typeof refusal.accepted === "number"
          ? t("project.write.overlap.start", { frame: refusal.accepted })
          : t("project.write.overlap.fix"),
    });
  }
  const { what, fix } = projectWriteParts(p, change);
  return t("app.error.toast", {
    what,
    fix: p.key === "project.write.refused" && refusal ? oneLine(refusal.message, 200) || fix : fix,
  });
}
