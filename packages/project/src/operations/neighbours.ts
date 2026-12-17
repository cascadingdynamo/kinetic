/**
 * Where an item goes back into a list with ids (tracks, a track's clips, assets): next to the
 * items it sat between, named by id, not at an index. An undo runs on a list that may have
 * changed since, another track's change taken out or put back an item before it; an index
 * then puts it in the wrong place, the neighbours don't (#78 P2). The index stays the fallback,
 * for when neither neighbour is there. The history asks before such an undo once a neighbour was
 * taken out or moved away since (`undoReach`, the `"#place"` of each).
 */
import { idField, isObj } from "./clips.js";

/** The ids of the items right before and after it (null: it was first, or last). */
export interface Neighbours {
  after?: string | null;
  before?: string | null;
}

/** The payload members of `Neighbours`. */
export const neighbourFields = {
  after: idField.nullable().optional(),
  before: idField.nullable().optional(),
};

const idAt = (items: readonly unknown[], i: number): string | null => {
  const x = items[i];
  return isObj(x) && typeof x.id === "string" ? x.id : null;
};

/** The neighbours of `items[i]`, as its undo names them. */
export function neighboursAt(items: readonly unknown[], i: number): Required<Neighbours> {
  return { after: idAt(items, i - 1), before: idAt(items, i + 1) };
}

/** A clip's place as an undo names it: its track, its index there and its neighbours. */
export function clipPlace(at: { track: { id: string; clips: readonly unknown[] }; ci: number }) {
  return { track: at.track.id, index: at.ci, ...neighboursAt(at.track.clips, at.ci) };
}

/**
 * The index in `items` the item goes to: right after `after`, else right before `before`, when
 * that one is there; else `here` (where the caller's item is now, if it is still there); else
 * first or last when `after` or `before` is null; else `index`. Undefined when none applies: the
 * operation's default place. A named neighbour wins over an end: the item that was first may
 * have had one put back before it since.
 */
export function placeIn(
  items: readonly unknown[],
  index: number | undefined,
  n: Neighbours,
  here?: number,
): number | undefined {
  const at = (id: string) => items.findIndex((x) => isObj(x) && x.id === id);
  if (typeof n.after === "string" && at(n.after) >= 0) return at(n.after) + 1;
  if (typeof n.before === "string" && at(n.before) >= 0) return at(n.before);
  if (here !== undefined) return here;
  if (n.after === null) return 0;
  if (n.before === null) return items.length;
  return index;
}

/** The neighbour an agent named that isn't in `items`, when nothing else places the item. */
export function missingNeighbour(
  items: readonly unknown[],
  index: number | undefined,
  n: Neighbours,
  here?: number,
): { field: "after" | "before"; id: string } | null {
  if (placeIn(items, index, n, here) !== undefined) return null;
  if (typeof n.after === "string") return { field: "after", id: n.after };
  if (typeof n.before === "string") return { field: "before", id: n.before };
  return null;
}
