/**
 * Walks over parsed JSON values, one module for every place that copies or measures one: they
 * never go through JSON text (#264) and never recurse, so a value nested however deep can't
 * overflow the stack (#263).
 */

import { pathText, type Sentence, say } from "./quote.js";

type Obj = Record<string, unknown>;

/** Sets an own member, even one named `__proto__`, as JSON.parse does. */
function put(o: Obj | unknown[], k: string | number, v: unknown): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

/**
 * A structural copy of a parsed JSON value: every array and object new, everything else as it
 * is. Unlike a copy through JSON text it keeps -0 (JSON writes it as 0) and an own `__proto__`
 * member (assignment would set the prototype instead), so the copy is the very value the file
 * held. Objects come out plain (Object's prototype); key order is kept. A loop, not recursion.
 */
export function copyJson<T>(v: T): T {
  if (typeof v !== "object" || v === null) return v;
  const root: Obj | unknown[] = Array.isArray(v) ? [] : {};
  const stack: [unknown, Obj | unknown[]][] = [[v, root]];
  while (stack.length > 0) {
    const [from, to] = stack.pop() as [unknown, Obj | unknown[]];
    const entries: [string | number, unknown][] = Array.isArray(from)
      ? from.map((x, i) => [i, x])
      : Object.entries(from as Obj);
    for (const [k, x] of entries) {
      if (typeof x !== "object" || x === null) {
        put(to, k, x);
        continue;
      }
      const made: Obj | unknown[] = Array.isArray(x) ? [] : {};
      put(to, k, made);
      stack.push([x, made]);
    }
  }
  return root as T;
}

/**
 * How deep user-supplied JSON may nest (#263). A walk that recurses once per level (a printer,
 * a canonical form, structured cloning across IPC, which fails between 2000 and 5000 levels)
 * would overflow the stack on a hand-written value nested thousands of levels deep. So every
 * place where such a value enters (a project file, an operation's payload, a settings file or
 * write, a batch file, a page message) refuses one deeper than this with a plain reason, and the
 * walks after it stay well inside the stack. No real project nests anywhere near this deep.
 */
export const MAX_JSON_DEPTH = 1000;

/**
 * How deep a value passed along may nest (an operation's payload, a batch, a value checked as
 * plain JSON): a few levels more than `MAX_JSON_DEPTH`, since a restore step wraps a value the
 * file held (`{ assets: [{ asset: … }] }`) and a batch wraps its payloads in a list.
 */
export const MAX_PAYLOAD_DEPTH = MAX_JSON_DEPTH + 16;

/**
 * The path to the first place in `v` nested deeper than `max` levels (object members and array
 * items each count one level; `v` itself is level 0), or null. Iterative, so it never overflows
 * however deep `v` goes, and it stops at the first place too deep. An object reached twice (a
 * shared one, in a value built in memory) is walked again only from a deeper level; one that
 * contains itself counts as too deep. Past `members` members it stops and says null: each writes
 * at least two bytes, so a caller passing half its byte cap leaves the refusal to its size check.
 * An array counts its length, holes included, so a sparse one from IPC is never walked (#78).
 */
export function tooDeepAt(
  v: unknown,
  max: number = MAX_JSON_DEPTH,
  members: number = Number.POSITIVE_INFINITY,
): (string | number)[] | null {
  interface Frame {
    v: unknown;
    depth: number;
    key: string | number;
    up: Frame | null;
  }
  const seen = new WeakMap<object, number>();
  const stack: Frame[] = [{ v, depth: 0, key: "", up: null }];
  while (stack.length > 0) {
    const f = stack.pop() as Frame;
    if (typeof f.v !== "object" || f.v === null) continue;
    if (f.depth >= max) {
      const path: (string | number)[] = [];
      for (let at: Frame | null = f; at?.up; at = at.up) path.push(at.key);
      return path.reverse();
    }
    const was = seen.get(f.v);
    if (was !== undefined && was <= f.depth) continue;
    seen.set(f.v, f.depth);
    members -= Array.isArray(f.v) ? f.v.length : 0;
    if (members < 0) return null;
    if (Array.isArray(f.v)) {
      for (let i = f.v.length - 1; i >= 0; i--)
        stack.push({ v: f.v[i], depth: f.depth + 1, key: i, up: f });
    } else {
      const entries = Object.entries(f.v);
      members -= entries.length;
      if (members < 0) return null;
      for (const [k, x] of entries) stack.push({ v: x, depth: f.depth + 1, key: k, up: f });
    }
  }
  return null;
}

/**
 * The plain reason `v` is refused for nesting too deep (`what` names it: "project.json", "The
 * value of acme.view.zoom"), with where, or null (`members`: as `tooDeepAt`).
 */
export function tooDeepProblem(
  v: unknown,
  what: Sentence,
  max: number = MAX_JSON_DEPTH,
  members?: number,
): Sentence | null {
  const at = tooDeepAt(v, max, members);
  if (at === null) return null;
  // the first few steps say where it starts; the rest would only repeat
  const where =
    at.length > 0 ? say` (at ${pathText(at.slice(0, 6))}${at.length > 6 ? ".…" : ""})` : "";
  return say`${what} is nested too deep (over ${max} levels)${where}`;
}

/** UTF-8 bytes of `s` (a lone surrogate counts 3, as Node's writer replaces it). */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** The bytes of a string as JSON writes it, quotes and escapes included. */
const stringBytes = (s: string): number => utf8Length(JSON.stringify(s));

/** The most characters JSON writes for one item of a typed array, by its kind (floats: 24). */
const ITEM_CHARS: Record<string, number> = {
  Int8Array: 4,
  Uint8Array: 3,
  Uint8ClampedArray: 3,
  Int16Array: 6,
  Uint16Array: 5,
  Int32Array: 11,
  Uint32Array: 10,
};

/** At least what JSON writes for a typed array of `n` items: `{"0":…,"1":…}`, keys and all. */
function typedBytes(n: number, item: number): number {
  let keys = 0;
  for (let from = 0, digits = 1; from < n; from = from * 10 || 10, digits++)
    keys += (Math.min(n, from * 10 || 10) - from) * digits;
  return 2 + keys + n * (2 + 1 + item) + Math.max(0, n - 1);
}

/**
 * The UTF-8 bytes of `JSON.stringify(v)` for a plain JSON value, measured without writing it out,
 * or `cap + 1` as soon as it is over `cap`. A value received over IPC keeps its shared references,
 * so a few hundred bytes can stand for billions once written out: each object is measured once
 * and its size reused wherever it appears again, so the time is linear in the value as received,
 * never in its written length. For any other value structured clone carries it is never less than
 * what JSON writes: a typed array counts its most per item, without reading them; a Date and a
 * boxed primitive what they write; a Map, Set, RegExp, Error, Blob, DataView or ArrayBuffer their
 * own members (none, once cloned). What JSON can't write, or writes by code of its own, counts as
 * over `cap`: a BigInt, a cycle, a `toJSON` other than a Date's. A loop, not recursion.
 */
export function jsonBytes(v: unknown, cap: number): number {
  const over = cap + 1;
  const leaf = (x: unknown): number => {
    if (typeof x === "string") return x.length > cap ? over : stringBytes(x);
    if (typeof x === "number") return Number.isFinite(x) ? String(x).length : 4;
    if (typeof x === "boolean") return x ? 4 : 5;
    if (typeof x === "bigint") return over;
    return 4; // null, and what JSON writes as null in a list
  };
  interface Frame {
    x: object;
    members: ArrayLike<unknown>;
    i: number;
    total: number;
  }
  const size = new WeakMap<object, number>();
  const above = new Set<object>();
  const open = (x: unknown): Frame | number => {
    if (typeof x !== "object" || x === null) return leaf(x);
    const known = size.get(x);
    if (known !== undefined) return known;
    if (above.has(x)) return over;
    if (ArrayBuffer.isView(x) && !(x instanceof DataView)) {
      const kind = (x as unknown as { [Symbol.toStringTag]: string })[Symbol.toStringTag];
      if (kind.startsWith("Big")) return over;
      return typedBytes((x as unknown as ArrayLike<number>).length, ITEM_CHARS[kind] ?? 24);
    }
    if (x instanceof BigInt) return over;
    if (x instanceof String) return leaf(String(x));
    if (x instanceof Number || x instanceof Boolean) return leaf(x.valueOf());
    if (typeof (x as { toJSON?: unknown }).toJSON === "function")
      return x instanceof Date ? leaf(x.toJSON()) : over;
    const list = Array.isArray(x);
    const members: ArrayLike<unknown> = list ? x : Object.values(x);
    // brackets and commas, then each key with its colon
    let total = 2 + Math.max(0, members.length - 1);
    if (!list) for (const k of Object.keys(x)) total += stringBytes(k) + 1;
    above.add(x);
    return { x, members, i: 0, total };
  };
  const first = open(v);
  if (typeof first === "number") return Math.min(first, over);
  const stack: Frame[] = [first];
  for (;;) {
    const f = stack[stack.length - 1] as Frame;
    if (f.total > cap) return over;
    if (f.i < f.members.length) {
      const c = open(f.members[f.i++]);
      if (typeof c === "number") f.total += c;
      else stack.push(c);
      continue;
    }
    stack.pop();
    above.delete(f.x);
    size.set(f.x, f.total);
    const up = stack[stack.length - 1];
    if (!up) return f.total;
    up.total += f.total;
  }
}
