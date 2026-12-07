/**
 * The "make it a prop" finding (`literalHintMessage`, packages/project) is shown as is in Live
 * Checks and `kinetic validate`: plain English from the project package, like every project
 * check. Its words pass the copy lint as console text (a Live Checks row, a CLI line).
 */
import { literalHintMessage } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { lintEntry } from "../../src/shared/strings/lint.js";

describe("the make-it-a-prop finding passes the copy lint", () => {
  const cases = [
    { kind: "color", literal: '"#ff5a36"' },
    { kind: "text", literal: '"LIVE"' },
    { kind: "number", literal: "140" },
  ] as const;
  for (const c of cases) {
    it(`for a ${c.kind}`, () => {
      const text = literalHintMessage("LowerThirdWithLogo", c);
      const found = lintEntry(
        `hints.${c.kind}`,
        { text, slot: "console", note: "A Live Checks row and a kinetic validate line." },
        { optOuts: {} },
      );
      expect(found.map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
    });
  }
});
