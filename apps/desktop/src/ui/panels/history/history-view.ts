/**
 * What the History panel shows, from the history's entries (ui/history.ts): one timeline of both
 * tracks, newest first; each row's source (you, an agent by its name, another program, an
 * extension), its name and clock time, and the rows held in place while the pointer or the keyboard
 * is in the list. Which rows choosing one would undo is `undoToReach` (ui/history.ts), the rule
 * `undoTo` follows. An agent's request of several steps is one row (`requestGroups`, the rule
 * Undo and Redo Agent Change read too), its steps under it once opened. Pure, so it is tested
 * without a window.
 */
import { currentLocale, t, type UiText, userText } from "../../../shared/strings/index.js";
import { agentOf, type ChangeBy, type Entry, requestGroups, type Track } from "../../history.js";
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
  /** An agent's request of several steps: the row stands for its first step (choosing it undoes
      back to that) and sits at its newest step's place, with the name and time of its newest done
      step (all undone: its newest). `steps`: each a row, newest first, shown under it while
      `open`. */
  group?: { count: number; open: boolean; steps: HistoryRow[] };
  /** A step's row: the id of its group's row. */
  parent?: number;
}

export function sourceOf(by: ChangeBy): Source {
  if (by === "you") return "you";
  if (by === "outside") return "outside";
  return agentOf(by) !== undefined ? "agent" : "extension";
}

const rowOf = (e: Entry, src: NameSource): HistoryRow => ({
  id: e.id,
  track: e.track,
  source: sourceOf(e.by),
  sourceName: sourceName(e.by),
  name: entryName(e, src),
  at: e.at,
  done: e.undoneSeq === undefined,
});

/** Every entry as a row, newest first, a request of several steps as one (`open`: the group rows
    shown open, by id); `src`: where names are read from (`ui/page-names.ts`). */
export function historyRows(
  entries: readonly Entry[],
  src: NameSource = {},
  open: ReadonlySet<number> = new Set(),
): HistoryRow[] {
  const groupOf = new Map<Entry, Entry[]>();
  for (const g of requestGroups(entries))
    if (g.steps.length > 1) for (const e of g.steps) groupOf.set(e, g.steps);
  const rows: HistoryRow[] = [];
  for (const e of [...entries].reverse()) {
    const steps = groupOf.get(e);
    if (!steps) rows.push(rowOf(e, src));
    else if (steps.at(-1) === e) {
      const first = steps[0] as Entry;
      const named = steps.findLast((s) => s.undoneSeq === undefined) ?? e;
      rows.push({
        ...rowOf(named, src),
        id: first.id,
        done: first.undoneSeq === undefined,
        group: {
          count: steps.length,
          open: open.has(first.id),
          steps: [...steps].reverse().map((s) => ({ ...rowOf(s, src), parent: first.id })),
        },
      });
    }
  }
  return rows;
}

/** The rows in the list: each, then an open group's steps under it. */
export function visibleRows(rows: readonly HistoryRow[]): HistoryRow[] {
  return rows.flatMap((r) => (r.group?.open ? [r, ...r.group.steps] : [r]));
}

/** A row's own key in the list: a group row and its first step's row stand for one entry. */
export const rowKey = (r: HistoryRow): string =>
  r.parent === undefined ? String(r.id) : `${r.parent}/${r.id}`;

const rowWords = (r: HistoryRow) => ({ name: r.name, source: r.sourceName, time: rowTime(r.at) });

/** A row's accessible name: a group's says how many changes and whose. */
export function rowLabel(r: HistoryRow): UiText<"aria"> {
  return r.group
    ? t("history.group.name", { ...rowWords(r), count: r.group.count })
    : t("history.row.name", rowWords(r));
}

/** An undone row's accessible name. */
export function rowUndoneLabel(r: HistoryRow): UiText<"aria"> {
  return r.group
    ? t("history.group.undone", { ...rowWords(r), count: r.group.count })
    : t("history.row.undone", rowWords(r));
}

/** A row's strike (`data-struck`) in an undo preview: "true", choosing the aimed-at row undoes
    it; "also", the other side's change Undo would ask about. A group row, as any of its steps. */
export function rowStruck(
  r: HistoryRow,
  reach: { chosen: ReadonlySet<number>; others?: ReadonlySet<number> | undefined },
): "true" | "also" | undefined {
  const ids = r.group ? r.group.steps.map((s) => s.id) : [r.id];
  if (ids.some((id) => reach.chosen.has(id))) return "true";
  return ids.some((id) => reach.others?.has(id)) ? "also" : undefined;
}

/**
 * The row with the list's one tab stop: the one the keyboard was on (`current`, its `rowKey`),
 * else the newest done, else the first.
 */
export function tabStop(
  rows: readonly HistoryRow[],
  current: string | null,
): HistoryRow | undefined {
  return rows.find((r) => rowKey(r) === current) ?? rows.find((r) => r.done) ?? rows[0];
}

/**
 * What a key does on row `at` of `nav` (the rows in the list, done and undone, in order), as a
 * tree: Up, Down, Home and End move; Right opens a group, or on an open one moves into its
 * steps; Left closes it, or on a step moves to its group. Undefined: not the list's key here.
 */
export function historyKey(
  key: string,
  at: HistoryRow,
  nav: readonly HistoryRow[],
): { to?: HistoryRow; open?: number; close?: number } | undefined {
  const i = nav.indexOf(at);
  const to = (r: HistoryRow | undefined) => (r ? { to: r } : {});
  switch (key) {
    case "ArrowDown":
      return to(nav[i + 1]);
    case "ArrowUp":
      return to(i > 0 ? nav[i - 1] : undefined);
    case "Home":
      return to(nav[0]);
    case "End":
      return to(nav.at(-1));
    // elsewhere Right and Left stay the app's (a frame step)
    case "ArrowRight":
      if (!at.group) return undefined;
      return at.group.open
        ? to(nav[i + 1]?.parent === at.id ? nav[i + 1] : undefined)
        : { open: at.id };
    case "ArrowLeft":
      if (at.parent !== undefined) return to(nav.find((r) => r.group && r.id === at.parent));
      return at.group?.open ? { close: at.id } : undefined;
    default:
      return undefined;
  }
}

/**
 * The rows to show while the pointer or the keyboard is in the list: the rows shown, in their
 * places, as shown (name, time, a group or not), with each one's state now. A change that arrived
 * waits, a group's new step too (a row neither turns into a group nor takes the new step's name);
 * a row that went (a new change dropped an undone one) stays, as undone, so no row moves
 * under the pointer. A group is open as the user left it (`open`, as `historyRows` takes it), even
 * when its request has shrunk to one step or went. The panel shows `live` again once the pointer
 * and the keyboard leave.
 */
export function heldRows(
  shown: readonly HistoryRow[],
  live: readonly HistoryRow[],
  open: ReadonlySet<number>,
): HistoryRow[] {
  const now = new Map(live.map((r) => [r.id, r]));
  return shown.map((was) => {
    const r = now.get(was.id);
    const row = r ? { ...was, done: r.done } : gone(was);
    if (!was.group) return row;
    // its steps wait too; opened or closed by the user's click or key, at once
    const steps = keepPlaces(
      was.group.steps,
      r ? (r.group?.steps ?? [{ ...r, parent: was.id }]) : [],
    );
    return { ...row, group: { ...was.group, open: open.has(was.id), steps } };
  });
}

const gone = (r: HistoryRow): HistoryRow => (r.done ? { ...r, done: false } : r);

/** `shown`, each row as it is in `live` now, or undone once it went. */
function keepPlaces(shown: readonly HistoryRow[], live: readonly HistoryRow[]): HistoryRow[] {
  const now = new Map(live.map((r) => [r.id, r]));
  return shown.map((r) => now.get(r.id) ?? gone(r));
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
