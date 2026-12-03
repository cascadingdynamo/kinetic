/**
 * Extensions reach the app only through the API object. The import rule
 * (extensions-use-only-the-public-api) can't see globals, so this scans their code for them.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// A name right after a quote is text, not a global (the command id "window.show.checks").
const FORBIDDEN = /(?<!["'`])\b(window|document|navigator|globalThis)\b|__kinetic/g;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/** "<file>: <global>" for every forbidden global in the files under `root`. */
function globalsIn(root: string): string[] {
  return files(root).flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(FORBIDDEN)].map(
      (m) => `${relative(root, f).replaceAll(sep, "/")}: ${m[0]}`,
    ),
  );
}

describe("extension code", () => {
  it("uses no globals (window, document, navigator, globalThis, __kinetic)", () => {
    expect(globalsIn(join(import.meta.dirname, "../../src/ui/extensions"))).toEqual([]);
  });

  it("the scan finds them (so an empty result means something)", () => {
    const tmp = mkdtempSync(join(tmpdir(), "ext-globals-"));
    try {
      mkdirSync(join(tmp, "x"));
      writeFileSync(join(tmp, "x/index.ts"), "window.kinetic; globalThis.__kineticTest;\n");
      writeFileSync(
        join(tmp, "x/ok.ts"),
        'const windowSize = 1; // a word, not a global\nrun("window.show.checks");\n',
      );
      expect(globalsIn(tmp)).toEqual([
        "x/index.ts: window",
        "x/index.ts: globalThis",
        "x/index.ts: __kinetic",
      ]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
