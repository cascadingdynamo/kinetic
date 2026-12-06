/**
 * What the History panel shows, from the history's entries (ui/history.ts): one timeline of both
 * tracks, newest first; each row's source (you, an agent by its name, another program, an
 * extension), its name, and which rows choosing one would undo (its track back to it, the rule
 * `undoTo` follows). Pure, so it is tested without a window.
 */
import { currentLocale, t, type UiText, userText } from "../../../shared/strings/index.js";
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
 * How the History names an entry: an agent's own words (`title`), else its label, else what its
 * calls did (one kind by its name, several kinds together), else plainly. The one place a row's
 * name comes from (the Inspector branch's `historyLabel` takes over the first two steps when it
 * merges: extension labels and their kept English text).
 */
export function entryName(e: Pick<Entry, "by" | "calls" | "label" | "title">): UiText {
  if (e.title !== undefined) return userText(e.title);
  if (e.label !== undefined) return t(e.label);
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

/** The ids choosing entry `id` would undo: it and every later done entry of its track. */
export function wouldUndo(entries: readonly Entry[], id: number): Set<number> {
  const target = entries.find((e) => e.id === id && e.undoneSeq === undefined);
  if (!target) return new Set();
  return new Set(
    entries
      .filter((e) => e.track === target.track && e.undoneSeq === undefined && e.seq >= target.seq)
      .map((e) => e.id),
  );
}

/** A row's clock time in the current language ("12:04"). */
export function rowTime(at: number): UiText<"data"> {
  return userText(
    new Intl.DateTimeFormat(currentLocale(), { hour: "2-digit", minute: "2-digit" }).format(at),
  );
}
