/**
 * One length, one resolver (#273): the project's length is worked out only by the engine's
 * `projectLength`. Code never reads `settings.durationFrames` for a length, since it may be "fit"
 * (Match Length to Final Clip) and then the clips decide it. A read of `.durationFrames` is
 * allowed only where listed here, each with why it is not a second calculation; a listed file
 * that no longer reads it fails too, so the list stays true.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../../..");
const SOURCES = ["packages/engine/src", "packages/project/src", "apps/desktop/src"];

/** Files that may read `.durationFrames`, and why. */
const ALLOWED: Record<string, string> = {
  "packages/engine/src/length.ts": "the resolver itself",
  "packages/project/src/frame-values.ts":
    "a frame rate change keeps a set length at least 1 frame (the stored value, not a length)",
  "apps/desktop/src/main/cli.ts": "says whether the length matches the final clip (the mode)",
  "apps/desktop/src/ui/store.ts": "checks the stored value is a length at all (the mode)",
  "apps/desktop/src/ui/settings/video.tsx": "the Length row shows and edits the stored mode",
};

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

/** Source without comments, so a doc mention isn't a read. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

describe("the project's length has one resolver", () => {
  it("no code reads settings.durationFrames for a length outside the listed files", () => {
    const readers = SOURCES.flatMap((d) => files(join(ROOT, d)))
      .filter((f) => /\.durationFrames\b/.test(code(readFileSync(f, "utf8"))))
      .map((f) => relative(ROOT, f).split("\\").join("/"));
    expect(readers.filter((f) => !(f in ALLOWED))).toEqual([]);
    expect(Object.keys(ALLOWED).filter((f) => !readers.includes(f))).toEqual([]);
  });
});
