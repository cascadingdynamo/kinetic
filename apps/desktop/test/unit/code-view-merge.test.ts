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

  it("does not duplicate shared inserted lines next to a replacement", () => {
    const base = "run();\n";
    const changed = "newRun();\n";
    const extra = "const x = 1;\n";
    for (const first of [true, false]) {
      const add = (line: string) => (first ? extra + line : line + extra);
      for (const [left, right] of [
        [add(base), add(changed)],
        [add(changed), add(base)],
      ] as const) {
        const merged = mergeCode(base, left, right);
        expect([null, add(changed)]).toContain(merged);
      }
    }
  });

  it("does not duplicate declarations when another deletion masks an insertion", () => {
    const base = "run();\nold();\n";
    const declaration = "const x = 1;\n";
    for (const first of [true, false]) {
      const add = (text: string) => (first ? declaration + text : text + declaration);
      for (const replacement of ["newRun();\n", ""]) {
        expect(mergeCode(base, add(base), add(replacement))).toBeNull();
        expect(mergeCode(base, add(replacement), add(base))).toBeNull();
      }
    }
  });

  it("rejects duplicate declarations hidden by deletions on both sides of a gap", () => {
    const base = "a();\nb();\nc();\nd();\n";
    const left = "A();\nconst x = 1;\nc();\nd();\n";
    const right = "a();\nb();\nconst x = 1;\nD();\n";
    expect(mergeCode(base, left, right)).toBeNull();
    expect(mergeCode(base, right, left)).toBeNull();
  });

  it("spots the same declaration even when its line ending differs or is absent", () => {
    const base = "a();\nb();\n";
    const left = "a();\nconst x = 1;\nb();\n";
    for (const eol of ["", "\r", "\r\n"]) {
      const right = `a();\nconst x = 1;${eol}`;
      expect(mergeCode(base, left, right)).toBeNull();
      expect(mergeCode(base, right, left)).toBeNull();
    }
  });

  it("rejects a shared line inside both adjacent replacements", () => {
    const base = "a\nb\nc\nd\ne\nf\n";
    const left = "A\nconst x = 1;\ny\nd\ne\nf\n";
    const right = "a\nb\nc\nz\nconst x = 1;\nF\n";
    expect(mergeCode(base, left, right)).toBeNull();
    expect(mergeCode(base, right, left)).toBeNull();
  });

  it("does not interleave competing insertions at the edge of a replacement", () => {
    for (const [left, right] of [
      ["x\nB\n", "y\nb\n"],
      ["B\nx\n", "b\ny\n"],
    ] as const) {
      expect(mergeCode("b\n", left, right)).toBeNull();
      expect(mergeCode("b\n", right, left)).toBeNull();
    }
  });

  it("keeps a shared gap safe when both adjacent lines also change", () => {
    expect(mergeCode("a\nb\n", "A\nx\nb\n", "a\nx\nB\n")).toBeNull();
    expect(mergeCode("a\nb\n", "A\nx\nb\n", "a\ny\nB\n")).toBeNull();
  });

  it("never guesses through an overlapping span beyond the diff budget", () => {
    const base = "a\n".repeat(510);
    const disk = ["a\n".repeat(250), "b\n", "a\n".repeat(259)].join("");
    expect(mergeCode(base, "x\n".repeat(510), disk)).toBeNull();
  });
});
