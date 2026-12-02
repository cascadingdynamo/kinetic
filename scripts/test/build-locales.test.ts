import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script
import * as locales from "../../apps/desktop/build-locales.mjs";

const { copyLocales } = locales as { copyLocales: (from: string, to: string) => string[] };

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-build-locales-"));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("copyLocales (build.mjs: src/shared/strings/locales -> dist/locales)", () => {
  it("copies the .json files only", () => {
    const from = temp();
    const to = join(temp(), "locales");
    writeFileSync(join(from, "de.json"), "{}");
    writeFileSync(join(from, ".gitkeep"), "");
    writeFileSync(join(from, "notes.txt"), "x");
    expect(copyLocales(from, to)).toEqual(["de.json"]);
    expect(readdirSync(to)).toEqual(["de.json"]);
  });

  it("drops a language removed since the last build, so the app falls back to English", () => {
    const from = temp();
    const to = join(temp(), "locales");
    mkdirSync(to);
    writeFileSync(join(to, "fr.json"), "{}");
    writeFileSync(join(from, "de.json"), "{}");
    copyLocales(from, to);
    expect(readdirSync(to)).toEqual(["de.json"]);
  });

  it("makes an empty folder when there are none", () => {
    const from = temp();
    const to = join(temp(), "locales");
    expect(copyLocales(from, to)).toEqual([]);
    expect(existsSync(to)).toBe(true);
  });
});
