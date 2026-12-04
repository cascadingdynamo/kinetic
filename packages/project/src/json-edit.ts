/**
 * The minimal JSON edit: change one member of a JSON object in a hand-written file and leave every
 * other byte as it was (indent, line endings, key order, spacing, a BOM, the final newline). A
 * code-first app must not reformat the user's project.json (ADR 0009).
 *
 * The text is checked with `JSON.parse` first, so the scanner below walks valid JSON only: it
 * finds an object's members by their byte spans (strings with escapes, nesting depth), never with
 * a regex over JSON, and never recurses, so a deeply nested value elsewhere in the file doesn't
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
  i++;
  for (;;) {
    const c = text[i];
    if (c === undefined) throw new Error("unterminated string");
    if (c === "\\") i += 2;
    else if (c === '"') return i + 1;
    else i++;
  }
}

/** Returns the index after the value that starts at `i`. Iterative: no stack limit. */
function skipValue(text: string, i: number): number {
  const c = text[i];
  if (c === '"') return skipString(text, i);
  if (c === "{" || c === "[") {
    let depth = 0;
    for (;;) {
      const d = text[i];
      if (d === undefined) throw new Error("unterminated value");
      if (d === '"') {
        i = skipString(text, i);
        continue;
      }
      if (d === "{" || d === "[") depth++;
      else if (d === "}" || d === "]") {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
  }
  while (i < text.length && !isWs(text[i]) && text[i] !== "," && text[i] !== "}" && text[i] !== "]")
    i++;
  return i;
}

function scanObject(text: string, open: number): ObjectSpan {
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
    if (text[i] === "}") return { open, close: i, members };
    if (text[i] !== ",") throw new Error("expected a comma");
    gapStart = i + 1;
    i = skipWs(text, gapStart);
  }
}

/** `text[open]` is "["; the spans of its items, in order. */
function scanArray(text: string, open: number): { start: number; end: number }[] {
  if (text[open] !== "[") throw new Error("not an array");
  const items: { start: number; end: number }[] = [];
  let i = skipWs(text, open + 1);
  if (text[i] === "]") return items;
  for (;;) {
    const start = i;
    const end = skipValue(text, i);
    items.push({ start, end });
    i = skipWs(text, end);
    if (text[i] === "]") return items;
    if (text[i] !== ",") throw new Error("expected a comma");
    i = skipWs(text, i + 1);
  }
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
  if (p.eol === null) return `${o}${items.join(`,${p.sep}`)}${c}`;
  return `${o}${p.eol}${inner}${items.join(`,${p.eol}${inner}`)}${p.eol}${indent}${c}`;
}

/**
 * One edit at `path` (object keys from the top level down): sets the last key's value, adds it
 * as the object's last member, or removes it when `value` is undefined. Every object on the path
 * must exist and have no key twice.
 */
export function setMemberAt(text: string, path: readonly string[], value: unknown): EditResult {
  try {
    return edit(text, path, value);
  } catch (e) {
    // a value too deep for the printer, or a scanner bug: refuse rather than write
    return { problem: `Couldn't edit the JSON (${e instanceof Error ? e.message : String(e)})` };
  }
}

function edit(text: string, path: readonly string[], value: unknown): EditResult {
  const start = text.startsWith("﻿") ? 1 : 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start));
  } catch {
    return { problem: "The file is not valid JSON" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    return { problem: "The file is not a JSON object" };
  if (value !== undefined && !isPlainJson(value)) return { problem: "The value is not plain JSON" };
  const key = path.at(-1);
  if (key === undefined) return { problem: "No key to edit" };

  const root = scanObject(text, skipWs(text, start));
  const style = fileStyle(text, root);
  let obj = root;
  for (let d = 0; ; d++) {
    const dup = duplicateKey(obj);
    if (dup !== undefined) return { problem: `The key "${dup}" is in the file twice` };
    if (d === path.length - 1) break;
    const m = obj.members.find((x) => x.key === path[d]);
    if (!m || text[m.valueStart] !== "{") return { problem: `No object at "${path[d]}"` };
    obj = scanObject(text, m.valueStart);
  }

  const splice = (from: number, to: number, s: string): EditResult => ({
    text: text.slice(0, from) + s + text.slice(to),
  });
  const idx = obj.members.findIndex((m) => m.key === key);
  const member = obj.members[idx];

  if (value === undefined) {
    if (!member) return { text };
    const next = obj.members[idx + 1];
    const prev = obj.members[idx - 1];
    if (prev) return splice(prev.valueEnd, member.valueEnd, "");
    if (next) return splice(member.keyStart, next.keyStart, "");
    return splice(obj.open + 1, obj.close, "");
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
      text.slice(obj.open + 1, obj.close).includes("\n") || (obj !== root && style.unit !== "");
    if (multiLine) memberIndent = lineIndent(text, obj.open) + (style.unit || "  ");
  }
  // between members on one line: this object's own spacing, else the file's
  const sep =
    last && !last.gap.includes("\n") && (obj.members.length > 1 || last.gap !== "")
      ? last.gap
      : style.sep;
  const printed = print(value, memberIndent, {
    eol: multiLine ? eol : null,
    unit: style.unit || "  ",
    // inside a value on several lines, JSON's own ": "; on one line, the file's colon
    colon: multiLine ? ": " : colon,
    sep,
  });

  if (member) return splice(member.valueStart, member.valueEnd, printed);
  const entry = `${JSON.stringify(key)}${colon}${printed}`;
  if (!last) {
    const close = multiLine ? `${eol}${lineIndent(text, obj.open)}` : "";
    return splice(
      obj.open + 1,
      obj.close,
      `${multiLine ? eol + memberIndent : ""}${entry}${close}`,
    );
  }
  return splice(last.valueEnd, last.valueEnd, `,${multiLine ? eol + memberIndent : sep}${entry}`);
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
