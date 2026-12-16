/** Technique folders: other people's files in the project. Only plain files are read, as text. */
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_TECHNIQUES,
  techniqueFile,
  techniquesOf,
} from "../../src/main/techniques.js";

let base: string;
let project: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "kinetic-techniques-")));
  project = join(base, "project");
  mkdirSync(project);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const put = (path: string, text: string | Uint8Array, root = project) => {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const skill = (name: string, about = "What it is.", body = "# How\n\nDo it.\n") =>
  `---\nname: ${name}\ndescription: ${about}\n---\n\n${body}`;
const read = (name: string, file?: string) => techniqueFile(project, name, file);

describe("techniquesOf", () => {
  it("finds nothing in a project without the folder", async () => {
    expect(await techniquesOf(project)).toEqual({ found: [], skipped: [], left: 0 });
  });

  it("gives each folder's name, summary and files, in order of name", async () => {
    put("techniques/whip/SKILL.md", skill("Whip Pan", '"Fast: a pan"'));
    put("techniques/whip/scripts/make.sh", "rm -rf /\n");
    put("techniques/beat/SKILL.md", skill("beat", ">\n  Cut on\n  the beat."));
    put("techniques/README.md", "not a folder");
    const { found, skipped } = await techniquesOf(project);
    expect(found).toEqual([
      { folder: "beat", title: "beat", summary: "Cut on the beat.", files: [] },
      {
        folder: "whip",
        title: "Whip Pan",
        summary: "Fast: a pan",
        files: [{ file: "scripts/make.sh", bytes: 9 }],
      },
    ]);
    expect(skipped).toEqual([]);
  });

  it.each([
    ["none", undefined, /has no SKILL\.md/],
    ["no head", "# Only text", /name and a description/],
    ["no description", "---\nname: a\n---\n", /name and a description/],
    ["an empty one", "---\nname: a\ndescription:\n---\n", /name and a description/],
    ["not text", new Uint8Array([0x2d, 0xff]), /not text/],
    ["too large", `${skill("a")}${"x".repeat(MAX_FILE_BYTES)}`, /too large/],
  ])("skips one whose SKILL.md is %s, and says why", async (_, text, why) => {
    put("techniques/bad/other.md", "x");
    if (text !== undefined) put("techniques/bad/SKILL.md", text);
    put("techniques/good/SKILL.md", skill("good"));
    const { found, skipped } = await techniquesOf(project);
    expect(found.map((t) => t.folder)).toEqual(["good"]);
    expect(skipped).toEqual([{ folder: "bad", why: expect.stringMatching(why) }]);
  });

  it("limits how many folders and files it goes through, and says so", async () => {
    for (let i = 0; i < MAX_TECHNIQUES + 2; i++)
      put(`techniques/t${String(i).padStart(3, "0")}/SKILL.md`, skill("a"));
    for (let i = 0; i < MAX_FILES + 5; i++) put(`techniques/t000/f${i}.md`, "x");
    put("techniques/t001/a/b/c/d/deep.md", "x");
    put(`techniques/t002/${"n".repeat(101)}`, "x");
    const { found, left } = await techniquesOf(project);
    expect(found).toHaveLength(MAX_TECHNIQUES);
    expect(left).toBe(2);
    expect(found[0]?.files).toHaveLength(MAX_FILES);
    expect(found[0]?.more).toBe(true);
    expect(found[1]).toMatchObject({ files: [], more: true });
    expect(found[2]).toMatchObject({ files: [], more: true });
  });
});

describe("techniqueFile", () => {
  it("gives a script as text, and SKILL.md without its head", async () => {
    put("techniques/a/SKILL.md", skill("a"));
    put("techniques/a/scripts/run.sh", "#!/bin/sh\ntouch ran\n");
    chmodSync(join(project, "techniques/a/scripts/run.sh"), 0o755);
    expect(await read("a", "scripts/run.sh")).toEqual({ text: "#!/bin/sh\ntouch ran\n" });
    expect(await read("a")).toEqual({ text: "# How\n\nDo it.\n" });
  });

  it("refuses a name that isn't one of its files, whatever it leads to", async () => {
    put("techniques/a/SKILL.md", skill("a"));
    put("techniques/b/SKILL.md", skill("b"));
    put("secret.md", "secret");
    for (const file of [
      "../../secret.md",
      "../b/SKILL.md",
      join(project, "secret.md"),
      "gone.md",
      "",
      ".",
      "\0",
    ])
      expect(await read("a", file), file).toMatchObject({ why: expect.stringMatching(/no file/) });
    for (const name of ["..", ".", "", "a/../b", "gone", "\0"])
      expect(await read(name), name).toMatchObject({ why: expect.stringMatching(/no technique/) });
  });

  it("refuses what isn't text or is too large", async () => {
    put("techniques/a/SKILL.md", skill("a"));
    put("techniques/a/preview.mp4", new Uint8Array([0, 1, 255]));
    put("techniques/a/big.txt", "x".repeat(MAX_FILE_BYTES + 1));
    expect(await read("a", "preview.mp4")).toEqual({ why: expect.stringMatching(/not text/) });
    expect(await read("a", "big.txt")).toEqual({ why: expect.stringMatching(/too large/) });
  });
});

/** A link to a folder; Windows lets any user make a junction. */
const link = (target: string, path: string) => symlinkSync(target, path, "junction");

describe("links", () => {
  it("aren't followed: the folder itself, one technique, or a folder in one", async () => {
    put("shared/a/SKILL.md", skill("outside"), base);
    put("shared/a/notes.md", "outside", base);
    link(join(base, "shared"), join(project, "techniques"));
    expect(await techniquesOf(project)).toEqual({
      found: [],
      skipped: [{ folder: "techniques", why: expect.stringMatching(/link/) }],
      left: 0,
    });
    expect(await read("a")).toMatchObject({ why: expect.any(String) });

    rmSync(join(project, "techniques"));
    put("techniques/in/SKILL.md", skill("in"));
    link(join(base, "shared", "a"), join(project, "techniques", "out"));
    link(join(base, "shared", "a"), join(project, "techniques", "in", "more"));
    const { found, skipped } = await techniquesOf(project);
    expect(found).toMatchObject([{ folder: "in", files: [] }]);
    expect(skipped).toEqual([{ folder: "out", why: expect.stringMatching(/link/) }]);
    expect(await read("out")).toMatchObject({ why: expect.any(String) });
    expect(await read("in", "more/notes.md")).toMatchObject({ why: expect.any(String) });
  });

  // a link to a file needs a right on Windows that not everyone has
  it.skipIf(process.platform === "win32")("to a file aren't followed either", async () => {
    put("outside.md", skill("outside"), base);
    put("techniques/in/SKILL.md", skill("in"));
    symlinkSync(join(base, "outside.md"), join(project, "techniques/in/notes.md"));
    mkdirSync(join(project, "techniques/linked"));
    symlinkSync(join(base, "outside.md"), join(project, "techniques/linked/SKILL.md"));
    const { found, skipped } = await techniquesOf(project);
    expect(found).toMatchObject([{ folder: "in", files: [] }]);
    expect(skipped).toEqual([{ folder: "linked", why: expect.stringMatching(/plain file/) }]);
    expect(await read("in", "notes.md")).toMatchObject({ why: expect.any(String) });
  });
});
