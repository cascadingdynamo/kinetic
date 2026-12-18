import { MAX_JSON_DEPTH, quoted, say, tooDeepProblem } from "@kinetic/engine";
import type { Problem } from "./problems.js";

/**
 * Offset (UTF-16 index) of the first character that makes `text` invalid JSON, or
 * `text.length` when the input ends too early, or -1 if `text` is valid. Independent of any
 * engine's JSON.parse error wording.
 */
function findJsonErrorOffset(text: string): number {
  let i = 0;
  const n = text.length;
  const fail = (at: number): never => {
    throw at;
  };
  const ws = (): void => {
    while (i < n && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r"))
      i++;
  };
  const digits = (): void => {
    const start = i;
    while (i < n && /[0-9]/.test(text[i] ?? "")) i++;
    if (i === start) fail(i);
  };
  const literal = (word: string): void => {
    for (const ch of word) {
      if (text[i] !== ch) fail(i);
      i++;
    }
  };
  const string = (): void => {
    i++; // opening quote
    for (;;) {
      const ch = text[i];
      if (ch === undefined) fail(n);
      else if (ch === '"') {
        i++;
        return;
      } else if (ch < " ") fail(i);
      else if (ch === "\\") {
        i++;
        const e = text[i];
        if (e === undefined) fail(n);
        else if (e === "u") {
          for (let k = 1; k <= 4; k++) {
            if (!/[0-9a-fA-F]/.test(text[i + k] ?? "")) fail(Math.min(i + k, n));
          }
          i += 5;
        } else if ('"\\/bfnrt'.includes(e)) i++;
        else fail(i);
      } else i++;
    }
  };
  const number = (): void => {
    if (text[i] === "-") i++;
    if (text[i] === "0") i++;
    else digits();
    if (text[i] === ".") {
      i++;
      digits();
    }
    if (text[i] === "e" || text[i] === "E") {
      i++;
      if (text[i] === "+" || text[i] === "-") i++;
      digits();
    }
  };
  const value = (): void => {
    ws();
    const ch = text[i];
    if (ch === undefined) fail(n);
    else if (ch === "{") {
      i++;
      ws();
      if (text[i] === "}") {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(Math.min(i, n));
        string();
        ws();
        if (text[i] !== ":") fail(Math.min(i, n));
        i++;
        value();
        ws();
        if (text[i] === ",") i++;
        else if (text[i] === "}") {
          i++;
          return;
        } else fail(Math.min(i, n));
      }
    } else if (ch === "[") {
      i++;
      ws();
      if (text[i] === "]") {
        i++;
        return;
      }
      for (;;) {
        value();
        ws();
        if (text[i] === ",") i++;
        else if (text[i] === "]") {
          i++;
          return;
        } else fail(Math.min(i, n));
      }
    } else if (ch === '"') string();
    else if (ch === "-" || (ch >= "0" && ch <= "9")) number();
    else if (ch === "t") literal("true");
    else if (ch === "f") literal("false");
    else if (ch === "n") literal("null");
    else fail(i);
  };
  try {
    value();
    ws();
    return i < n ? i : -1;
  } catch (at) {
    return typeof at === "number" ? at : -1;
  }
}

/**
 * Parses project text. A leading UTF-8 BOM is ignored. On a syntax error the problem carries a
 * 1-based line and column; the column counts UTF-16 code units (so an emoji counts as 2). A file
 * nested deeper than `MAX_JSON_DEPTH` is refused here (`json-too-deep`, #263), so nothing after
 * it (the checks, the writer, an undo) can overflow the stack walking it.
 */
export function parseProjectText(
  text: string,
  file?: string,
): { json: unknown } | { problem: Problem } {
  const src = text.startsWith("﻿") ? text.slice(1) : text;
  let json: unknown;
  try {
    json = JSON.parse(src) as unknown;
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    const offset = findJsonErrorOffset(src);
    let line = 1;
    let column = 1;
    if (offset >= 0) {
      for (let k = 0; k < offset; k++) {
        if (src[k] === "\n") {
          line++;
          column = 1;
        } else column++;
      }
    }
    const problem: Problem = {
      severity: "error",
      code: "json-syntax",
      message: say`Invalid JSON at line ${line}, column ${column}: ${quoted(raw)}`,
      path: [],
      line,
      column,
    };
    if (file !== undefined) problem.file = file;
    return { problem };
  }
  const deep = tooDeepProblem(json, say`project.json`, MAX_JSON_DEPTH);
  if (deep === null) return { json };
  const problem: Problem = { severity: "error", code: "json-too-deep", message: deep, path: [] };
  if (file !== undefined) problem.file = file;
  return { problem };
}
