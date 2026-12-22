/**
 * The notices main hands the UI (`settings.notice`, `settings.onNotice`), and the page's own
 * language notice (ui/settings/language.ts): one toast each. Main sends
 * strings keys, never text, so the UI shows them in its own language (owner decision 3 of the
 * settings plan). `noticeText` is the only place a notice becomes words. Shared by main, preload
 * and UI: no Node, no electron.
 */
import { t, type UiText } from "./strings/index.js";

/** The editor page itself cannot start. Main shows the system error box in its default language. */
export function restartFailure() {
  return { title: t("app.startFailed"), message: t("app.restartFailed") };
}

/**
 * One notice. `reason` (plain English, such as "the disk is full") is for the diagnostics log
 * only: the toast stays one short line.
 */
export type Notice =
  // `file`: the settings file's name; `kept`: its damaged copy's name, or where changes went
  | { key: "settings.notice.reset"; file: string; kept: string }
  | { key: "settings.notice.resetNotKept"; file: string }
  | { key: "settings.notice.backupUsed" }
  | { key: "settings.notice.backupUnsaved" }
  | { key: "settings.notice.locked"; file: string }
  | { key: "settings.notice.pendingStale"; file: string; kept: string }
  | { key: "settings.notice.unreadable"; reason?: string }
  | { key: "settings.notice.notUpdated"; reason?: string }
  | { key: "settings.notice.skipped"; count: number; kept: string }
  | { key: "settings.notice.badValues"; count: number }
  | { key: "settings.notice.agentsChoose" }
  | { key: "settings.notice.outsideFilesReset" }
  | { key: "settings.notice.saveFailed" }
  | { key: "app.notice.restarted" }
  | { key: "app.notice.crashClosed"; project: string }
  // Kinetic's own folder (the profile, its diagnostics folder) can't be written: no session log,
  // crash reports or "closed unexpectedly" record this run
  | { key: "app.notice.notLogged"; reason?: string }
  // the open project's .kinetic/prefs.json (main/project-local.ts), left as it is
  | { key: "project.local.notice.damaged" }
  | { key: "project.local.notice.unreadable" }
  // from the page itself (ui/settings/language.ts): `language` is that language's own name
  | { key: "settings.notice.languageUnavailable"; language: string };

/** The file a notice names, if it names one. */
const fileOf = (n: Notice): string | undefined => ("file" in n ? n.file : undefined);

/** The same notice (its log reason aside): one already waiting isn't queued twice. The same kind
    about two files (settings.json and state.json both reset at one start) is two notices. */
export function sameNotice(a: Notice, b: Notice): boolean {
  return a.key === b.key && fileOf(a) === fileOf(b);
}

/** The toast text of a notice, in the current language. */
export function noticeText(n: Notice): UiText<"toast"> {
  switch (n.key) {
    case "settings.notice.reset":
      return t("settings.notice.reset", { file: n.file, kept: n.kept });
    case "settings.notice.resetNotKept":
      return t("settings.notice.resetNotKept", { file: n.file });
    case "settings.notice.backupUsed":
      return t("settings.notice.backupUsed");
    case "settings.notice.backupUnsaved":
      return t("settings.notice.backupUnsaved");
    case "settings.notice.locked":
      return t("settings.notice.locked", { file: n.file });
    case "settings.notice.pendingStale":
      return t("settings.notice.pendingStale", { file: n.file, kept: n.kept });
    case "settings.notice.unreadable":
      return t("settings.notice.unreadable");
    case "settings.notice.notUpdated":
      return t("settings.notice.notUpdated");
    case "settings.notice.skipped":
      return t("settings.notice.skipped", { count: n.count, kept: n.kept });
    case "settings.notice.badValues":
      return t("settings.notice.badValues", { count: n.count });
    case "settings.notice.agentsChoose":
      return t("settings.notice.agentsChoose");
    case "settings.notice.outsideFilesReset":
      return t("settings.notice.outsideFilesReset");
    case "settings.notice.saveFailed":
      return t("settings.notice.saveFailed");
    case "app.notice.restarted":
      return t("app.notice.restarted");
    case "app.notice.crashClosed":
      return t("app.notice.crashClosed", { project: n.project });
    case "app.notice.notLogged":
      return t("app.notice.notLogged");
    case "project.local.notice.damaged":
      return t("project.local.notice.damaged");
    case "project.local.notice.unreadable":
      return t("project.local.notice.unreadable");
    case "settings.notice.languageUnavailable":
      return t("settings.notice.languageUnavailable", { language: n.language });
  }
}
