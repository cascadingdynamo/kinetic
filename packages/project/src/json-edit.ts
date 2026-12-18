/**
 * The minimal JSON edit: change one member of a JSON object, or insert, remove, replace or move
 * one item of an array, in a hand-written file and leave every other byte as it was (indent, line
 * endings, key order, spacing, a BOM, the final newline). A code-first app must not reformat the
 * user's project.json (ADR 0009). A new value is printed in the style of its neighbours, learned
 * from the file, never imposed. The text diff (`text-diff.ts`) turns a change into these edits.
 *
 * The text is checked with `JSON.parse` first, so the scanner below walks valid JSON only: it
 * finds an object's members and an array's items by their byte spans (strings with escapes,
 * nesting depth), never with a regex over JSON, and never recurses, so a deeply nested value elsewhere in the file doesn't
 * stop an edit here. (The value being written is printed recursively; `setProjectPref` caps its
 * depth at 100. `applyOperationToText` compares documents without recursion too.)
 */

import { joined, named, quoted, type Sentence, say } from "@kinetic/engine";
import { isWritableJson } from "./plain-json.js";

export type EditResult = { text: string } | { problem: Sentence };

export interface Member {
  /** The key, decoded (`"prefs"` is `prefs`). */
  key: string;
  keyStart: number;
  keyEnd: number;
  valueStart: number;
  valueEnd: number;
  /** The text between the previous comma (or the opening brace) and this key. */
  gap: string;
  /** The text between this value and the comma after it ("" for the last member). */
  tail: string;
}

export interface ObjectSpan {
  open: number;
  close: number;
  members: Member[];
}

/** How new members are written: learned from the file, never imposed. */
interface Style {
  eol: string;
  /** One level of indent; "" when the file is written on one line. */
  unit: string;
  colon: string;
  /** What follows a comma between members on one line ("" or " "). */
  sep: string;
}

const isWs = (c: string | undefined): boolean =>
  c === " " || c === "\t" || c === "\n" || c === "\r";

function skipWs(text: string, i: number): number {
  while (isWs(text[i])) i++;
  return i;
}

/** `text[i]` is an opening quote; returns the index after the closing one. */
function skipString(text: string, i: number): number {
  let from = i + 1;
  for (;;) {
    const q = text.indexOf('"', from);
    if (q < 0) throw new Error("unterminated string");
    // a quote after an odd number of backslashes is escaped
    let b = q - 1;
    while (text.charCodeAt(b) === 92) b--;
    if ((q - 1 - b) % 2 === 0) return q + 1;
    from = q + 1;
  }
}

/**
 * Returns the index after the value that starts at `i`. Iterative: no stack limit. Reads char
 * codes, and jumps over strings with `indexOf` (a scan runs over most of the file per edit).
 */
function skipValue(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c === 34) return skipString(text, i);
  if (c === 123 || c === 91) {
    let depth = 0;
    for (let k = i; k < text.length; k++) {
      const d = text.charCodeAt(k);
      if (d === 34) k = skipString(text, k) - 1;
      else if (d === 123 || d === 91) depth++;
      else if (d === 125 || d === 93) {
        depth--;
        if (depth === 0) return k + 1;
      }
    }
    throw new Error("unterminated value");
  }
  while (i < text.length && !isWs(text[i]) && text[i] !== "," && text[i] !== "}" && text[i] !== "]")
    i++;
  return i;
}

/** `text[open]` is "{"; its span and members. With `stopAt`, the scan ends at that key's member. */
function scanObject(text: string, open: number, stopAt?: string): ObjectSpan {
  if (text[open] !== "{") throw new Error("not an object");
  const members: Member[] = [];
  let gapStart = open + 1;
  let i = skipWs(text, gapStart);
  if (text[i] === "}") return { open, close: i, members };
  for (;;) {
    const keyStart = i;
    const keyEnd = skipString(text, i);
    const key = JSON.parse(text.slice(keyStart, keyEnd)) as string;
    i = skipWs(text, keyEnd);
    if (text[i] !== ":") throw new Error("expected a colon");
    const valueStart = skipWs(text, i + 1);
    const valueEnd = skipValue(text, valueStart);
    i = skipWs(text, valueEnd);
    members.push({
      key,
      keyStart,
      keyEnd,
      valueStart,
      valueEnd,
      gap: text.slice(gapStart, keyStart),
      tail: text[i] === "," ? text.slice(valueEnd, i) : "",
    });
    // a partial scan: `close` is not known, and not needed by the caller
    if (key === stopAt) return { open, close: -1, members };
    if (text[i] === "}") return { open, close: i, members };
    if (text[i] !== ",") throw new Error("expected a comma");
    gapStart = i + 1;
    i = skipWs(text, gapStart);
  }
}

export interface Item {
  start: number;
  end: number;
  /** The text between the previous comma (or the opening bracket) and this item. */
  gap: string;
  /** The text between this item and the comma after it ("" for the last item). */
  tail: string;
}

export interface ArraySpan {
  open: number;
  close: number;
  items: Item[];
}

/**
 * `text[open]` is "["; the array's span and its items, in order. With `upTo`, the scan ends at
 * that item (a partial scan: `close` is -1 when it ended early).
 */
function scanArraySpan(text: string, open: number, upTo = Number.POSITIVE_INFINITY): ArraySpan {
  if (text[open] !== "[") throw new Error("not an array");
  const items: Item[] = [];
  let gapStart = open + 1;
  let i = skipWs(text, gapStart);
  if (text[i] === "]") return { open, close: i, items };
  for (;;) {
    const start = i;
    const end = skipValue(text, i);
    i = skipWs(text, end);
    const tail = text[i] === "," ? text.slice(end, i) : "";
    items.push({ start, end, gap: text.slice(gapStart, start), tail });
    if (text[i] === "]") return { open, close: i, items };
    if (items.length > upTo) return { open, close: -1, items };
    if (text[i] !== ",") throw new Error("expected a comma");
    gapStart = i + 1;
    i = skipWs(text, gapStart);
  }
}

function scanArray(text: string, open: number): { start: number; end: number }[] {
  return scanArraySpan(text, open).items;
}

function duplicateKey(obj: ObjectSpan): string | undefined {
  const seen = new Set<string>();
  for (const m of obj.members) {
    if (seen.has(m.key)) return m.key;
    seen.add(m.key);
  }
  return undefined;
}

/** The file's style, from the top-level object: the member written last is the model. */
function fileStyle(text: string, root: ObjectSpan): Style {
  const style: Style = {
    eol: text.includes("\r\n") ? "\r\n" : "\n",
    unit: "",
    colon: ": ",
    sep: " ",
  };
  const last = root.members.at(-1);
  if (!last) return style;
  style.colon = cleanColon(text.slice(last.keyEnd, last.valueStart)) ?? ": ";
  const nl = last.gap.lastIndexOf("\n");
  if (nl >= 0) {
    style.eol = last.gap.includes("\r\n") ? "\r\n" : "\n";
    style.unit = indentOnly(last.gap.slice(nl + 1));
  } else if (root.members.length > 1) style.sep = last.gap;
  return style;
}

/** A colon with only spaces or tabs around it, as written; undefined for anything stranger. */
function cleanColon(s: string): string | undefined {
  return /^[ \t]*:[ \t]*$/.test(s) ? s : undefined;
}

const indentOnly = (s: string): string => (/^[ \t]*$/.test(s) ? s : "");

/** The indent of the line `at` is on. */
function lineIndent(text: string, at: number): string {
  let s = at;
  while (s > 0 && text[s - 1] !== "\n") s--;
  let e = s;
  while (text[e] === " " || text[e] === "\t") e++;
  return text.slice(s, e);
}

interface Print {
  /** null: on one line. */
  eol: string | null;
  unit: string;
  colon: string;
  sep: string;
  /** What stands inside the brackets of a value on one line ("" or a space). */
  pad: string;
}

/** Prints a plain-JSON value whose first line starts at `indent`. */
function print(v: unknown, indent: string, p: Print): string {
  // JSON.stringify writes -0 as 0; the file held "-0" (#264)
  if (Object.is(v, -0)) return "-0";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  const inner = indent + p.unit;
  const isArray = Array.isArray(v);
  const items = isArray
    ? (v as unknown[]).map((x) => print(x, inner, p))
    : Object.keys(v).map(
        (k) =>
          `${JSON.stringify(k)}${p.colon}${print((v as Record<string, unknown>)[k], inner, p)}`,
      );
  const [o, c] = isArray ? ["[", "]"] : ["{", "}"];
  if (items.length === 0) return `${o}${c}`;
  if (p.eol === null) return `${o}${p.pad}${items.join(`,${p.sep}`)}${p.pad}${c}`;
  return `${o}${p.eol}${inner}${items.join(`,${p.eol}${inner}`)}${p.eol}${indent}${c}`;
}

const spacesOnly = (s: string | undefined): s is string => s !== undefined && /^[ \t]*$/.test(s);

/**
 * How a value written on one line like the object or array at `start` prints: that value's own
 * colon, spacing between members and inside its brackets. Null when it spans lines or is empty
 * (nothing to learn from).
 */
function oneLineStyle(text: string, start: number, end: number, style: Style): Print | null {
  if (text.slice(start, end).includes("\n")) return null;
  let colon = style.colon;
  let first: string | undefined;
  let second: string | undefined;
  if (text[start] === "{") {
    const o = scanObject(text, start);
    const m = o.members[0];
    if (!m) return null;
    colon = cleanColon(text.slice(m.keyEnd, m.valueStart)) ?? style.colon;
    first = m.gap;
    second = o.members[1]?.gap;
  } else if (text[start] === "[") {
    const items = scanArraySpan(text, start).items;
    if (!items[0]) return null;
    first = items[0].gap;
    second = items[1]?.gap;
  } else return null;
  return {
    eol: null,
    unit: "",
    colon,
    sep: spacesOnly(second) ? second : style.sep,
    pad: spacesOnly(first) ? first : "",
  };
}

/**
 * How a value on several lines prints when it stands where the item at `model` stands (its
 * first line at `indent`): the model's own indent step and colon when it spans lines, else the
 * file's.
 */
function blockStyle(text: string, model: Item, indent: string, eol: string, style: Style): Print {
  const p: Print = { eol, unit: style.unit || "  ", colon: ": ", sep: style.sep, pad: "" };
  const c = text[model.start];
  if (c !== "{" && c !== "[") return p;
  const gaps =
    c === "{"
      ? scanObject(text, model.start).members.map((m) => m.gap)
      : scanArraySpan(text, model.start).items.map((x) => x.gap);
  const g = gaps[0];
  if (g?.includes("\n")) {
    const own = indentOnly(g.slice(g.lastIndexOf("\n") + 1));
    if (own.length > indent.length && own.startsWith(indent)) p.unit = own.slice(indent.length);
  }
  if (c === "{") {
    const m = scanObject(text, model.start).members[0];
    if (m) p.colon = cleanColon(text.slice(m.keyEnd, m.valueStart)) ?? ": ";
  }
  return p;
}

/** A place in the document: object keys and array indexes, from the top level down. */
export type JsonPath = readonly (string | number)[];

/**
 * One edit of a document's text. `set`: sets the member at `path` (a new one goes at `index`
 * among the object's members, last by default; `value` undefined removes it), or replaces the
 * item when the path ends in an index. `insert`, `remove`: an item of the array at `path`,
 * printed like its neighbours. `cut` takes an item out and keeps its text in `slot`; `paste` puts
 * that very text back in an array, at `index` (an item that moves keeps its bytes).
 * `cutMember` and `pasteMember` do the same for the member at `path` of an object: it moves to
 * `index` among the members, key and value as written.
 */
export type JsonEdit =
  | { op: "set"; path: JsonPath; value: unknown; index?: number }
  | { op: "insert"; path: JsonPath; index: number; value: unknown }
  | { op: "remove"; path: JsonPath; index: number }
  | { op: "cut"; path: JsonPath; index: number; slot: number }
  | { op: "paste"; path: JsonPath; index: number; slot: number }
  | { op: "cutMember"; path: JsonPath; slot: number }
  | { op: "pasteMember"; path: JsonPath; index: number; slot: number }
  /** The array's items put in a new order: item `j` becomes the one that was at `order[j]`. */
  | { op: "reorder"; path: JsonPath; order: readonly number[] };

type Span = { start: number; end: number };

/** The one splice an edit made: `text.slice(from, to)` became `added` characters. */
type Splice = { from: number; to: number; added: number };

/** An edit's text, with the splice that made it (`applyAll` moves its kept spans by it). */
type Edited = { text: string; at: Splice | null };

const spliced = (text: string, from: number, to: number, s: string): Edited => ({
  text: text.slice(0, from) + s + text.slice(to),
  at: { from, to, added: s.length },
});

/**
 * What one batch of edits keeps between its edits:
 * - `spans`: the spans of values found on the way to earlier edits, by path, so the next edit on
 *   the same path (a clip's `from`, then its keys' frames) doesn't scan the file from the top
 *   again. An object's span is kept only after its keys were checked for duplicates; an array's
 *   items are kept all at once, from one scan. Null: every edit scans from the top (the tests
 *   compare both).
 * - `looks`: an array's (an object's) separator and the text before its commas, as it was before
 *   the batch took items (members) out of it, so one put back into a list of one (a swap) is
 *   spaced like the list was; and for one the batch emptied, the text before its first item and
 *   after its last (and an object's colon), so one put back into it stands where it stood.
 */
interface Batch {
  rootOpen: number;
  style: Style;
  spans: Map<string, Span> | null;
  looks: Map<string, Look>;
}

/** How a list or object was spaced before the batch took items or members out (`Batch.looks`). */
interface Look {
  gap: string;
  tail: string;
  /** Set when the batch emptied it: the text after its opening bracket and before its first
      item, the text after its last item, and an object's colon. */
  emptied?: { open: string; close: string; colon?: string };
}

/** Notes how a list or object looked before its last item went (`Look.emptied`). */
function noteEmptied(b: Batch, key: string, emptied: NonNullable<Look["emptied"]>): void {
  const look = b.looks.get(key);
  if (look?.emptied) return;
  b.looks.set(key, { gap: look?.gap ?? emptied.open, tail: look?.tail ?? "", emptied });
}

const pathKey = (path: JsonPath): string => JSON.stringify(path);

const where = (path: JsonPath): Sentence =>
  path.length > 0 ? joined(path.map(quoted), " > ") : say`the top`;

/**
 * The span of the value at `path`; every object on the way must hold no key twice (the top-level
 * object is checked once per batch of edits, by `applyAll`). Scans only as far as it must: from
 * the deepest span the batch kept, up to the key it looks for.
 */
function walk(text: string, b: Batch, path: JsonPath): Span | { problem: Sentence } {
  // the top object's end is never read (it is not kept, so no splice moves it)
  let span: Span = { start: b.rootOpen, end: Number.POSITIVE_INFINITY };
  let from = 0;
  if (b.spans)
    for (let n = path.length; n > 0; n--) {
      const hit = b.spans.get(pathKey(path.slice(0, n)));
      if (hit) {
        span = hit;
        from = n;
        break;
      }
    }
  for (let n = from; n < path.length; n++) {
    const step = path[n] as string | number;
    if (typeof step === "number") {
      if (text[span.start] !== "[")
        return { problem: say`No item ${named(step)} at ${where(path)}` };
      const { items } = scanArraySpan(text, span.start);
      if (b.spans) {
        const at = path.slice(0, n);
        items.forEach((it, i) => {
          b.spans?.set(pathKey([...at, i]), { start: it.start, end: it.end });
        });
      }
      const item = items[step];
      if (!item) return { problem: say`No item ${named(step)} at ${where(path)}` };
      span = { start: item.start, end: item.end };
      continue;
    }
    if (text[span.start] !== "{") return { problem: say`No object at ${quoted(step)}` };
    let obj: ObjectSpan;
    if (span.start === b.rootOpen) obj = scanObject(text, b.rootOpen, step);
    else {
      obj = scanObject(text, span.start);
      const dup = duplicateKey(obj);
      if (dup !== undefined) return { problem: say`The key ${quoted(dup)} is in the file twice` };
    }
    const m = obj.members.find((x) => x.key === step);
    if (!m) return { problem: say`No object at ${quoted(step)}` };
    span = { start: m.valueStart, end: m.valueEnd };
    b.spans?.set(pathKey(path.slice(0, n + 1)), span);
  }
  return span;
}

/** The array at `path`, or why there is none. */
function arrayAt(text: string, b: Batch, path: JsonPath): ArraySpan | { problem: Sentence } {
  const at = walk(text, b, path);
  if ("problem" in at) return at;
  if (text[at.start] !== "[") return { problem: say`No list at ${where(path)}` };
  return scanArraySpan(text, at.start);
}

/** The object at `path` (its keys checked for duplicates), or why there is none. */
function objectAt(text: string, b: Batch, path: JsonPath): ObjectSpan | { problem: Sentence } {
  const at = walk(text, b, path);
  if ("problem" in at) return at;
  if (text[at.start] !== "{")
    return { problem: say`No object at ${quoted(String(path.at(-1) ?? "the top"))}` };
  const obj = scanObject(text, at.start);
  const dup = duplicateKey(obj);
  if (dup !== undefined) return { problem: say`The key ${quoted(dup)} is in the file twice` };
  return obj;
}

/**
 * Moves the kept spans past a splice: a span before it stays, one after it shifts, one that holds
 * it grows or shrinks, one inside it goes. After an item is added to, taken out of, or moved in
 * the array at `array`, every kept item of that array (and all inside them) goes too, and so do
 * the looks of arrays inside them: their indexes changed. Members are kept by key, so a member
 * added or taken out only moves its later siblings.
 */
function moveSpans(b: Batch, cut: Splice, array: JsonPath | null): void {
  if (array) {
    const inside = `${pathKey(array).slice(0, -1)},`;
    for (const k of b.looks.keys()) if (k.startsWith(inside)) b.looks.delete(k);
    if (b.spans) for (const k of b.spans.keys()) if (k.startsWith(inside)) b.spans.delete(k);
  }
  if (!b.spans) return;
  const delta = cut.added - (cut.to - cut.from);
  for (const [k, span] of b.spans) {
    if (span.end <= cut.from) continue;
    if (span.start >= cut.to) b.spans.set(k, { start: span.start + delta, end: span.end + delta });
    else if (span.start <= cut.from && span.end >= cut.to)
      b.spans.set(k, { start: span.start, end: span.end + delta });
    else b.spans.delete(k);
  }
}

/**
 * Sets, adds or removes the member at `path`; a new member goes at `index` among the object's
 * members (last by default). A path ending in an index replaces that item.
 */
function setMember(
  text: string,
  b: Batch,
  path: JsonPath,
  value: unknown,
  index?: number,
): Edited | { problem: Sentence } {
  const key = path.at(-1);
  if (key === undefined) return { problem: say`No key to edit` };
  if (typeof key === "number") {
    if (value === undefined) return { problem: say`An item is taken out with a remove edit` };
    return replaceElement(text, b, path.slice(0, -1), key, value);
  }
  const obj = objectAt(text, b, path.slice(0, -1));
  if ("problem" in obj) return obj;
  const member = obj.members.find((m) => m.key === key);
  const at = path.slice(0, -1);
  if (value === undefined)
    return member ? takeMember(text, b, at, obj, member) : { text, at: null };
  if (member) {
    // a changed member keeps its own layout; a value the file holds on one line stays on one
    const layout = memberLayout(text, b, at, obj, member);
    const own = oneLineStyle(text, member.valueStart, member.valueEnd, b.style);
    const printed = print(value, layout.indent, own ?? layout.print);
    return spliced(text, member.valueStart, member.valueEnd, printed);
  }
  return addMember(text, b, at, obj, index ?? obj.members.length, (layout) => {
    return `${JSON.stringify(key)}${layout.colon}${print(value, layout.indent, layout.print)}`;
  });
}

/**
 * Takes `member` out of `obj` (at `path`), with the separator before it (or after it, when it is
 * first). The object's separator is kept for the batch first, for a member put back.
 */
function takeMember(
  text: string,
  b: Batch,
  path: JsonPath,
  obj: ObjectSpan,
  member: Member,
): Edited {
  const key = pathKey(path);
  const [first, second] = obj.members;
  if (first && second && !b.looks.has(key)) b.looks.set(key, { gap: second.gap, tail: first.tail });
  const i = obj.members.indexOf(member);
  const prev = obj.members[i - 1];
  const next = obj.members[i + 1];
  if (prev) return spliced(text, prev.valueEnd, member.valueEnd, "");
  if (next) return spliced(text, member.keyStart, next.keyStart, "");
  // the only member: the object becomes {} (an undo of adding to {} gives {} back), and how it
  // looked is kept for a member put back in this batch
  noteEmptied(b, key, {
    open: member.gap,
    close: text.slice(member.valueEnd, obj.close),
    colon: text.slice(member.keyEnd, member.valueStart),
  });
  return spliced(text, obj.open + 1, obj.close, "");
}

interface MemberLayout {
  multiLine: boolean;
  eol: string;
  indent: string;
  colon: string;
  /** Between members on one line. */
  sep: string;
  print: Print;
}

/** How a member of `obj` is laid out, learned from `model` (else from the object and the file). */
function memberLayout(
  text: string,
  b: Batch,
  path: JsonPath,
  obj: ObjectSpan,
  model: Member | undefined,
): MemberLayout {
  const { style } = b;
  let multiLine: boolean;
  let eol = style.eol;
  let indent = "";
  let colon = style.colon;
  if (model) {
    const nl = model.gap.lastIndexOf("\n");
    multiLine = nl >= 0;
    if (multiLine) {
      eol = model.gap.includes("\r\n") ? "\r\n" : "\n";
      indent = indentOnly(model.gap.slice(nl + 1));
    }
    colon = cleanColon(text.slice(model.keyEnd, model.valueStart)) ?? style.colon;
  } else {
    const emptied = b.looks.get(pathKey(path))?.emptied;
    if (emptied) {
      // emptied in this batch: laid out as its last member was
      const nl = emptied.open.lastIndexOf("\n");
      multiLine = nl >= 0;
      if (multiLine) {
        eol = emptied.open.includes("\r\n") ? "\r\n" : "\n";
        indent = indentOnly(emptied.open.slice(nl + 1));
      }
      colon = cleanColon(emptied.colon ?? "") ?? style.colon;
    } else {
      // an empty object: on several lines if it already spans lines, or if the file is indented
      multiLine =
        text.slice(obj.open + 1, obj.close).includes("\n") ||
        (obj.open !== b.rootOpen && style.unit !== "");
      if (multiLine) indent = lineIndent(text, obj.open) + (style.unit || "  ");
    }
  }
  // between members on one line: this object's own spacing (a gap after a comma), else the file's
  const later =
    obj.members.slice(1).find((m) => !m.gap.includes("\n")) ??
    (obj.members.length < 2 ? b.looks.get(pathKey(path)) : undefined);
  const only = obj.members.length === 1 ? obj.members[0] : undefined;
  const sep =
    later && !later.gap.includes("\n")
      ? later.gap
      : only && only.gap !== "" && !only.gap.includes("\n")
        ? only.gap
        : style.sep;
  return {
    multiLine,
    eol,
    indent,
    colon,
    sep,
    print: {
      eol: multiLine ? eol : null,
      unit: style.unit || "  ",
      // inside a value on several lines, JSON's own ": "; on one line, the file's colon
      colon: multiLine ? ": " : colon,
      sep,
      pad: "",
    },
  };
}

/**
 * Puts a member at `index` among `obj`'s members (`index` = their count: last); `entry` gives its
 * text (key, colon and value) for the layout of the member it stands next to: a new line at the
 * members' indent, or on one line the object's own separator (else the file's).
 */
function addMember(
  text: string,
  b: Batch,
  path: JsonPath,
  obj: ObjectSpan,
  index: number,
  entry: (layout: MemberLayout) => string,
): Edited | { problem: Sentence } {
  const { members } = obj;
  const n = members.length;
  if (index > n) return { problem: say`No place ${index} among ${n} members` };
  const layout = memberLayout(text, b, path, obj, members[Math.min(index, n - 1)]);
  const printed = entry(layout);
  const sep = layout.multiLine ? layout.eol + layout.indent : layout.sep;
  const first = members[0];
  const emptied = first ? undefined : b.looks.get(pathKey(path))?.emptied;
  if (emptied)
    return spliced(text, obj.open + 1, obj.close, `${emptied.open}${printed}${emptied.close}`);
  if (!first) {
    const close = layout.multiLine ? `${layout.eol}${lineIndent(text, obj.open)}` : "";
    const open = layout.multiLine ? layout.eol + layout.indent : "";
    return spliced(text, obj.open + 1, obj.close, `${open}${printed}${close}`);
  }
  // what stands before a comma, as the object writes it (" ," in a hand-spaced one)
  const tail =
    n >= 2
      ? (members[Math.min(Math.max(index - 1, 0), n - 2)] as Member).tail
      : (b.looks.get(pathKey(path))?.tail ?? "");
  if (index < n) {
    const at = (members[index] as Member).keyStart;
    return spliced(text, at, at, `${printed}${tail},${sep}`);
  }
  const end = (members[n - 1] as Member).valueEnd;
  return spliced(text, end, end, `${tail},${sep}${printed}`);
}

/** The indent an item stands at: its own line's when it starts one, else the line it is on. */
function itemIndent(text: string, item: Item): string {
  const nl = item.gap.lastIndexOf("\n");
  return nl >= 0 ? indentOnly(item.gap.slice(nl + 1)) : lineIndent(text, item.start);
}

/** How a value put where `item` stands prints: on one line like it, or in blocks like it. */
function itemStyle(text: string, item: Item, indent: string, style: Style): Print {
  const own = oneLineStyle(text, item.start, item.end, style);
  if (own) return own;
  const eol = item.gap.includes("\r\n") ? "\r\n" : item.gap.includes("\n") ? "\n" : style.eol;
  if (item.gap.includes("\n") || text.slice(item.start, item.end).includes("\n"))
    return blockStyle(text, item, indent, eol, style);
  return { eol: null, unit: "", colon: style.colon, sep: style.sep, pad: "" };
}

function replaceElement(
  text: string,
  b: Batch,
  path: JsonPath,
  index: number,
  value: unknown,
): Edited | { problem: Sentence } {
  const arr = arrayAt(text, b, path);
  if ("problem" in arr) return arr;
  const item = arr.items[index];
  if (!item) return { problem: say`No item ${index} at ${where(path)}` };
  const indent = itemIndent(text, item);
  const printed = print(value, indent, itemStyle(text, item, indent, b.style));
  return spliced(text, item.start, item.end, printed);
}

/**
 * Puts an item at `index` of the array at `path` (`index` = its length: last). `render` gives its
 * text for the indent its first line starts at and the style of its neighbours. The separator is
 * the array's own: the gap between two of its items (as they were before the batch took items
 * out), else one learned from its only item, else (an empty array) the file's style.
 */
function insertElement(
  text: string,
  b: Batch,
  path: JsonPath,
  index: number,
  render: (indent: string, p: Print) => string,
): Edited | { problem: Sentence } {
  const { style } = b;
  const arr = arrayAt(text, b, path);
  if ("problem" in arr) return arr;
  const { items } = arr;
  const n = items.length;
  if (index > n) return { problem: say`No place ${index} in a list of ${n} at ${where(path)}` };
  const emptied = n === 0 ? b.looks.get(pathKey(path))?.emptied : undefined;
  if (emptied) {
    // emptied in this batch: the item stands where its last item stood
    const nl = emptied.open.lastIndexOf("\n");
    const indent = nl >= 0 ? indentOnly(emptied.open.slice(nl + 1)) : "";
    const eol = emptied.open.includes("\r\n") ? "\r\n" : "\n";
    const p =
      nl >= 0
        ? { eol, unit: style.unit || "  ", colon: ": ", sep: style.sep, pad: "" }
        : { eol: null, unit: "", colon: style.colon, sep: style.sep, pad: "" };
    const body = `${emptied.open}${render(indent, p)}${emptied.close}`;
    return spliced(text, arr.open + 1, arr.close, body);
  }
  if (n === 0) {
    const multi = text.slice(arr.open + 1, arr.close).includes("\n") || style.unit !== "";
    if (!multi) {
      const p = { eol: null, unit: "", colon: style.colon, sep: style.sep, pad: "" };
      return spliced(text, arr.open + 1, arr.close, render("", p));
    }
    const outer = lineIndent(text, arr.open);
    const indent = outer + (style.unit || "  ");
    const p = { eol: style.eol, unit: style.unit || "  ", colon: ": ", sep: style.sep, pad: "" };
    const body = `${style.eol}${indent}${render(indent, p)}${style.eol}${outer}`;
    return spliced(text, arr.open + 1, arr.close, body);
  }
  const model = items[Math.min(index, n - 1)] as Item;
  const indent = itemIndent(text, model);
  const printed = render(indent, itemStyle(text, model, indent, style));
  const look = n >= 2 ? null : b.looks.get(pathKey(path));
  let gap: string;
  if (n >= 2) gap = (items[Math.min(Math.max(index, 1), n - 1)] as Item).gap;
  else if (look) gap = look.gap;
  else {
    const g = (items[0] as Item).gap;
    gap = g.includes("\n") ? (g.includes("\r\n") ? "\r\n" : "\n") + indent : style.sep;
  }
  // what stands before a comma, as the array writes it (" ," in a hand-spaced one)
  const tail =
    n >= 2 ? (items[Math.min(Math.max(index - 1, 0), n - 2)] as Item).tail : (look?.tail ?? "");
  if (index < n) {
    const at = (items[index] as Item).start;
    return spliced(text, at, at, `${printed}${tail},${gap}`);
  }
  const end = (items[n - 1] as Item).end;
  return spliced(text, end, end, `${tail},${gap}${printed}`);
}

/**
 * Puts the items of the array at `path` in a new order (`order[j]`: the old index of the item now
 * at `j`), each as its own bytes, with one scan of the array: the text between the items (commas,
 * spacing, line breaks) stays where it was, so a list reordered keeps its layout.
 */
function reorderElements(
  text: string,
  b: Batch,
  path: JsonPath,
  order: readonly number[],
): Edited | { problem: Sentence } {
  const arr = arrayAt(text, b, path);
  if ("problem" in arr) return arr;
  const { items } = arr;
  const n = items.length;
  if (order.length !== n || new Set(order).size !== n || order.some((i) => !items[i]))
    return { problem: say`The new order of ${where(path)} doesn't name each item once` };
  if (n === 0) return { text, at: null };
  let s = "";
  for (let j = 0; j < n; j++) {
    const it = items[order[j] as number] as Item;
    s += text.slice(it.start, it.end);
    if (j < n - 1) s += text.slice((items[j] as Item).end, (items[j + 1] as Item).start);
  }
  return spliced(text, (items[0] as Item).start, (items[n - 1] as Item).end, s);
}

/** Takes the item at `index` out of the array at `path`, with the separator before it. */
function removeElement(
  text: string,
  b: Batch,
  path: JsonPath,
  index: number,
): (Edited & { item: string }) | { problem: Sentence } {
  const arr = arrayAt(text, b, path);
  if ("problem" in arr) return arr;
  const { items } = arr;
  const item = items[index];
  if (!item) return { problem: say`No item ${index} at ${where(path)}` };
  const key = pathKey(path);
  if (items.length >= 2 && !b.looks.has(key))
    b.looks.set(key, { gap: (items[1] as Item).gap, tail: (items[0] as Item).tail });
  const raw = text.slice(item.start, item.end);
  const prev = items[index - 1];
  const next = items[index + 1];
  if (prev) return { ...spliced(text, prev.end, item.end, ""), item: raw };
  if (next) return { ...spliced(text, item.start, next.start, ""), item: raw };
  // the only item: the list becomes [] (an undo of adding to [] gives [] back), and how it looked
  // is kept for an item put back in this batch
  noteEmptied(b, key, { open: item.gap, close: text.slice(item.end, arr.close) });
  return { ...spliced(text, arr.open + 1, arr.close, ""), item: raw };
}

/**
 * Applies `edits` in order, each to the text the one before made, and leaves every byte no edit
 * names as it was. The text must be one JSON object (a leading BOM is kept); a value written must
 * be plain JSON. Refuses rather than writes when an edit's place isn't there, or an object on its
 * way has a key twice. `parsedAsObject`: the caller has parsed the text as one JSON object (the
 * text diff has). `reuseSpans: false` scans every edit's path from the top (for tests).
 */
export function applyJsonEdits(
  text: string,
  edits: readonly JsonEdit[],
  opts: { parsedAsObject?: boolean; reuseSpans?: boolean } = {},
): EditResult {
  try {
    return applyAll(text, edits, opts.parsedAsObject === true, opts.reuseSpans !== false);
  } catch (e) {
    // a value too deep for the printer, or a scanner bug: refuse rather than write
    return {
      problem: say`Couldn't edit the JSON (${quoted(e instanceof Error ? e.message : String(e))})`,
    };
  }
}

function applyAll(
  text: string,
  edits: readonly JsonEdit[],
  checked: boolean,
  reuse: boolean,
): EditResult {
  const start = text.startsWith("﻿") ? 1 : 0;
  if (!checked) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(start)) as unknown;
    } catch {
      return { problem: say`The file is not valid JSON` };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
      return { problem: say`The file is not a JSON object` };
  }
  const rootOpen = skipWs(text, start);
  // once per batch: the file's style, and no key twice at the top (edits never add one)
  const root = scanObject(text, rootOpen);
  const dup = duplicateKey(root);
  if (dup !== undefined) return { problem: say`The key ${quoted(dup)} is in the file twice` };
  const b: Batch = {
    rootOpen,
    style: fileStyle(text, root),
    spans: reuse ? new Map() : null,
    looks: new Map(),
  };
  const items = new Map<number, string>();
  const members = new Map<number, string>();
  let out = text;
  for (const e of edits) {
    if ((e.op === "set" || e.op === "insert") && e.value !== undefined && !isWritableJson(e.value))
      return { problem: say`The value is not plain JSON` };
    let r: Edited | { problem: Sentence };
    // the array whose items' indexes the edit changes
    let array: JsonPath | null = null;
    switch (e.op) {
      case "set":
        r = setMember(out, b, e.path, e.value, e.index);
        break;
      case "insert": {
        if (e.value === undefined) return { problem: say`No value to insert` };
        const v = e.value;
        r = insertElement(out, b, e.path, e.index, (indent, p) => print(v, indent, p));
        array = e.path;
        break;
      }
      case "reorder":
        r = reorderElements(out, b, e.path, e.order);
        array = e.path;
        break;
      case "paste": {
        const raw = items.get(e.slot);
        if (raw === undefined) return { problem: say`Nothing was cut for slot ${named(e.slot)}` };
        r = insertElement(out, b, e.path, e.index, () => raw);
        array = e.path;
        break;
      }
      case "remove":
      case "cut": {
        const removed = removeElement(out, b, e.path, e.index);
        if ("problem" in removed) return removed;
        if (e.op === "cut") items.set(e.slot, removed.item);
        r = removed;
        array = e.path;
        break;
      }
      case "cutMember": {
        const obj = objectAt(out, b, e.path.slice(0, -1));
        if ("problem" in obj) return obj;
        const m = obj.members.find((x) => x.key === e.path.at(-1));
        if (!m) return { problem: say`No member at ${where(e.path)}` };
        members.set(e.slot, out.slice(m.keyStart, m.valueEnd));
        r = takeMember(out, b, e.path.slice(0, -1), obj, m);
        break;
      }
      case "pasteMember": {
        const raw = members.get(e.slot);
        if (raw === undefined) return { problem: say`Nothing was cut for slot ${named(e.slot)}` };
        const obj = objectAt(out, b, e.path.slice(0, -1));
        if ("problem" in obj) return obj;
        if (obj.members.some((x) => x.key === e.path.at(-1)))
          return { problem: say`The key ${where(e.path)} is there already` };
        r = addMember(out, b, e.path.slice(0, -1), obj, e.index, () => raw);
        break;
      }
    }
    if ("problem" in r) return r;
    out = r.text;
    if (r.at) moveSpans(b, r.at, array);
  }
  return { text: out };
}

/**
 * One edit at `path` (object keys and array indexes from the top level down): sets the last key's
 * value, adds it as the object's last member, or removes it when `value` is undefined; a path
 * ending in an index replaces that item. Every object on the path must exist and have no key
 * twice.
 */
export function setMemberAt(text: string, path: JsonPath, value: unknown): EditResult {
  return applyJsonEdits(text, [{ op: "set", path, value }]);
}

/** Puts `value` at `index` of the array at `path`, printed like the items next to it. */
export function insertElementAt(
  text: string,
  path: JsonPath,
  index: number,
  value: unknown,
): EditResult {
  if (value === undefined) return { problem: say`No value to insert` };
  return applyJsonEdits(text, [{ op: "insert", path, index, value }]);
}

/** Takes the item at `index` out of the array at `path`, with its separator. */
export function removeElementAt(text: string, path: JsonPath, index: number): EditResult {
  return applyJsonEdits(text, [{ op: "remove", path, index }]);
}

/** Replaces the item at `index` of the array at `path`, printed in that item's own layout. */
export function replaceElementAt(
  text: string,
  path: JsonPath,
  index: number,
  value: unknown,
): EditResult {
  if (value === undefined) return { problem: say`No value to put in place` };
  return applyJsonEdits(text, [{ op: "set", path: [...path, index], value }]);
}

/**
 * Changes only the top-level member `key` (or adds it as the last member, or removes it when
 * `value` is undefined), printed in the file's own indent and line ending; every other byte is
 * unchanged. Refuses text that is not one JSON object (a leading BOM is kept), a top-level key
 * written twice, and a value that is not plain JSON.
 */
export function setTopLevelMember(text: string, key: string, value: unknown): EditResult {
  return setMemberAt(text, [key], value);
}

/** One splice: replace `text.slice(from, to)` with `text` (an insertion when from === to). */
export interface TextEdit {
  from: number;
  to: number;
  text: string;
}

/**
 * Many minimal edits to one file, for walkers that change members all over it (the v1 to v2
 * upgrade): the scanner above, by byte spans, plus inserts in the file's own style. The caller
 * walks valid JSON only (check it with `JSON.parse` first); a scan of anything else throws.
 */
export interface JsonText {
  /** The top-level object (after a BOM and any whitespace). */
  root: ObjectSpan;
  /** The object whose "{" is at `at`. */
  objectAt(at: number): ObjectSpan;
  /** The items of the array whose "[" is at `at`. */
  arrayAt(at: number): { start: number; end: number }[];
  /**
   * Adds `key: value` as the first member of `obj`, spaced like the object's own members (its
   * colon, and the separator `firstGap` finds); an empty object takes the file's colon.
   */
  insertFirst(obj: ObjectSpan, key: string, value: string): TextEdit;
  /** The text with `edits` applied; they must not overlap. */
  apply(edits: readonly TextEdit[]): string;
}

/**
 * What goes between a member inserted first and the old first member: the gap before the
 * object's second member when it has one; else a line break and the first member's indent when
 * it stands on its own line (a blank line after "{" is not copied); else one space if the
 * object's colon has a space after it, none if not.
 */
function firstGap(obj: ObjectSpan, colon: string): string {
  const [first, second] = obj.members;
  if (second) return second.gap;
  const g = first?.gap ?? "";
  const nl = g.lastIndexOf("\n");
  if (nl >= 0) return (g.includes("\r\n") ? "\r\n" : "\n") + indentOnly(g.slice(nl + 1));
  return /[ \t]$/.test(colon) ? " " : "";
}

export function readJsonText(text: string): JsonText {
  const start = text.startsWith("\uFEFF") ? 1 : 0;
  const root = scanObject(text, skipWs(text, start));
  const style = fileStyle(text, root);
  return {
    root,
    objectAt: (at) => scanObject(text, at),
    arrayAt: (at) => scanArray(text, at),
    insertFirst(obj, key, value) {
      const first = obj.members[0];
      const entry = (colon: string): string =>
        `${JSON.stringify(key)}${colon}${JSON.stringify(value)}`;
      if (!first) return { from: obj.open + 1, to: obj.open + 1, text: entry(style.colon) };
      const colon = cleanColon(text.slice(first.keyEnd, first.valueStart)) ?? style.colon;
      return {
        from: first.keyStart,
        to: first.keyStart,
        text: `${entry(colon)},${firstGap(obj, colon)}`,
      };
    },
    apply(edits) {
      const sorted = [...edits].sort((a, b) => a.from - b.from);
      let out = "";
      let pos = 0;
      for (const e of sorted) {
        if (e.from < pos) throw new Error("overlapping edits");
        out += text.slice(pos, e.from) + e.text;
        pos = e.to;
      }
      return out + text.slice(pos);
    },
  };
}
