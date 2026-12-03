/**
 * Text files are checked out with LF everywhere (.gitattributes). A Windows checkout with
 * core.autocrlf=true used to get CRLF, and then the formatter failed every file and the
 * generated-docs check saw changes (found by the Windows tooling CI job, which checks out that
 * way to keep this test meaningful).
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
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
    // "i/lf w/crlf attr/... file" per file: the index, the working tree, the attributes. A file
    // marked -text in .gitattributes keeps its bytes on purpose (the CRLF project fixture).
    const crlf = git("ls-files", "--eol")
      .split("\n")
      .filter((l) => /\bw\/(crlf|mixed)\b/.test(l) && !/\battr\/-text\b/.test(l));
    expect(crlf).toEqual([]);
  });

  it("images, fonts, media, archives, wasm and pdf are binary, never converted", () => {
    const files = ["a.png", "a.ttf", "a.woff2", "a.ico", "a.jpg", "a.mp4", "a.wav", "a.zip"];
    const more = ["a.wasm", "a.pdf"];
    const out = git("check-attr", "text", "--", ...files, ...more);
    expect(out.trim().split("\n")).toEqual([...files, ...more].map((f) => `${f}: text: unset`));
  });
});
