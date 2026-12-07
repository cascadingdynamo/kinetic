/**
 * A file path is never taken from a file URL's `.pathname`: on Windows that is "/D:/a/…", which
 * `node:fs` and `node:path` read as a folder under the current drive (a test that passed on Linux
 * failed on the Windows runner with ENOENT on "D:\D:\a\…"). Use `fileURLToPath(url)`, as the rest
 * of the repo does. Scans the tests and scripts, where paths are built from `import.meta.url`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// spelled in parts, so this file holds no finding of its own
const META_URL = ["import", "meta", "url"].join(".");

/** The lines (1-based) where a `.pathname` is read off a URL built from `import.meta.url`. */
function metaUrlPathnames(text: string): number[] {
  const lines: number[] = [];
  const meta = META_URL.replace(/\./g, "\\.");
  // the URL closed then .pathname, over one line or several, or .pathname straight off it
  const re = new RegExp(`${meta}\\s*(?:,\\s*)?(?:\\)\\s*)?\\.pathname\\b`, "g");
  for (const m of text.matchAll(re)) {
    const at = (m.index ?? 0) + m[0].lastIndexOf(".pathname");
    lines.push(text.slice(0, at).split("\n").length);
  }
  return lines;
}

const SCANNED = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === "node_modules" || n === "dist") return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : SCANNED.test(n) ? [p] : [];
  });
}
/** apps/*\/test, packages/*\/test and scripts. */
function scannedFiles(): string[] {
  const tests = (top: string) =>
    readdirSync(join(ROOT, top)).flatMap((n) => {
      const t = join(ROOT, top, n, "test");
      try {
        return statSync(t).isDirectory() ? files(t) : [];
      } catch {
        return [];
      }
    });
  return [...tests("apps"), ...tests("packages"), ...files(join(ROOT, "scripts"))];
}

describe("no file path from a file URL's .pathname", () => {
  it("finds .pathname read off an import.meta.url URL, on one line or over several", () => {
    const text = [
      "const ok = fileURLToPath(new URL('.', META));",
      "const a = new URL('../x/', META).pathname;", // 2
      "const b = new URL(",
      "  '../y/',",
      "  META,",
      ").pathname;", // 6
      "const c = META.pathname;", // 7
      "const d = new URL('https://e.org/').pathname;",
    ]
      .join("\n")
      .replaceAll("META", META_URL);
    expect(metaUrlPathnames(text)).toEqual([2, 6, 7]);
  });

  it("the tests and scripts have none (use fileURLToPath)", () => {
    const found = scannedFiles().flatMap((f) =>
      metaUrlPathnames(readFileSync(f, "utf8")).map(
        (line) => `${relative(ROOT, f).split(sep).join("/")}:${line}`,
      ),
    );
    expect(found).toEqual([]);
    // the scan reaches the trees it is meant for
    expect(scannedFiles().some((f) => f.includes(`${sep}apps${sep}desktop${sep}test${sep}`))).toBe(
      true,
    );
  });

  it("a planted one in a scanned file is found and named (mutation check)", () => {
    const planted = readFileSync(
      join(ROOT, "apps/desktop/test/unit/kit-cut-fade.test.ts"),
      "utf8",
    ).concat(`\nconst bad = new URL("../", ${META_URL}).pathname;\n`);
    const lines = metaUrlPathnames(planted);
    expect(lines).toEqual([planted.split("\n").length - 1]);
  });
});
