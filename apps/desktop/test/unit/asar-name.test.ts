import { expect, it } from "vitest";
import { asarItem, asarRefusal, isAsarName } from "../../src/shared/asar-name.js";
import { codeFileRefusal } from "../../src/shared/code-files.js";
import { nameRefusedError } from "../../src/ui/code-editor/words.js";

// as Electron 45 answers in Node mode, and the endings Windows drops from a name
it.each(["x.asar", "X.ASAR", "x.AsAr", ".asar", "x .asar", "x.asar.asar", "x.asar.", "x.asar. ."])(
  "takes %j for an archive",
  (name) => expect(isAsarName(name)).toBe(true),
);
it.each([
  "asar",
  "xasar",
  "asar-notes.md",
  "x.asar.txt",
  "x.asar.unpacked",
  "x.asarx",
  "x. asar",
  "x.\u{e1}sar",
  "my.asar notes",
])("leaves %j alone", (name) => expect(isAsarName(name)).toBe(false));

it("names the first such part, by its path", () => {
  expect(asarItem("media/x.asar/y.asar/a.png")).toBe("media/x.asar");
  expect(asarItem("media/x.asar.txt")).toBeNull();
});

it("says which item to rename, and shows a long path by its end", () => {
  expect(asarRefusal("media/x.asar")).toBe(
    'Kinetic can\'t use files or folders ending in “.asar”. Rename "media/x.asar" without “.asar”.',
  );
  const long = asarRefusal(`${"a/".repeat(500)}x.asar`);
  expect(long.length).toBeLessThan(200);
  expect(long).toContain('/x.asar"');
});

it("refuses a code file's name, and says so under the name field", () => {
  expect(codeFileRefusal("components/x.asar/a.ts")).toMatchObject({
    code: "code.asarName",
    message: expect.stringContaining('"components/x.asar"'),
    field: "file",
  });
  expect(codeFileRefusal("components/x.asar.ts")).toBeNull();
  expect(nameRefusedError("code.asarName", "components/x.asar/a.ts")?.fix).toBe(
    "Rename components/x.asar without “.asar”.",
  );
});
