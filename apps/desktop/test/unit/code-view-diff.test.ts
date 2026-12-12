/**
 * An outside text is shown as one minimal change (plan Task 25A, spike report): what is the same
 * at the start and the end stays, so a cursor outside the changed span keeps its place.
 */
import { describe, expect, it } from "vitest";
import { minimalChange, textChanges } from "../../src/ui/code/view/diff.js";

const apply = (a: string, c: ReturnType<typeof minimalChange>) =>
  c ? a.slice(0, c.from) + c.insert + a.slice(c.to) : a;

describe("minimalChange", () => {
  const cases: [string, string][] = [
    ["", ""],
    ["abc", "abc"],
    ["abc", "abXc"],
    ["abc", ""],
    ["", "abc"],
    ["line1\nline2\nline3\n", "line1\nLINE2\nline3\n"],
    ["aaa", "aaaa"],
    ["x😀y", "x😁y"],
    ["😀", "😀😀"],
    ["a😀", "a😁"],
  ];
  it.each(cases)("%j -> %j round-trips", (a, b) => {
    expect(apply(a, minimalChange(a, b))).toBe(b);
  });

  it("is null for the same text, and keeps the common start and end", () => {
    expect(minimalChange("same", "same")).toBeNull();
    expect(minimalChange("line1\nline2\nline3\n", "line1\nLINE2\nline3\n")).toEqual({
      from: 6,
      to: 10,
      insert: "LINE",
    });
  });

  it("never splits a surrogate pair", () => {
    const c = minimalChange("x😀y", "x😁y");
    expect(c).toEqual({ from: 1, to: 3, insert: "😁" });
  });
});

const applyAll = (a: string, cs: ReturnType<typeof textChanges>) => {
  let out = "";
  let at = 0;
  for (const c of cs) {
    expect(c.from).toBeGreaterThanOrEqual(at);
    out += a.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + a.slice(at);
};

describe("textChanges (line by line)", () => {
  const doc = Array.from({ length: 50 }, (_, i) => `line ${i}\n`).join("");
  it("keeps the lines between scattered changes untouched", () => {
    const next = `// header\n${doc.replace("line 20\n", "line 20!\n").replace("line 49\n", "")}`;
    const cs = textChanges(doc, next);
    expect(applyAll(doc, cs)).toBe(next);
    expect(cs).toHaveLength(3);
    // line 10's text is in no change: a cursor there keeps its place
    const ten = doc.indexOf("line 10");
    expect(cs.every((c) => c.to <= ten || c.from > ten + 7)).toBe(true);
  });

  const cases: [string, string][] = [
    ["", "a\nb\n"],
    ["a\nb\n", ""],
    ["a\nb\nc", "a\nc"],
    ["a\nb\nc", "x\na\nb\nc\ny"],
    ["a\nb\nc\n", "c\nb\na\n"],
    ["no newline", "no newline at all"],
    ["😀\n😁\n", "😀\n😂\n"],
  ];
  it.each(cases)("%j -> %j round-trips", (a, b) => {
    expect(applyAll(a, textChanges(a, b))).toBe(b);
  });

  it("a wholly different big text still round-trips (one span past the edit limit)", () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}\n`).join("");
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}\n`).join("");
    expect(applyAll(a, textChanges(a, b))).toBe(b);
  });
});
