/**
 * Text files are checked out with LF everywhere (.gitattributes). A Windows checkout with
 * core.autocrlf=true used to get CRLF, and then the formatter failed every file and the
 * generated-docs check saw changes (found by the Windows CI job, which checks out that
 * way to keep this test meaningful).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
/** Folders whose files keep their bytes (CRLF, BOM): the v1 to v2 text-upgrade fixtures, and the
    starter fonts with their licences. */
const KEPT_AS_WRITTEN = [
  "packages/project/test/fixtures/v1/",
  "packages/project/test/fixtures/v1-migrated/",
  "apps/desktop/assets/fonts/",
];
const env: NodeJS.ProcessEnv = { ...process.env };
for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[k];
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" });

describe("line endings", () => {
  it("every text file asks for LF on checkout, whatever core.autocrlf says", () => {
    const out = git("check-attr", "eol", "--", "package.json", "scripts/heavy-lock.mjs", "x.md");
    expect(out.trim().split("\n")).toEqual([
      "package.json: eol: lf",
      "scripts/heavy-lock.mjs: eol: lf",
      "x.md: eol: lf",
    ]);
  });

  it("no tracked text file in this checkout has CRLF line ends", () => {
    // "i/lf w/crlf attr/... <tab>path" per file: the index, the working tree, the attributes
    const crlf = git("ls-files", "--eol")
      .split("\n")
      .filter((l) => /\bw\/(crlf|mixed)\b/.test(l))
      .filter((l) => !KEPT_AS_WRITTEN.some((dir) => l.includes(`\t${dir}`)));
    expect(crlf).toEqual([]);
  });

  it("keeps only those folders byte for byte (-text), nothing broader", () => {
    const lines = readFileSync(join(root, ".gitattributes"), "utf8")
      .split("\n")
      .filter((l) => /\s-text\b/.test(l));
    expect(lines).toEqual(KEPT_AS_WRITTEN.map((dir) => `${dir}** -text`));
  });

  it("images, fonts, media, archives, wasm and pdf are binary, never converted", () => {
    const files = ["a.png", "a.ttf", "a.woff2", "a.ico", "a.jpg", "a.mp4", "a.wav", "a.zip"];
    const more = ["a.wasm", "a.pdf"];
    const out = git("check-attr", "text", "--", ...files, ...more);
    expect(out.trim().split("\n")).toEqual([...files, ...more].map((f) => `${f}: text: unset`));
  });
});
