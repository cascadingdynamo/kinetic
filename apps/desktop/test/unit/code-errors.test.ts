import { expect, it } from "vitest";
import { codeLineHash } from "../../src/shared/code-line-hash.js";
import { bindCodeLocation } from "../../src/ui/checks/code-location.js";
import { errorsIn } from "../../src/ui/code/errors.js";

it("uses the failing line of this file and rejects stale or out-of-range locations", () => {
  const entry = (file: string, line: number, message: string) => ({
    ...bindCodeLocation(
      { severity: "error", message, open() {} },
      { file, line, lineHash: codeLineHash("bad") },
    ),
    sourceId: "checks.project",
  });
  expect(errorsIn("a", () => "\uFEFFbad", [entry("a", 1, "first")])).toEqual([
    { line: 1, message: "first" },
  ]);
  const errors = [entry("a", 2, "first"), entry("b", 2, "other file"), entry("a", 3, "gone")];
  expect(errorsIn("a", () => "ok\r\nbad", errors)).toEqual([{ line: 2, message: "first" }]);
  expect(errorsIn("a", () => "ok\nfixed", errors)).toEqual([]);
  expect(errorsIn("b", () => "ok\nbad", errors)).toEqual([{ line: 2, message: "other file" }]);
  expect(
    errorsIn(
      "c",
      () => {
        throw new Error("unrelated file");
      },
      errors,
    ),
  ).toEqual([]);
});
