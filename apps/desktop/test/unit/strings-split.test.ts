import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { areas, en } from "../../src/shared/strings/en/index.js";

const EN_DIR = join(__dirname, "../../src/shared/strings/en");

/** Each key that two area files both define, as a message naming the key and both files. */
export function duplicateKeys(tables: Record<string, object>): string[] {
  const owner = new Map<string, string>();
  const found: string[] = [];
  for (const [file, table] of Object.entries(tables)) {
    for (const key of Object.keys(table)) {
      const first = owner.get(key);
      if (first === undefined) owner.set(key, file);
      else found.push(`"${key}" is in both en/${first}.ts and en/${file}.ts`);
    }
  }
  return found;
}

describe("the English strings split by area (docs/guide/strings.md)", () => {
  it("finds a key two files share and names both", () => {
    expect(duplicateKeys({ a: { "x.y": 1, "x.z": 1 }, b: { "x.y": 2 } })).toEqual([
      '"x.y" is in both en/a.ts and en/b.ts',
    ]);
  });

  it("has no key in two area files", () => {
    expect(duplicateKeys(areas)).toEqual([]);
  });

  it("lists every area file in index.ts, so none is left out of the merged table", () => {
    const files = readdirSync(EN_DIR)
      .filter((f) => f.endsWith(".ts") && f !== "index.ts")
      .map((f) => f.slice(0, -3));
    expect(Object.keys(areas).sort()).toEqual(files.sort());
    const total = Object.values(areas).reduce((n, t) => n + Object.keys(t).length, 0);
    expect(Object.keys(en).length).toBe(total);
  });

  it("keeps each area file under 400 lines", () => {
    // read lazily: a long file is a hint to split it, not a reason to fail on content
    const long = readdirSync(EN_DIR).filter(
      (f) => f.endsWith(".ts") && readLines(join(EN_DIR, f)) > 400,
    );
    expect(long).toEqual([]);
  });
});

function readLines(file: string): number {
  return readFileSync(file, "utf8").split("\n").length;
}
