/**
 * The text diff (moved out of `operations/index.ts`, plan redo-better #4): turns the document
 * before an operation and the one after it into the smallest list of JSON edits, so writing the
 * change leaves every other byte of a hand-written project.json as it was.
 *
 * Objects are edited key by key. Arrays whose items are all objects with a unique string `id`
 * (tracks, clips, modifiers, keys, assets) are matched by id: an item that is gone is removed, a
 * new one is inserted in the style of its neighbours, a kept one is edited in place, and one that
 * changed place is moved as its own text, byte for byte. Other arrays are edited item by item
 * when only their ends grew or shrank or their length stayed; anything else is replaced whole.
 * After the edits, the self-check reads the text back: it must be exactly the operation's
 * document, key order included, or nothing is written.
 */
import { type Sentence, say } from "@kinetic/engine";
import { applyJsonEdits, type JsonEdit, type JsonPath } from "./json-edit.js";
import { sameDocument } from "./operations/self-check.js";

type Obj = Record<string, unknown>;

/**
 * An object, or a list without ids, whose own members or items changed in more than this many
 * places (each moved, added, taken out or edited inside) is replaced by one edit of the whole
 * value: it is mostly new, and the edits stay few. The count is per value, never the edits nested
 * below it, so many small changes spread over a project (every clip of three tracks moved by a
 * frame) keep every untouched byte. A list with ids (tracks, clips, keys, modifiers, assets) is
 * never replaced whole for this: its unchanged items keep their bytes however many others
 * changed.
 */
export const MAX_EDITS_PER_VALUE = 64;

const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * What one diff keeps: the cut-and-paste slots, and the items that move from one list to a
 * sibling list (a clip to another track): by the path of the list they go to, as the diff of
 * its parent array finds it, the slot each was cut into and its value before.
 */
interface Slots {
  next: number;
  incoming: Map<string, Map<string, { slot: number; was: Obj }>>;
}

/** A value's edits, and how many of its own members or items they change (0 for a list with
    ids: never capped). */
type Diff = { edits: JsonEdit[]; places: number };

/**
 * The edits that turn the value `x` at `path` into `y` (they differ), or null when it is
 * replaced whole. Recurses only where both sides are objects or both arrays.
 */
function diffValue(x: unknown, y: unknown, path: JsonPath, slots: Slots): JsonEdit[] | null {
  let d: Diff | null = null;
  if (isObject(x) && isObject(y)) d = diffObject(x, y, path, slots);
  else if (Array.isArray(x) && Array.isArray(y)) d = diffArray(x, y, path, slots);
  return d === null || d.places > MAX_EDITS_PER_VALUE ? null : d.edits;
}

/** The edits for the value at `path`: its own, or one that sets it whole. */
function changeAt(x: unknown, y: unknown, path: JsonPath, slots: Slots): JsonEdit[] {
  return diffValue(x, y, path, slots) ?? [{ op: "set", path, value: y }];
}

/**
 * Members are matched by key. The members kept in place are a longest run already in the new
 * order; the rest of the members both sides hold are cut and pasted at their new place as their
 * own text, and a new member goes at its place. Paths name members by key, so only the places of
 * the pastes and new members depend on the order the edits run in: removes and cuts first, then
 * pastes and new members from the first place on, then the kept and moved members' own edits.
 */
function diffObject(a: Obj, b: Obj, path: JsonPath, slots: Slots): Diff {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  const bAt = new Map(bKeys.map((k, i) => [k, i]));
  const common = aKeys.filter((k) => bAt.has(k));
  const run = longestIncreasing(common.map((k) => bAt.get(k) as number));
  const kept = new Set(common.filter((_, i) => run.has(i)));

  const out: JsonEdit[] = [];
  let places = 0;
  const slotOf = new Map<string, number>();
  for (const k of aKeys) {
    if (!bAt.has(k)) out.push({ op: "set", path: [...path, k], value: undefined });
    else if (!kept.has(k)) {
      const slot = slots.next++;
      slotOf.set(k, slot);
      out.push({ op: "cutMember", path: [...path, k], slot });
    } else continue;
    places++;
  }
  for (let j = 0; j < bKeys.length; j++) {
    const k = bKeys[j] as string;
    if (kept.has(k)) continue;
    const slot = slotOf.get(k);
    if (slot === undefined) {
      out.push({ op: "set", path: [...path, k], value: b[k], index: j });
      places++;
    } else out.push({ op: "pasteMember", path: [...path, k], index: j, slot });
  }
  for (const k of bKeys) {
    if (!Object.hasOwn(a, k) || sameDocument(a[k], b[k])) continue;
    out.push(...changeAt(a[k], b[k], [...path, k], slots));
    if (kept.has(k)) places++;
  }
  return { edits: out, places };
}

/** The items' ids, when every item is an object with a string id and no id is there twice. */
function idsOf(items: readonly unknown[]): string[] | null {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    if (!isObject(it) || typeof it.id !== "string" || seen.has(it.id)) return null;
    seen.add(it.id);
    ids.push(it.id);
  }
  return ids;
}

/** The indexes (into `seq`) of one longest strictly increasing run of `seq`'s values. */
function longestIncreasing(seq: readonly number[]): Set<number> {
  const tails: number[] = []; // index into seq of the smallest tail of each length
  const prev: number[] = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    const v = seq[i] as number;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((seq[tails[mid] as number] as number) < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1] as number;
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i] as number) keep.add(i);
  return keep;
}

function diffArray(a: unknown[], b: unknown[], path: JsonPath, slots: Slots): Diff | null {
  const aIds = idsOf(a);
  const bIds = aIds && idsOf(b);
  const incoming = slots.incoming.get(pathKey(path));
  if (aIds && bIds) return diffById(a as Obj[], b as Obj[], aIds, bIds, path, slots, incoming);
  return diffByPlace(a, b, path, slots);
}

/**
 * Items without ids: edited in place when the length stayed, or when only the end grew or
 * shrank (the rest equal); else null (replaced whole).
 */
function diffByPlace(a: unknown[], b: unknown[], path: JsonPath, slots: Slots): Diff | null {
  const out: JsonEdit[] = [];
  let places = 0;
  const common = Math.min(a.length, b.length);
  if (a.length !== b.length)
    for (let i = 0; i < common; i++) if (!sameDocument(a[i], b[i])) return null;
  for (let i = 0; i < common; i++)
    if (!sameDocument(a[i], b[i])) {
      out.push(...changeAt(a[i], b[i], [...path, i], slots));
      places++;
    }
  for (let i = a.length - 1; i >= b.length; i--) out.push({ op: "remove", path, index: i });
  for (let i = a.length; i < b.length; i++) out.push({ op: "insert", path, index: i, value: b[i] });
  return { edits: out, places: places + Math.abs(a.length - b.length) };
}

const pathKey = (path: JsonPath): string => JSON.stringify(path);

/**
 * Items of sibling lists that move from one list to another: for each key under which the
 * items `a` and `b` both hold (by id) keep a list of objects with ids, unique across all those
 * lists on each side, the items whose holder changed. Each is cut from its list first (where it
 * is in `a`, before any other edit of these items), and its new list's diff pastes it: a clip
 * moved to another track keeps its bytes.
 */
function crossMoves(
  a: Obj[],
  b: Obj[],
  aIds: string[],
  bAt: Map<string, number>,
  path: JsonPath,
  slots: Slots,
): {
  cuts: JsonEdit[];
  left: Map<string, Set<string>>;
  arriving: Map<string, Map<string, Map<string, { slot: number; was: Obj }>>>;
} | null {
  const both = aIds.filter((id) => bAt.has(id));
  if (both.length < 2) return null;
  const keys = new Set<string>();
  for (const id of both) {
    const x = a[aIds.indexOf(id)] as Obj;
    const y = b[bAt.get(id) as number] as Obj;
    for (const k of Object.keys(x)) if (Array.isArray(x[k]) && Array.isArray(y[k])) keys.add(k);
  }
  const cuts: JsonEdit[] = [];
  // by holder id: the ids that leave its list under each key
  const left = new Map<string, Set<string>>();
  // by holder id, then key: the items that arrive in its list
  const arriving = new Map<string, Map<string, Map<string, { slot: number; was: Obj }>>>();
  for (const k of keys) {
    const holderA = new Map<string, { holder: string; index: number; was: Obj }>();
    const holderB = new Map<string, string>();
    let unique = true;
    for (const [side, items, ids] of [
      ["a", a, aIds],
      ["b", b, null],
    ] as const) {
      for (let i = 0; i < items.length && unique; i++) {
        const holder = items[i] as Obj;
        const hid = ids ? (ids[i] as string) : (holder.id as string);
        const list = holder[k];
        if (!Array.isArray(list)) continue;
        const listIds = idsOf(list);
        if (!listIds) {
          unique = false;
          break;
        }
        listIds.forEach((id, index) => {
          const seen = side === "a" ? holderA.has(id) : holderB.has(id);
          if (seen) unique = false;
          else if (side === "a") holderA.set(id, { holder: hid, index, was: list[index] as Obj });
          else holderB.set(id, hid);
        });
      }
    }
    if (!unique) continue;
    const moving: { holder: string; index: number; id: string }[] = [];
    for (const [id, from] of holderA) {
      const to = holderB.get(id);
      if (to === undefined || to === from.holder) continue;
      // both holders on both sides: a new holder is written whole, a removed one goes whole
      if (!bAt.has(from.holder) || !bAt.has(to) || !aIds.includes(to)) continue;
      moving.push({ holder: from.holder, index: from.index, id });
    }
    // from the end of each list, so each index is right when it runs
    moving.sort((p, q) =>
      p.holder === q.holder ? q.index - p.index : p.holder < q.holder ? -1 : 1,
    );
    for (const m of moving) {
      const slot = slots.next++;
      const from = holderA.get(m.id) as { holder: string; index: number; was: Obj };
      cuts.push({ op: "cut", path: [...path, aIds.indexOf(m.holder), k], index: m.index, slot });
      const gone = left.get(`${m.holder}\u0000${k}`) ?? new Set<string>();
      gone.add(m.id);
      left.set(`${m.holder}\u0000${k}`, gone);
      const to = holderB.get(m.id) as string;
      const byKey = arriving.get(to) ?? new Map<string, Map<string, { slot: number; was: Obj }>>();
      const into = byKey.get(k) ?? new Map<string, { slot: number; was: Obj }>();
      into.set(m.id, { slot, was: from.was });
      byKey.set(k, into);
      arriving.set(to, byKey);
    }
  }
  return cuts.length > 0 ? { cuts, left, arriving } : null;
}

/** `x` without the items that left its lists (they were cut already). */
function without(x: Obj, id: string, left: Map<string, Set<string>>): Obj {
  let out = x;
  for (const k of Object.keys(x)) {
    const gone = left.get(`${id}\u0000${k}`);
    if (!gone) continue;
    if (out === x) out = { ...x };
    out[k] = (x[k] as Obj[]).filter((it) => !gone.has(it.id as string));
  }
  return out;
}

/**
 * Items matched by id. When the same items only changed order, one `reorder` edit puts each at
 * its place as its own text. Otherwise the items kept in place are a longest run already in the
 * new order; the rest of the items both sides hold are cut and pasted at their new place as
 * their own text.
 * The edits run in an order where each index is right when it runs: items moving between the
 * items' own lists first (`crossMoves`), then removes and cuts from the end, then the kept items'
 * own edits (at their place among the kept), then inserts and pastes from the start (each item
 * before it is then in place, an item arriving from a sibling list pasted too), then the moved
 * and arrived items' own edits.
 */
function diffById(
  a: Obj[],
  b: Obj[],
  aIds: string[],
  bIds: string[],
  path: JsonPath,
  slots: Slots,
  incoming: Map<string, { slot: number; was: Obj }> | undefined,
): Diff {
  const bAt = new Map(bIds.map((id, i) => [id, i]));
  const aAt = new Map(aIds.map((id, i) => [id, i]));
  const common = aIds.filter((id) => bAt.has(id));
  const run = longestIncreasing(common.map((id) => bAt.get(id) as number));
  const kept = new Set(common.filter((_, i) => run.has(i)));
  const cross = crossMoves(a, b, aIds, bAt, path, slots);

  // a list whose items only changed order: one edit puts them in place, each as its own bytes,
  // then each item's own edits at its new place (cutting and pasting each would scan the list
  // twice per item: a whole file for the tracks)
  if (
    !cross &&
    !incoming &&
    kept.size < aIds.length &&
    aIds.length === bIds.length &&
    common.length === aIds.length
  ) {
    const out: JsonEdit[] = [
      { op: "reorder", path, order: bIds.map((id) => aAt.get(id) as number) },
    ];
    for (let j = 0; j < bIds.length; j++) {
      const id = bIds[j] as string;
      const x = a[aAt.get(id) as number];
      if (!sameDocument(x, b[j])) out.push(...changeAt(x, b[j], [...path, j], slots));
    }
    return { edits: out, places: 0 };
  }
  const out: JsonEdit[] = cross ? [...cross.cuts] : [];
  const before = (id: string): Obj => {
    const x = a[aAt.get(id) as number] as Obj;
    return cross ? without(x, id, cross.left) : x;
  };
  /** The item's own edits at `at`, with the items arriving in its lists. */
  const editsOf = (id: string, at: JsonPath): JsonEdit[] => {
    const x = before(id);
    const y = b[bAt.get(id) as number];
    const arrive = cross?.arriving.get(id);
    if (!arrive && sameDocument(x, y)) return [];
    for (const [k, items] of arrive ?? []) slots.incoming.set(pathKey([...at, k]), items);
    try {
      return changeAt(x, y, at, slots);
    } finally {
      for (const k of arrive?.keys() ?? []) slots.incoming.delete(pathKey([...at, k]));
    }
  };
  const slotOf = new Map<string, number>();
  for (let i = aIds.length - 1; i >= 0; i--) {
    const id = aIds[i] as string;
    if (!bAt.has(id)) out.push({ op: "remove", path, index: i });
    else if (!kept.has(id)) {
      const slot = slots.next++;
      slotOf.set(id, slot);
      out.push({ op: "cut", path, index: i, slot });
    }
  }
  let k = 0;
  for (const id of aIds) {
    if (!kept.has(id)) continue;
    out.push(...editsOf(id, [...path, k]));
    k++;
  }
  const arrived: string[] = [];
  for (let j = 0; j < bIds.length; j++) {
    const id = bIds[j] as string;
    if (kept.has(id)) continue;
    const slot = slotOf.get(id);
    const from = slot === undefined && !aAt.has(id) ? incoming?.get(id) : undefined;
    if (slot !== undefined) out.push({ op: "paste", path, index: j, slot });
    else if (from) {
      out.push({ op: "paste", path, index: j, slot: from.slot });
      arrived.push(id);
    } else {
      out.push({ op: "insert", path, index: j, value: b[j] });
    }
  }
  for (const [id] of slotOf) out.push(...editsOf(id, [...path, bAt.get(id) as number]));
  for (const id of arrived) {
    const j = bAt.get(id) as number;
    const was = incoming?.get(id)?.was as Obj;
    if (!sameDocument(was, b[j])) out.push(...changeAt(was, b[j], [...path, j], slots));
  }
  // a list with ids is edited item by item however many changed: unchanged items stay as written
  return { edits: out, places: 0 };
}

/** The edits that turn the document `a` into `b`, in the order they must run. */
export function diffDocuments(a: Obj, b: Obj): JsonEdit[] {
  return diffObject(a, b, [], { next: 0, incoming: new Map() }).edits;
}

/**
 * Writes the change from `before` (what `text` holds, already parsed as one JSON object) to
 * `after` into `text` through the minimal edits, then the self-check: the text must read back as exactly `after`, key order included.
 */
export function writeDocumentChange(
  text: string,
  before: Obj,
  after: Obj,
): { text: string } | { problem: Sentence } {
  let edits: JsonEdit[];
  try {
    edits = diffDocuments(before, after);
  } catch {
    return { problem: say`The change is nested too deep to write` };
  }
  const r = applyJsonEdits(text, edits, { parsedAsObject: true });
  if ("problem" in r) return r;
  return selfCheck(r.text, after);
}

/** The self-check after every write: the values and the key order must be exactly `doc`. */
export function selfCheck(text: string, doc: Obj): { text: string } | { problem: Sentence } {
  let written: unknown;
  try {
    written = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text) as unknown;
  } catch {
    return { problem: say`The edit didn't give valid JSON; nothing was written` };
  }
  if (!sameDocument(written, doc))
    return { problem: say`The edit didn't give the expected file; nothing was written` };
  return { text };
}
