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
import { isPlainJson } from "./plain-json.js";

export type EditResult = { text: string } | { problem: string };

export interface Member {
  /** The key, decoded (`"prefs"` is `prefs`). */
  key: string;
  keyStart: number;
  keyEnd: number;
  valueStart: number;
  valueEnd: number;
  /** The text between the previous comma (or the opening brace) and this key. */
  gap: string;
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
    members.push({
      key,
      keyStart,
      keyEnd,
      valueStart,
      valueEnd,
      gap: text.slice(gapStart, keyStart),
    });
    i = skipWs(text, valueEnd);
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
 * One edit of a document's text. `set`: sets the member at `path` (adds it last, or removes it
 * when `value` is undefined), or replaces the item when the path ends in an index. `insert`,
 * `remove`: an item of the array at `path`, printed like its neighbours. `cut` takes an item out
 * and keeps its text in `slot`; `paste` puts that very text back in the same array, at `index`
 * (an item that moves keeps its bytes).
 */
export type JsonEdit =
  | { op: "set"; path: JsonPath; value: unknown }
  | { op: "insert"; path: JsonPath; index: number; value: unknown }
  | { op: "remove"; path: JsonPath; index: number }
  | { op: "cut"; path: JsonPath; index: number; slot: number }
  | { op: "paste"; path: JsonPath; index: number; slot: number };

type Span = { start: number; end: number };

const where = (path: JsonPath): string =>
  path.map((s) => JSON.stringify(s)).join(" > ") || "the top";

/**
 * The span of the value at `path`; every object on the way must hold no key twice (the top-level
 * object is checked once per batch of edits, by `applyAll`). Scans only as far as it must: up to
 * the key or the item it looks for.
 */
function walk(
  text: string,
  rootOpen: number,
  path: JsonPath,
  cache: SpanCache | undefined = activeCache,
): Span | { problem: string } {
  let span: Span = { start: rootOpen, end: -1 };
  let from = 0;
  if (cache)
    for (let n = path.length; n > 0; n--) {
      const hit = cache.get(keyOf(path, n));
      if (hit) {
        span = hit;
        from = n;
        break;
      }
    }
  for (let n = from; n < path.length; n++) {
    const step = path[n] as string | number;
    if (typeof step === "number") {
      const item =
        text[span.start] === "[" ? scanArraySpan(text, span.start, step).items[step] : undefined;
      if (!item) return { problem: `No item ${step} at ${where(path)}` };
      span = { start: item.start, end: item.end };
    } else {
      if (text[span.start] !== "{") return { problem: `No object at "${step}"` };
      let obj: ObjectSpan;
      if (span.start === rootOpen) obj = scanObject(text, rootOpen, step);
      else {
        obj = scanObject(text, span.start);
        const dup = duplicateKey(obj);
        if (dup !== undefined) return { problem: `The key "${dup}" is in the file twice` };
      }
      const m = obj.members.find((x) => x.key === step);
      if (!m) return { problem: `No object at "${step}"` };
      span = { start: m.valueStart, end: m.valueEnd };
    }
    cache?.set(keyOf(path, n + 1), span);
  }
  return span;
}

/** The array at `path`, or why there is none. */
function arrayAt(text: string, rootOpen: number, path: JsonPath): ArraySpan | { problem: string } {
  const at = walk(text, rootOpen, path);
  if ("problem" in at) return at;
  if (text[at.start] !== "[") return { problem: `No list at ${where(path)}` };
  return scanArraySpan(text, at.start);
}

/** The one splice the edit running now made (`applyAll` moves its cached spans by it). */
let lastSplice: { from: number; to: number; added: number } | null = null;

const splice = (text: string, from: number, to: number, s: string): string => {
  lastSplice = { from, to, added: s.length };
  return text.slice(0, from) + s + text.slice(to);
};

/**
 * The spans of values found on the way to earlier edits of a batch, by path, so the next edit
 * on the same path (a clip's `from` and its keys' frames) doesn't scan the file from the top
 * again. An object's span is cached only after its keys were checked for duplicates.
 */
type SpanCache = Map<string, Span>;

/** The cache of the batch `applyAll` is running, if any. */
let activeCache: SpanCache | undefined;

const keyOf = (path: JsonPath, n: number): string => JSON.stringify(path.slice(0, n));

/**
 * Moves the cached spans past a splice: a span before it stays, one after it shifts, one that
 * holds it grows or shrinks, one inside it goes. After an item is added to, taken out of, or moved
 * in the array at `array`, the cached items of that array (and all inside them) go too: their
 * indexes changed.
 */
function moveSpans(
  cache: SpanCache,
  cut: { from: number; to: number; added: number },
  array: JsonPath | null,
): void {
  const delta = cut.added - (cut.to - cut.from);
  const stale = array ? JSON.stringify(array).slice(0, -1) : null;
  for (const [k, span] of cache) {
    if (stale !== null && k.startsWith(stale) && k.length > stale.length + 1) cache.delete(k);
    else if (span.end <= cut.from && span.end !== -1) continue;
    else if (span.start >= cut.to)
      cache.set(k, { start: span.start + delta, end: span.end + delta });
    else if (span.start <= cut.from && span.end >= cut.to)
      cache.set(k, { start: span.start, end: span.end + delta });
    else cache.delete(k);
  }
}

function setMember(
  text: string,
  rootOpen: number,
  style: Style,
  path: JsonPath,
  value: unknown,
): EditResult {
  const key = path.at(-1);
  if (key === undefined) return { problem: "No key to edit" };
  if (typeof key === "number") {
    if (value === undefined) return { problem: "An item is taken out with a remove edit" };
    return replaceElement(text, rootOpen, style, path.slice(0, -1), key, value);
  }
  const parent = walk(text, rootOpen, path.slice(0, -1));
  if ("problem" in parent) return parent;
  if (text[parent.start] !== "{")
    return { problem: `No object at "${String(path.at(-2) ?? "the top")}"` };
  const obj = scanObject(text, parent.start);
  const dup = duplicateKey(obj);
  if (dup !== undefined) return { problem: `The key "${dup}" is in the file twice` };

  const idx = obj.members.findIndex((m) => m.key === key);
  const member = obj.members[idx];

  if (value === undefined) {
    if (!member) return { text };
    const next = obj.members[idx + 1];
    const prev = obj.members[idx - 1];
    if (prev) return { text: splice(text, prev.valueEnd, member.valueEnd, "") };
    if (next) return { text: splice(text, member.keyStart, next.keyStart, "") };
    return { text: splice(text, obj.open + 1, obj.close, "") };
  }

  const last = obj.members.at(-1);
  // a changed member keeps its own layout; a new one copies the member written last
  const model = member ?? last;
  let multiLine: boolean;
  let eol = style.eol;
  let memberIndent = "";
  let colon = style.colon;
  if (model) {
    const nl = model.gap.lastIndexOf("\n");
    multiLine = nl >= 0;
    if (multiLine) {
      eol = model.gap.includes("\r\n") ? "\r\n" : "\n";
      memberIndent = indentOnly(model.gap.slice(nl + 1));
    }
    colon = cleanColon(text.slice(model.keyEnd, model.valueStart)) ?? style.colon;
  } else {
    // an empty object: on several lines if it already spans lines, or if the file is indented
    multiLine =
      text.slice(obj.open + 1, obj.close).includes("\n") ||
      (obj.open !== rootOpen && style.unit !== "");
    if (multiLine) memberIndent = lineIndent(text, obj.open) + (style.unit || "  ");
  }
  // between members on one line: this object's own spacing, else the file's
  const sep =
    last && !last.gap.includes("\n") && (obj.members.length > 1 || last.gap !== "")
      ? last.gap
      : style.sep;
  // a value the file holds on one line (a short object among multi-line ones) stays on one line
  const own = member ? oneLineStyle(text, member.valueStart, member.valueEnd, style) : null;
  const printed = print(
    value,
    memberIndent,
    own ?? {
      eol: multiLine ? eol : null,
      unit: style.unit || "  ",
      // inside a value on several lines, JSON's own ": "; on one line, the file's colon
      colon: multiLine ? ": " : colon,
      sep,
      pad: "",
    },
  );

  if (member) return { text: splice(text, member.valueStart, member.valueEnd, printed) };
  const entry = `${JSON.stringify(key)}${colon}${printed}`;
  if (!last) {
    const close = multiLine ? `${eol}${lineIndent(text, obj.open)}` : "";
    return {
      text: splice(
        text,
        obj.open + 1,
        obj.close,
        `${multiLine ? eol + memberIndent : ""}${entry}${close}`,
      ),
    };
  }
  return {
    text: splice(
      text,
      last.valueEnd,
      last.valueEnd,
      `,${multiLine ? eol + memberIndent : sep}${entry}`,
    ),
  };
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
  rootOpen: number,
  style: Style,
  path: JsonPath,
  index: number,
  value: unknown,
): EditResult {
  const arr = arrayAt(text, rootOpen, path);
  if ("problem" in arr) return arr;
  const item = arr.items[index];
  if (!item) return { problem: `No item ${index} at ${where(path)}` };
  const indent = itemIndent(text, item);
  const printed = print(value, indent, itemStyle(text, item, indent, style));
  return { text: splice(text, item.start, item.end, printed) };
}

/**
 * Puts an item at `index` of the array at `path` (`index` = its length: last). `render` gives its
 * text for the indent its first line starts at and the style of its neighbours. The separator is
 * the array's own: the gap between two of its items, else one learned from its only item, else
 * (an empty array) the file's style.
 */
function insertElement(
  text: string,
  rootOpen: number,
  style: Style,
  path: JsonPath,
  index: number,
  render: (indent: string, p: Print) => string,
): EditResult {
  const arr = arrayAt(text, rootOpen, path);
  if ("problem" in arr) return arr;
  const { items } = arr;
  const n = items.length;
  if (index > n) return { problem: `No place ${index} in a list of ${n} at ${where(path)}` };
  if (n === 0) {
    const multi = text.slice(arr.open + 1, arr.close).includes("\n") || style.unit !== "";
    if (!multi) {
      const p = { eol: null, unit: "", colon: style.colon, sep: style.sep, pad: "" };
      return { text: splice(text, arr.open + 1, arr.close, render("", p)) };
    }
    const outer = lineIndent(text, arr.open);
    const indent = outer + (style.unit || "  ");
    const p = { eol: style.eol, unit: style.unit || "  ", colon: ": ", sep: style.sep, pad: "" };
    const body = `${style.eol}${indent}${render(indent, p)}${style.eol}${outer}`;
    return { text: splice(text, arr.open + 1, arr.close, body) };
  }
  const model = items[Math.min(index, n - 1)] as Item;
  const indent = itemIndent(text, model);
  const printed = render(indent, itemStyle(text, model, indent, style));
  let gap: string;
  if (n >= 2) gap = (items[Math.min(Math.max(index, 1), n - 1)] as Item).gap;
  else {
    const g = (items[0] as Item).gap;
    gap = g.includes("\n") ? (g.includes("\r\n") ? "\r\n" : "\n") + indent : style.sep;
  }
  // what stands before a comma, as the array writes it (" ," in a hand-spaced one)
  const tail = n >= 2 ? (items[Math.min(Math.max(index - 1, 0), n - 2)] as Item).tail : "";
  if (index < n) {
    const at = (items[index] as Item).start;
    return { text: splice(text, at, at, `${printed}${tail},${gap}`) };
  }
  const end = (items[n - 1] as Item).end;
  return { text: splice(text, end, end, `${tail},${gap}${printed}`) };
}

/** Takes the item at `index` out of the array at `path`, with the separator before it. */
function removeElement(
  text: string,
  rootOpen: number,
  path: JsonPath,
  index: number,
): { text: string; item: string } | { problem: string } {
  const arr = arrayAt(text, rootOpen, path);
  if ("problem" in arr) return arr;
  const { items } = arr;
  const item = items[index];
  if (!item) return { problem: `No item ${index} at ${where(path)}` };
  const raw = text.slice(item.start, item.end);
  const prev = items[index - 1];
  const next = items[index + 1];
  if (prev) return { text: splice(text, prev.end, item.end, ""), item: raw };
  if (next) return { text: splice(text, item.start, next.start, ""), item: raw };
  return { text: splice(text, arr.open + 1, arr.close, ""), item: raw };
}

/**
 * Applies `edits` in order, each to the text the one before made, and leaves every byte no edit
 * names as it was. The text must be one JSON object (a leading BOM is kept); a value written must
 * be plain JSON. Refuses rather than writes when an edit's place isn't there, or an object on its
 * way has a key twice.
 */
export function applyJsonEdits(
  text: string,
  edits: readonly JsonEdit[],
  opts: { parsedAsObject?: boolean } = {},
): EditResult {
  try {
    return applyAll(text, edits, opts.parsedAsObject === true);
  } catch (e) {
    // a value too deep for the printer, or a scanner bug: refuse rather than write
    return { problem: `Couldn't edit the JSON (${e instanceof Error ? e.message : String(e)})` };
  } finally {
    activeCache = undefined;
  }
}

/** `checked`: the caller has parsed `text` as one JSON object already (the text diff has). */
function applyAll(text: string, edits: readonly JsonEdit[], checked: boolean): EditResult {
  const start = text.startsWith("\uFEFF") ? 1 : 0;
  if (!checked) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(start));
    } catch {
      return { problem: "The file is not valid JSON" };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
      return { problem: "The file is not a JSON object" };
  }
  const rootOpen = skipWs(text, start);
  // once per batch: the file's style, and no key twice at the top (edits never add one)
  const root = scanObject(text, rootOpen);
  const dup = duplicateKey(root);
  if (dup !== undefined) return { problem: `The key "${dup}" is in the file twice` };
  const style = fileStyle(text, root);
  const cut = new Map<number, string>();
  const cache: SpanCache = new Map();
  activeCache = cache;
  let out = text;
  for (const e of edits) {
    lastSplice = null;
    if ((e.op === "set" || e.op === "insert") && e.value !== undefined && !isPlainJson(e.value))
      return { problem: "The value is not plain JSON" };
    let r: EditResult;
    if (e.op === "set") r = setMember(out, rootOpen, style, e.path, e.value);
    else if (e.op === "insert") {
      if (e.value === undefined) return { problem: "No value to insert" };
      const v = e.value;
      r = insertElement(out, rootOpen, style, e.path, e.index, (indent, p) => print(v, indent, p));
    } else if (e.op === "paste") {
      const raw = cut.get(e.slot);
      if (raw === undefined) return { problem: `Nothing was cut for slot ${e.slot}` };
      r = insertElement(out, rootOpen, style, e.path, e.index, () => raw);
    } else {
      const removed = removeElement(out, rootOpen, e.path, e.index);
      if ("problem" in removed) return removed;
      if (e.op === "cut") cut.set(e.slot, removed.item);
      r = removed;
    }
    if ("problem" in r) return r;
    out = r.text;
    if (lastSplice) moveSpans(cache, lastSplice, e.op === "set" ? null : e.path);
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
  if (value === undefined) return { problem: "No value to insert" };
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
  if (value === undefined) return { problem: "No value to put in place" };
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
