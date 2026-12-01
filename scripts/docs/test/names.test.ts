import { describe, expect, it } from "vitest";
import { checkNames, OLD_NAMES } from "../check-names.ts";
import { tempRepo, writeFiles } from "./helpers.ts";

// Built from parts so this file does not trip the check itself.
const OLD = ["video", "app"].join("-");
const OLD_ENV = ["VIDEO", "APP", "DIAGNOSTICS_DIR"].join("_");
const OLD_FONT = ["va", "font", "x"].join("-");

describe("checkNames (the app is Kinetic; the old working name must not come back)", () => {
  it("knows the old names", () => {
    expect(OLD_NAMES.source).toContain("video");
  });

  it("flags the old name in tracked files with file:line", () => {
    const root = tempRepo(
      {
        "README.md": `# Kinetic\n\nRun ${OLD} now.\n`,
        "src/a.ts": `process.env.${OLD_ENV};\nconst f = "${OLD_FONT}";\n`,
      },
      true,
    );
    const f = checkNames(root);
    expect(f).toEqual([
      expect.objectContaining({ file: "README.md", line: 3 }),
      expect.objectContaining({ file: "src/a.ts", line: 1 }),
      expect.objectContaining({ file: "src/a.ts", line: 2 }),
    ]);
  });

  it("allows history folders and links to history files", () => {
    const root = tempRepo(
      {
        [`docs/superpowers/specs/2026-${OLD}-design.md`]: `# ${OLD}\n`,
        "docs/decisions/0001-x.md": `${OLD}\n`,
        "docs/archive/v0.1.0/plan.md": `${OLD}\n`,
        "spikes/a.ts": `${OLD}\n`,
        "CHANGELOG.md": `${OLD}\n`,
        "docs/README.md": `[spec](superpowers/specs/2026-${OLD}-design.md)\n`,
        "docs/doc-map.json": `["docs/superpowers/specs/2026-${OLD}-design.md"]\n`,
      },
      true,
    );
    expect(checkNames(root)).toEqual([]);
  });

  it("ignores untracked files", () => {
    const root = tempRepo({ "README.md": "# Kinetic\n" }, true);
    writeFiles(root, { "notes.txt": `${OLD}\n` });
    expect(checkNames(root)).toEqual([]);
  });
});
