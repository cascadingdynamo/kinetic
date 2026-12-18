/**
 * Where an item goes back into a list with ids (tracks, a track's clips, a clip's modifiers,
 * assets): next to the items it sat between, named by id, not at an index. An undo runs on a list
 * that may have changed since, another track's change taken out or put back an item before it; an
 * index then puts it in the wrong place, the neighbours don't (#78 P2). The history asks before
 * such an undo once a neighbour was taken out or moved away since, or the list reordered
 * (`undoReach`, `besides`): the undo of that neighbour's removal, run next, couldn't tell which
 * side of the put-back item it belongs on.
 *
 * Undo-only members (`UNDO_ONLY`): agents never learn them, yet a call that names them is checked
 * like any other (`neighbourProblem`), so an invalid one is refused, never ignored.
 */
import { joined, quoted, type Sentence, say } from "@kinetic/engine";
import { idField, isObj } from "./clips.js";
import type { Refusal } from "./refusal.js";

/** The ids of the items right before and after it (null: it was first, or last). */
export interface Neighbours {
  after?: string | null;
  before?: string | null;
}

/** Marks a payload member only undo calls use: `payloadFields` leaves it out of what agents learn. */
export const UNDO_ONLY = { undoOnly: true } as const;

/** The payload members of `Neighbours`. */
export const neighbourFields = {
  after: idField.nullable().optional().meta(UNDO_ONLY),
  before: idField.nullable().optional().meta(UNDO_ONLY),
};

const idAt = (items: readonly unknown[], i: number): string | null => {
  const x = items[i];
  return isObj(x) && typeof x.id === "string" ? x.id : null;
};

const idsIn = (items: readonly unknown[]): string[] =>
  items.flatMap((x) => (isObj(x) && typeof x.id === "string" ? [x.id] : []));

/** The neighbours of `items[i]`, as its undo names them. */
export function neighboursAt(items: readonly unknown[], i: number): Required<Neighbours> {
  return { after: idAt(items, i - 1), before: idAt(items, i + 1) };
}

/** A clip's place as an undo names it: its track and its neighbours there. */
export function clipPlace(at: { track: { id: string; clips: readonly unknown[] }; ci: number }) {
  return { track: at.track.id, ...neighboursAt(at.track.clips, at.ci) };
}

/**
 * The index in `items` the item goes to. Without `after` and `before`: `n.index`, else `here`.
 * With them: right after `after`, else right before `before`, when that one is there; else first
 * or last when `after` or `before` is null (a named neighbour wins over an end: the item that was
 * first may have had one put back before it since). Undefined: the operation's default place, or
 * (with neighbours) none, which `neighbourProblem` refuses.
 */
export function placeIn(
  items: readonly unknown[],
  n: Neighbours & { index?: number },
  here?: number,
): number | undefined {
  if (n.after === undefined && n.before === undefined) return n.index ?? here;
  const at = (id: string) => items.findIndex((x) => isObj(x) && x.id === id);
  if (typeof n.after === "string" && at(n.after) >= 0) return at(n.after) + 1;
  if (typeof n.before === "string" && at(n.before) >= 0) return at(n.before);
  if (n.after === null) return 0;
  if (n.before === null) return items.length;
  return undefined;
}

/**
 * Why `n` can't place the item `self` in `items` (a `what` `where`: `clip`, ` on track "t1"`), as
 * operation `type` refuses it, or null. Refused: an index beside neighbours; a neighbour that is the item itself or another item
 * of the project (`taken`: every id it holds) that isn't in the list; neighbours that place it
 * nowhere (each one gone, no end given); `after` coming after `before`. One gone neighbour is
 * fine when the other places it: an undo's, the other one taken out since.
 */
export function neighbourProblem(
  type: string,
  items: readonly unknown[],
  n: Neighbours & { index?: number },
  self: unknown,
  taken: ReadonlySet<string>,
  what: "clip" | "track" | "modifier",
  where: Sentence,
): Refusal | null {
  if (n.after === undefined && n.before === undefined) return null;
  const ids = idsIn(items);
  const there = (f: "after" | "before") => {
    const id = n[f];
    return id === null || (id !== undefined && ids.includes(id));
  };
  const no = (field: "after" | "before"): Refusal => ({
    code: `${what}.notFound`,
    message: say`There is no ${what} ${quoted(n[field])}${where} for ${field}. ${
      ids.length === 0 ? "There are none" : say`Those there: ${joined(ids.map(quoted), ", ")}`
    }.`,
    field,
    accepted: [...ids, null],
  });
  for (const f of ["after", "before"] as const) {
    const id = n[f];
    if (typeof id === "string" && !there(f) && (id === self || taken.has(id))) return no(f);
  }
  if (!there("after") && !there("before")) return no(n.after !== undefined ? "after" : "before");
  if (n.index !== undefined)
    return {
      code: `${type}.refused`,
      message: say`Give index, or after and before, not both`,
      field: "index",
      accepted: [],
    };
  const a = typeof n.after === "string" ? ids.indexOf(n.after) : -1;
  const b = typeof n.before === "string" ? ids.indexOf(n.before) : -1;
  if (a >= 0 && b >= 0 && a >= b)
    return {
      code: `${type}.refused`,
      message: say`${what} ${quoted(n.after)} comes after ${what} ${quoted(n.before)}${where}: before must come after it`,
      field: "before",
      accepted: [ids[a + 1] ?? null],
    };
  return null;
}
