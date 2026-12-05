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
import { applyJsonEdits, type JsonEdit, type JsonPath } from "./json-edit.js";
import { sameDocument } from "./operations/self-check.js";

type Obj = Record<string, unknown>;

/**
 * Edits under one object or array (its members' and items' own edits included) past this many
 * are replaced by one edit of the whole value. Each edit scans the file again, so a change that
 * touches 1000 values of a large file would freeze main; up to this many, a change keeps every
 * untouched byte (a split that trims the keys of a dozen props, a group of clips moved together).
 */
export const MAX_EDITS_PER_VALUE = 64;

const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Whether editing `a` key by key gives `b`'s key order: a changed key stays where it is, a removed
 * one goes, a new one is added last. If not, the object is replaced whole.
 */
function keyEditsKeepOrder(a: Obj, b: Obj): boolean {
  const kept = Object.keys(a).filter((k) => Object.hasOwn(b, k));
  const added = Object.keys(b).filter((k) => !Object.hasOwn(a, k));
  const want = Object.keys(b);
  const got = [...kept, ...added];
  return got.length === want.length && got.every((k, i) => k === want[i]);
}

/** Numbers the cut-and-paste slots of one diff. */
interface Slots {
  next: number;
}

/**
 * The edits that turn the value `x` at `path` into `y` (they differ), or null when it is
 * replaced whole. Recurses only where both sides are objects or both arrays.
 */
function diffValue(x: unknown, y: unknown, path: JsonPath, slots: Slots): JsonEdit[] | null {
  if (isObject(x) && isObject(y)) {
    if (!keyEditsKeepOrder(x, y)) return null;
    const inner = diffObject(x, y, path, slots);
    return inner.length > MAX_EDITS_PER_VALUE ? null : inner;
  }
  if (Array.isArray(x) && Array.isArray(y)) {
    const inner = diffArray(x, y, path, slots);
    return inner === null || inner.length > MAX_EDITS_PER_VALUE ? null : inner;
  }
  return null;
}

/** The edits for the value at `path`: its own, or one that sets it whole. */
function changeAt(x: unknown, y: unknown, path: JsonPath, slots: Slots): JsonEdit[] {
  return diffValue(x, y, path, slots) ?? [{ op: "set", path, value: y }];
}

function diffObject(a: Obj, b: Obj, path: JsonPath, slots: Slots): JsonEdit[] {
  const out: JsonEdit[] = [];
  for (const k of Object.keys(a))
    if (!Object.hasOwn(b, k)) out.push({ op: "set", path: [...path, k], value: undefined });
  for (const k of Object.keys(b)) {
    const had = Object.hasOwn(a, k);
    // key order counts: an object the file holds in another order is rewritten in the new one
    if (had && sameDocument(a[k], b[k])) continue;
    if (had) out.push(...changeAt(a[k], b[k], [...path, k], slots));
    else out.push({ op: "set", path: [...path, k], value: b[k] });
  }
  return out;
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

function diffArray(a: unknown[], b: unknown[], path: JsonPath, slots: Slots): JsonEdit[] | null {
  const aIds = idsOf(a);
  const bIds = aIds && idsOf(b);
  if (aIds && bIds) return diffById(a as Obj[], b as Obj[], aIds, bIds, path, slots);
  return diffByPlace(a, b, path, slots);
}

/**
 * Items without ids: edited in place when the length stayed, or when only the end grew or
 * shrank (the rest equal); else null (replaced whole).
 */
function diffByPlace(a: unknown[], b: unknown[], path: JsonPath, slots: Slots): JsonEdit[] | null {
  const out: JsonEdit[] = [];
  const common = Math.min(a.length, b.length);
  if (a.length !== b.length)
    for (let i = 0; i < common; i++) if (!sameDocument(a[i], b[i])) return null;
  for (let i = 0; i < common; i++)
    if (!sameDocument(a[i], b[i])) out.push(...changeAt(a[i], b[i], [...path, i], slots));
  for (let i = a.length - 1; i >= b.length; i--) out.push({ op: "remove", path, index: i });
  for (let i = a.length; i < b.length; i++) out.push({ op: "insert", path, index: i, value: b[i] });
  return out;
}

/**
 * Items matched by id. The items kept in place are a longest run already in the new order; the
 * rest of the items both sides hold are cut and pasted at their new place as their own text.
 * The edits run in an order where each index is right when it runs: removes and cuts from the
 * end, then the kept items' own edits (at their place among the kept), then inserts and pastes
 * from the start (each item before it is then in place), then the moved items' own edits.
 */
function diffById(
  a: Obj[],
  b: Obj[],
  aIds: string[],
  bIds: string[],
  path: JsonPath,
  slots: Slots,
): JsonEdit[] {
  const bAt = new Map(bIds.map((id, i) => [id, i]));
  const aAt = new Map(aIds.map((id, i) => [id, i]));
  const common = aIds.filter((id) => bAt.has(id));
  const run = longestIncreasing(common.map((id) => bAt.get(id) as number));
  const kept = new Set(common.filter((_, i) => run.has(i)));

  const out: JsonEdit[] = [];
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
    const x = a[aAt.get(id) as number];
    const y = b[bAt.get(id) as number];
    if (!sameDocument(x, y)) out.push(...changeAt(x, y, [...path, k], slots));
    k++;
  }
  for (let j = 0; j < bIds.length; j++) {
    const id = bIds[j] as string;
    if (kept.has(id)) continue;
    const slot = slotOf.get(id);
    if (slot === undefined) out.push({ op: "insert", path, index: j, value: b[j] });
    else out.push({ op: "paste", path, index: j, slot });
  }
  for (const [id] of slotOf) {
    const j = bAt.get(id) as number;
    const x = a[aAt.get(id) as number];
    if (!sameDocument(x, b[j])) out.push(...changeAt(x, b[j], [...path, j], slots));
  }
  return out;
}

/** The edits that turn the document `a` into `b`, in the order they must run. */
export function diffDocuments(a: Obj, b: Obj): JsonEdit[] {
  return diffObject(a, b, [], { next: 0 });
}

/**
 * Writes the change from `before` (what `text` holds, already parsed as one JSON object) to
 * `after` into `text` through the minimal edits, then the self-check: the text must read back as exactly `after`, key order included.
 */
export function writeDocumentChange(
  text: string,
  before: Obj,
  after: Obj,
): { text: string } | { problem: string } {
  let edits: JsonEdit[];
  try {
    edits = diffDocuments(before, after);
  } catch {
    return { problem: "The change is nested too deep to write" };
  }
  const r = applyJsonEdits(text, edits, { parsedAsObject: true });
  if ("problem" in r) return r;
  return selfCheck(r.text, after);
}

/** The self-check after every write: the values and the key order must be exactly `doc`. */
export function selfCheck(text: string, doc: Obj): { text: string } | { problem: string } {
  let written: unknown;
  try {
    written = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);
  } catch {
    return { problem: "The edit didn't give valid JSON; nothing was written" };
  }
  if (!sameDocument(written, doc))
    return { problem: "The edit didn't give the expected file; nothing was written" };
  return { text };
}
