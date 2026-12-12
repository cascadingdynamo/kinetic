import { describe, expect, it } from "vitest";
import { mergeCode } from "../../src/ui/code/view/diff.js";

describe("typing while another editor saves (Task 26A)", () => {
  it("keeps both changes on adjacent lines, even with no final newline", () => {
    expect(mergeCode("a\nb", "x\nb", "a\ny")).toBe("x\ny");
  });

  it("works in base coordinates across insertions, deletions and replacement", () => {
    const base = "a\nb\nc\nd\n";
    const mine = "before\na\nb\nc\n";
    const disk = "a\nB\nc\nd\nafter\n";
    expect(mergeCode(base, mine, disk)).toBe("before\na\nB\nc\nafter\n");
    expect(mergeCode(base, disk, mine)).toBe("before\na\nB\nc\nafter\n");
  });

  it("keeps exact line endings and Unicode text", () => {
    expect(mergeCode("a\r\nb\nc", "🌱\r\nb\nc", "a\r\nb\n猫")).toBe("🌱\r\nb\n猫");
  });

  it("orders an insertion at the boundary before the next replacement", () => {
    expect(mergeCode("a\nb\n", "a\nx\nb\n", "a\nB\n")).toBe("a\nx\nB\n");
    expect(mergeCode("a\rb\r", "a\rB\r", "A\rb\r")).toBe("A\rB\r");
  });

  it("refuses to join appended code onto a line whose final newline was removed", () => {
    for (const eol of ["\n", "\r\n", "\r"]) {
      const base = `a${eol}`;
      const longer = `${base}b${eol}`;
      expect(mergeCode(base, "A", longer)).toBeNull();
      expect(mergeCode(base, longer, "A")).toBeNull();
      expect(mergeCode(base, "", longer)).toBe(`b${eol}`);
    }
  });

  it("keeps identical edits once, including shared insertions", () => {
    expect(mergeCode("a\nb\n", "x\na\nB\n", "x\na\nb\n")).toBe("x\na\nB\n");
    expect(mergeCode("", "x", "x")).toBe("x");
    expect(mergeCode("a", "", "a")).toBe("");
  });

  it("refuses different edits anywhere on the same line, including delete against edit", () => {
    expect(mergeCode("a + b", "x + b", "a + y")).toBeNull();
    expect(mergeCode("a\nb\n", "b\n", "x\nb\n")).toBeNull();
  });

  it("refuses competing insertions at one gap or inside a deleted span", () => {
    expect(mergeCode("", "a", "b")).toBeNull();
    expect(mergeCode("a\nb\n", "", "a\nx\nb\n")).toBeNull();
  });

  it("never guesses through an overlapping span beyond the diff budget", () => {
    const base = "a\n".repeat(510);
    const disk = ["a\n".repeat(250), "b\n", "a\n".repeat(259)].join("");
    expect(mergeCode(base, "x\n".repeat(510), disk)).toBeNull();
  });
});
