/**
 * The notices main hands the UI (`settings.notice`, `settings.onNotice`): one toast each. Main sends
 * strings keys, never text, so the UI shows them in its own language (owner decision 3 of the
 * settings plan). `noticeText` is the only place a notice becomes words. Shared by main, preload
 * and UI: no Node, no electron.
 */
import { t, type UiText } from "./strings/index.js";

/**
 * One notice. `reason` (plain English, such as "the disk is full") is for the diagnostics log
 * only: the toast stays one short line.
 */
export type Notice =
  | { key: "settings.notice.reset" }
  | { key: "settings.notice.unreadable"; reason?: string }
  | { key: "settings.notice.notUpdated"; reason?: string }
  | { key: "settings.notice.badValues" }
  | { key: "settings.notice.saveFailed" }
  | { key: "app.notice.restarted" };

/** The same notice (its log reason aside): one already waiting isn't queued twice. */
export function sameNotice(a: Notice, b: Notice): boolean {
  return a.key === b.key;
}

/** The toast text of a notice, in the current language. */
export function noticeText(n: Notice): UiText<"toast"> {
  switch (n.key) {
    case "settings.notice.reset":
      return t("settings.notice.reset");
    case "settings.notice.unreadable":
      return t("settings.notice.unreadable");
    case "settings.notice.notUpdated":
      return t("settings.notice.notUpdated");
    case "settings.notice.badValues":
      return t("settings.notice.badValues");
    case "settings.notice.saveFailed":
      return t("settings.notice.saveFailed");
    case "app.notice.restarted":
      return t("app.notice.restarted");
  }
}
