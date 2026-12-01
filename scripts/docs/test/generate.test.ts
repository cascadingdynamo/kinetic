import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkGenerated, HEADER, writeGenerated } from "../generate.ts";
import { tempRepo } from "./helpers.ts";

const gen = [{ out: "docs/generated/fake.md", generate: async () => "# Fake\n" }];

describe("generated docs", () => {
  it("passes after gen and fails after a hand edit", async () => {
    const root = tempRepo({ "docs/generated/.gitkeep": "" });
    expect((await checkGenerated(root, gen)).length).toBeGreaterThan(0);
    await writeGenerated(root, gen);
    const file = join(root, "docs/generated/fake.md");
    expect(readFileSync(file, "utf8").startsWith(HEADER)).toBe(true);
    expect(await checkGenerated(root, gen)).toEqual([]);
    writeFileSync(file, `${readFileSync(file, "utf8")}hand edit\n`);
    const f = await checkGenerated(root, gen);
    expect(f).toHaveLength(1);
    expect(f[0]?.file).toBe("docs/generated/fake.md");
  });

  it("flags generated files that no generator owns", async () => {
    const root = tempRepo({});
    mkdirSync(join(root, "docs/generated"), { recursive: true });
    writeFileSync(join(root, "docs/generated/stray.md"), "x");
    expect(await checkGenerated(root, [])).toHaveLength(1);
  });
});
