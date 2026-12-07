/**
 * What the History panel shows, from the history's entries (ui/history.ts): one timeline of both
 * tracks, newest first; each row's source (you, an agent by its name, another program, an
 * extension), its name and clock time, and the rows held in place while the pointer or the keyboard
 * is in the list. Which rows choosing one would undo is `undoToReach` (ui/history.ts), the rule
 * `undoTo` follows. Pure, so it is tested without a window.
 */
import { currentLocale, type UiText, userText } from "../../../shared/strings/index.js";
import { agentOf, type ChangeBy, type Entry, type Track } from "../../history.js";
import { entryName, type NameSource, sourceName } from "../../history-names.js";

export { entryName, sourceName };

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

/** Every entry as a row, newest first; `src`: where names are read from (`ui/page-names.ts`). */
export function historyRows(entries: readonly Entry[], src: NameSource = {}): HistoryRow[] {
  return [...entries].reverse().map((e) => ({
    id: e.id,
    track: e.track,
    source: sourceOf(e.by),
    sourceName: sourceName(e.by),
    name: entryName(e, src),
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
