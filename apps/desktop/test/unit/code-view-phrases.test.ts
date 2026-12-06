/**
 * Every word CodeMirror says (its phrases: fold markers, screen reader announcements) comes from
 * the strings (25A review M4). This bundles the code view as the build does (esbuild, in memory)
 * and finds each `phrase("…")` (and `phrase(a ? "…" : "…")`) in what is bundled: a CodeMirror
 * update, or a package added (48B's search), that says a new phrase fails here until it has a
 * strings key.
 */
import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { codeMirrorPhrases } from "../../src/ui/code/load.js";

function phrasesIn(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\.phrase\(([^)]*)\)/g))
    for (const s of (m[1] as string).matchAll(/"([^"]+)"|'([^']+)'/g))
      out.push((s[1] ?? s[2]) as string);
  return out;
}

describe("CodeMirror's words", () => {
  it("every phrase the bundled code view says has a strings key, and no key is for a phrase gone", async () => {
    const r = await build({
      entryPoints: [join(import.meta.dirname, "../../src/ui/code/view/index.ts")],
      bundle: true,
      format: "esm",
      write: false,
      minify: false,
      logLevel: "silent",
    });
    const bundled = (r.outputFiles[0] as { text: string }).text;
    const said = [...new Set(phrasesIn(bundled))].sort();
    expect(said).toEqual(Object.keys(codeMirrorPhrases()).sort());
  }, 30_000);

  it("the reader finds a phrase, and both of a choice", () => {
    expect(phrasesIn('x.phrase("close"); y.phrase(open ? "Fold line" : "Unfold line")')).toEqual([
      "close",
      "Fold line",
      "Unfold line",
    ]);
  });
});
