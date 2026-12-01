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
});
