/**
 * Where an item goes back into a list with ids (tracks, a track's clips, a clip's modifiers,
 * assets, markers): next to the items it sat between, named by id. An undo runs on a list
 * that may have changed since, another track's change taken out or put back an item before it; an
 * index then puts it in the wrong place, the neighbours don't (#78 P2). The history asks before
 * such an undo once a neighbour was taken out or moved away since, or the list reordered
 * (`undoReach`, `besides`): the undo of that neighbour's removal, run next, couldn't tell which
 * side of the put-back item it belongs on.
 *
 * Undo-only members (`UNDO_ONLY`): agents never learn them, yet a call that names them is checked
 * like any other (`neighbourProblem`), so an invalid one is refused, never ignored. Markers have no
 * order: their neighbours are only a hint, which nothing asks about or refuses (`addMarker`).
 */
import { joined, quoted, type Sentence, say } from "@kinetic/engine";
import { z } from "zod";
import { findClip, findTrack, idField, isObj } from "./clips.js";
import type { Refusal } from "./refusal.js";
import type { OperationCall, ProjectDoc } from "./types.js";

/** The ids of the items right before and after it (null: it was first, or last). */
export interface Neighbours {
  after?: string | null;
  before?: string | null;
  /** Original position when the hand-written list has unusable ids (#259). */
  repairIndex?: number;
}

/** Marks a payload member only undo calls use: `payloadFields` leaves it out of what agents learn. */
export const UNDO_ONLY = { undoOnly: true } as const;

/** The payload members of `Neighbours`. */
export const neighbourFields = {
  after: idField.nullable().optional().meta(UNDO_ONLY),
  before: idField.nullable().optional().meta(UNDO_ONLY),
  repairIndex: z.number().int().min(0).optional().meta(UNDO_ONLY),
};

const idsIn = (items: readonly unknown[]): string[] =>
  items.flatMap((x) => (isObj(x) && typeof x.id === "string" ? [x.id] : []));

/** A hand-written list with missing, empty or duplicate ids can still be repaired (#259).
    Its index is exact on the original list, so History protects the whole list (`besides`). */
export function neighboursAt(items: readonly unknown[], i: number): Neighbours {
  const ids = idsIn(items);
  if (ids.length !== items.length || ids.includes("") || new Set(ids).size !== ids.length)
    return { repairIndex: i };
  return { after: ids[i - 1] ?? null, before: ids[i + 1] ?? null };
}

/** A clip's place as an undo names it: its track and its neighbours there. */
export function clipPlace(at: { track: { id: string; clips: readonly unknown[] }; ci: number }) {
  return { track: at.track.id, ...neighboursAt(at.track.clips, at.ci) };
}

/**
 * `call`, when it puts back or moves back a clip, track or modifier `doc` had, with the place it
 * had there: in a batch, the neighbours at the time of one call may be ones the batch moved.
 * The same call when that is its place already.
 */
export function placedAsIn(doc: ProjectDoc, call: OperationCall): OperationCall {
  const p = call.payload;
  if (!isObj(p)) return call;
  const among = (items: unknown, item: unknown): OperationCall => {
    const id = isObj(item) ? item.id : item;
    const list = Array.isArray(items) ? items : [];
    const i = list.findIndex((x) => isObj(x) && x.id === id);
    if (i < 0) return call;
    const { index, after, before, repairIndex, ...rest } = p;
    const place = neighboursAt(list, i);
    if (after === place.after && before === place.before && repairIndex === place.repairIndex)
      return call;
    // moveModifier needs an index beside its neighbours
    const kept = call.type === "moveModifier" ? { index } : {};
    return { ...call, payload: { ...rest, ...kept, ...place } };
  };
  switch (call.type) {
    case "restoreRemoved": {
      const inner = placedAsIn(doc, p.call as OperationCall);
      return inner === p.call ? call : { ...call, payload: { ...p, call: inner } };
    }
    case "addTrack":
      return among(doc.tracks, p.track);
    case "addMarker":
      return among(doc.markers, p.marker);
    case "moveClip":
      // one that names no neighbours keeps its place
      if (p.after === undefined && p.before === undefined) return call;
      return among(findTrack(doc, String(p.track))?.track.clips, p.clip);
    case "addClip":
      return among(findTrack(doc, String(p.track))?.track.clips, p.clip);
    case "addModifier":
    case "moveModifier":
      return among(findClip(doc, String(p.clip))?.clip.modifiers, p.modifier);
    default:
      return call;
  }
}

/**
 * Without named neighbours the item goes at the given index, a repair's saved position or `here`.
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
  if (n.after === undefined && n.before === undefined) return n.index ?? n.repairIndex ?? here;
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
  if (
    n.repairIndex !== undefined &&
    (n.index !== undefined || n.after !== undefined || n.before !== undefined)
  )
    return {
      code: `${type}.refused`,
      message: say`Give a repair position on its own`,
      field: "repairIndex",
      accepted: [],
    };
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
