/**
 * A code view's line ends (25A review I1): CodeMirror holds "\n" only, so a CRLF file is shown
 * with "\n" and given back with "\r\n" on every line: saving never rewrites a file's line ends,
 * and an outside text in CRLF diffs line by line against the shown one.
 */
import { describe, expect, it } from "vitest";
import { textChanges } from "../../src/ui/code/view/diff.js";
import { lineEndOf, toShown, toTold } from "../../src/ui/code/view/line-ends.js";

describe("a code view's line ends", () => {
  it("a file with CRLF line ends is CRLF; any other is LF", () => {
    expect(lineEndOf("a\r\nb\r\n")).toBe("\r\n");
    expect(lineEndOf("a\nb\n")).toBe("\n");
    expect(lineEndOf("one line")).toBe("\n");
    expect(lineEndOf("")).toBe("\n");
  });

  it("shown with LF, told back with the file's own end: a round trip is the same bytes", () => {
    const crlf = "const a = 1;\r\nconst b = 2;\r\n";
    expect(toShown(crlf)).toBe("const a = 1;\nconst b = 2;\n");
    expect(toTold(toShown(crlf), "\r\n")).toBe(crlf);
    expect(toTold("a\nb", "\n")).toBe("a\nb");
  });

  it("typing in a CRLF file gives back CRLF on every line, the new ones too", () => {
    const shown = `${toShown("a\r\nb\r\n")}c\nd\n`;
    expect(toTold(shown, "\r\n")).toBe("a\r\nb\r\nc\r\nd\r\n");
  });

  it("an outside CRLF text with one edit is one small change against the shown text", () => {
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i}`);
    const shown = toShown(`${lines.join("\r\n")}\r\n`);
    lines[150] = "line 150 edited";
    const next = toShown(`${lines.join("\r\n")}\r\n`);
    const cs = textChanges(shown, next);
    expect(cs).toHaveLength(1);
    expect((cs[0] as { insert: string }).insert).toBe(" edited");
  });

  it("a mixed file takes the end most of its lines use: one stray CRLF doesn't turn an LF file CRLF (25A re-review R1)", () => {
    expect(lineEndOf("a\nb\nc\r\nd\n")).toBe("\n");
    expect(lineEndOf("a\r\nb\r\nc\nd\r\n")).toBe("\r\n");
    // a tie keeps LF
    expect(lineEndOf("a\r\nb\n")).toBe("\n");
  });

  it("a lone CR is a line end as CodeMirror holds it, so an outside text with one diffs as nothing new (25A re-review R2)", () => {
    expect(toShown("a\rb\r\nc")).toBe("a\nb\nc");
    expect(textChanges(toShown("a\rb\n"), toShown("a\rb\n"))).toEqual([]);
  });
});
