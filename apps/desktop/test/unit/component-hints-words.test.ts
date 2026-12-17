/**
 * The "make it a prop" finding (`literalHintMessage`, packages/project) is shown as is in Live
 * Checks and `kinetic validate`: plain English from the project package, like every project
 * check. Its words pass the copy lint as console text (a Live Checks row, a CLI line).
 */
import { literalHintMessage } from "@kinetic/project";
import { expect, it } from "vitest";
import { lintEntry } from "../../src/shared/strings/lint.js";

const values = [
  { kind: "color", literal: '"#ff5a36"', line: 4 },
  { kind: "text", literal: '"LIVE"', line: 7 },
  { kind: "number", literal: "140", line: 9 },
  { kind: "number", literal: "24", line: 12 },
] as const;

it.each([1, 2, 4])("the make-it-a-prop finding about %i values passes the copy lint", (count) => {
  const text = literalHintMessage("LowerThirdWithLogo", values.slice(0, count));
  const found = lintEntry(
    "hints.message",
    { text, slot: "console", note: "A Live Checks row and a kinetic validate line." },
    { optOuts: {} },
  );
  expect(found.map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
});
