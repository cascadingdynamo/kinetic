/**
 * What the History panel shows, from the history's entries (ui/history.ts): one timeline of both
 * tracks, newest first; each row's source (you, an agent by its name, another program, an
 * extension), its name and clock time, and the rows held in place while the pointer or the keyboard
 * is in the list. Which rows choosing one would undo is `undoToReach` (ui/history.ts), the rule
 * `undoTo` follows. Pure, so it is tested without a window.
 */
import { currentLocale, t, type UiText, userText } from "../../../shared/strings/index.js";
import { historyLabel } from "../../extension-api/host.js";
import { agentOf, type ChangeBy, type Entry, type Track } from "../../history.js";

export type Source = "you" | "agent" | "outside" | "extension";

export interface HistoryRow {
  id: number;
  track: Track;
  source: Source;
  /** Who made it, in words: the source icon's tooltip and part of the row's name. */
  sourceName: UiText<"tooltip">;
  /** What it did. */
  name: UiText;
  /** When it was made (ms). */
  at: number;
  /** Not undone (an undone row stays, dimmed, for Redo). */
  done: boolean;
}

export function sourceOf(by: ChangeBy): Source {
  if (by === "you") return "you";
  if (by === "outside") return "outside";
  return agentOf(by) !== undefined ? "agent" : "extension";
}

export function sourceName(by: ChangeBy): UiText<"tooltip"> {
  const agent = agentOf(by);
  if (agent !== undefined) return t("history.source.agent", { name: agent });
  if (by === "you") return t("history.source.you");
  if (by === "outside") return t("history.source.outside");
  return t("history.source.extension", { name: by.slice("extension:".length) });
}

/** An edit operation's name in the History, by its type (the internal ones have none). */
const OP_NAMES: Record<string, () => UiText<"label">> = {
  addAsset: () => t("history.op.addAsset"),
  addClip: () => t("history.op.addClip"),
  addModifier: () => t("history.op.addModifier"),
  addTrack: () => t("history.op.addTrack"),
  moveClip: () => t("history.op.moveClip"),
  moveModifier: () => t("history.op.moveModifier"),
  muteCheck: () => t("history.op.muteCheck"),
  unmuteCheck: () => t("history.op.unmuteCheck"),
  removeAsset: () => t("history.op.removeAsset"),
  removeClip: () => t("history.op.removeClip"),
  removeKeyframe: () => t("history.op.removeKeyframe"),
  removeModifier: () => t("history.op.removeModifier"),
  removeTrack: () => t("history.op.removeTrack"),
  reorderTracks: () => t("history.op.reorderTracks"),
  setAnimated: () => t("history.op.setAnimated"),
  setClipGroup: () => t("history.op.setClipGroup"),
  setClipMeta: () => t("history.op.setClipMeta"),
  setKeyframe: () => t("history.op.setKeyframe"),
  setModifierEnabled: () => t("history.op.setModifierEnabled"),
  setProjectPref: () => t("history.op.setProjectPref"),
  setProp: () => t("history.op.setProp"),
  setTrackMeta: () => t("history.op.setTrackMeta"),
  splitClip: () => t("history.op.splitClip"),
  trimClip: () => t("history.op.trimClip"),
  updateSettings: () => t("history.op.updateSettings"),
};

/**
 * How the History names an entry: an agent's own words (`title`), else its label (`historyLabel`:
 * Kinetic's or an extension's key in the language shown, or its kept English text once the
 * extension's strings are gone), else what its calls did (one kind by its name, several kinds
 * together), else plainly. The one place a row's name comes from.
 */
export function entryName(
  e: Pick<Entry, "by" | "calls" | "label" | "labelText" | "title">,
): UiText {
  const own = historyLabel(e);
  if (own !== undefined) return userText(own);
  const types = new Set(e.calls.map((c) => c.type));
  if (types.size > 1) return t("history.op.several");
  const [only] = types;
  if (only !== undefined) return OP_NAMES[only]?.() ?? t("history.op.other");
  return e.by === "outside" ? t("history.op.outside") : t("history.op.other");
}

/** Every entry as a row, newest first. */
export function historyRows(entries: readonly Entry[]): HistoryRow[] {
  return [...entries].reverse().map((e) => ({
    id: e.id,
    track: e.track,
    source: sourceOf(e.by),
    sourceName: sourceName(e.by),
    name: entryName(e),
    at: e.at,
    done: e.undoneSeq === undefined,
  }));
}

/**
 * The rows to show while the pointer or the keyboard is in the list: the rows shown, in their
 * places, with each one's state now. A change that arrived waits; a row that went (a new change
 * dropped an undone one) stays, as not a control, so no row moves under the pointer. The panel
 * shows `live` again once the pointer and the keyboard leave.
 */
export function heldRows(shown: readonly HistoryRow[], live: readonly HistoryRow[]): HistoryRow[] {
  const now = new Map(live.map((r) => [r.id, r]));
  return shown.map((r) => now.get(r.id) ?? (r.done ? { ...r, done: false } : r));
}

const timeFormat = () =>
  new Intl.DateTimeFormat(currentLocale(), { hour: "numeric", minute: "2-digit" });

/** A row's clock time in the current language ("9:04 AM", "09:04" where clocks write it so). */
export function rowTime(at: number): UiText<"data"> {
  return userText(timeFormat().format(at));
}

/** The characters the widest time of the current language's format takes ("12:59 PM": 8, "23:59":
    5): the time column's width, so it holds no more room than its format needs. */
export function timeChars(): number {
  const f = timeFormat();
  return Math.max(
    f.format(new Date(2026, 0, 1, 12, 59)).length,
    f.format(new Date(2026, 0, 1, 23, 59)).length,
  );
}
