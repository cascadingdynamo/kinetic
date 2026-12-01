import { describe, expect, it } from "vitest";
import { parseProjectText } from "../src/index.js";

describe("parseProjectText", () => {
  it("returns json", () => {
    expect(parseProjectText('{"a":1}')).toEqual({ json: { a: 1 } });
  });
  it("reports 1-based line/column on syntax error", () => {
    const r = parseProjectText('{\n  "a": 1,\n}', "project.json");
    expect("problem" in r).toBe(true);
    if (!("problem" in r)) return;
    expect(r.problem.code).toBe("json-syntax");
    expect(r.problem.severity).toBe("error");
    expect(r.problem.line).toBe(3);
    expect(r.problem.column).toBe(1);
    expect(r.problem.file).toBe("project.json");
  });
  it("falls back to 1:1 on empty input", () => {
    const r = parseProjectText("");
    if (!("problem" in r)) throw new Error("expected problem");
    expect(r.problem.line).toBeGreaterThanOrEqual(1);
    expect(r.problem.column).toBeGreaterThanOrEqual(1);
  });

  const at = (text: string) => {
    const r = parseProjectText(text);
    if (!("problem" in r)) throw new Error("expected problem");
    return [r.problem.line, r.problem.column];
  };

  it("finds the line without relying on the engine message", () => {
    expect(at('{\n "a": 1,\n "b": }')).toEqual([3, 7]);
  });
  it("reports truncated input at the end of the last line", () => {
    expect(at('{\n "a": [1,\n  2')).toEqual([3, 4]);
    expect(at('{\n "a": "abc')).toEqual([2, 11]);
  });
  it("covers literals, numbers and string escapes", () => {
    expect(at("[tru]")).toEqual([1, 5]);
    expect(at("[01]")).toEqual([1, 3]);
    expect(at("[1.]")).toEqual([1, 4]);
    expect(at('["a\\qb"]')).toEqual([1, 5]);
    expect(at('["\\u12G4"]')).toEqual([1, 7]);
    expect(at('{"a":1} x')).toEqual([1, 9]);
  });
  it("counts columns in UTF-16 code units (emoji = 2)", () => {
    expect(at('{"a": "\u{1F600}",\n"b": 1 "c": 2}')).toEqual([2, 8]);
    expect(at('{"a": "\u{1F600}" "b": 1}')).toEqual([1, 12]);
  });
  it("ignores a leading BOM", () => {
    expect(parseProjectText('\uFEFF{"a":1}')).toEqual({ json: { a: 1 } });
    expect(at('\uFEFF{"a":}')).toEqual([1, 6]);
  });
});
