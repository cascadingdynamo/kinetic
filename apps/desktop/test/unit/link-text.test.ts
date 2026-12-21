/**
 * A path in a project goes on only past what the disk says is no link, or isn't there. Where the
 * check can't tell where something leads, every way into a project refuses it and names the item.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, win32 } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { readCodeFile } from "../../src/main/code-files.js";
import { resolveInProject } from "../../src/main/editor.js";
import { confine } from "../../src/main/mcp/projects.js";
import { whyNotWrite } from "../../src/main/output-guard.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { LinkReadError, traceLinks, wayOut } from "../../src/main/way-out.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** What Node puts in a text for bytes that aren't UTF-8. A name may also really hold it. */
const UNKNOWN = "\u{fffd}";

describe("a link whose text can't be known", () => {
  const systems = [
    { name: "posix", paths: posix, root: "/nowhere/project" },
    { name: "win32", paths: win32 as typeof posix, root: "C:\\nowhere\\project" },
  ];
  /** A disk that holds only links, as Node reads their text. */
  const reads = (links: Record<string, string>) => async (path: string) => {
    const text = links[path];
    if (text === undefined) throw Object.assign(new Error("no link"), { code: "EINVAL" });
    return text;
  };

  it.each(systems)("counts as leading outside ($name)", async ({ paths, root }) => {
    const readlink = reads({ [paths.join(root, "dir")]: UNKNOWN });
    for (const given of ["dir", "dir/a.png"])
      expect(await wayOut(root, given, { path: paths, readlink })).not.toBeNull();
    expect(await wayOut(root, "other/a.png", { path: paths, readlink })).toBeNull();
  });

  it.each(systems)("never passes for a link without an end ($name)", async ({ paths, root }) => {
    // callers take the path itself as the answer for links in a circle: a missing file
    const readlink = reads({ [paths.join(root, UNKNOWN)]: UNKNOWN });
    const out = await wayOut(root, `${UNKNOWN}/a.png`, { path: paths, readlink });
    expect(out).not.toBeNull();
    expect(out).not.toBe(paths.join(root, UNKNOWN, "a.png"));
  });
});

describe("what the disk answers for a link", () => {
  const at = (code: string | undefined, paths = posix) =>
    wayOut(paths === posix ? "/p" : "C:\\p", "a/b.png", {
      path: paths,
      readlink: async () => {
        throw Object.assign(new Error("answer"), { code });
      },
    });

  it.each(["EINVAL", "ENOENT", "ENOTDIR"])("goes on after %s", async (code) => {
    expect(await at(code)).toBeNull();
  });

  it.each([
    "ENAMETOOLONG",
    "EACCES",
    "EPERM",
    "EIO",
    "EMFILE",
    "EBUSY",
    "ELOOP",
    "UNKNOWN",
    undefined,
  ])("stops after %s and names the item", async (code) => {
    await expect(at(code)).rejects.toThrow(LinkReadError);
    await expect(at(code)).rejects.toThrow('"a"');
  });

  it("goes on after EISDIR only on Windows: a drive that can't hold links", async () => {
    expect(await at("EISDIR", win32 as typeof posix)).toBeNull();
    await expect(at("EISDIR")).rejects.toThrow(LinkReadError);
  });
});

let base: string;
let dir: string;
beforeEach(() => {
  base = realTempDir("kinetic-link-text-");
  dir = join(base, "project");
  mkdirSync(join(base, "outside"));
  writeFileSync(join(base, "outside", "data.json"), '"OUTSIDE"');
  write("project.json", project("dir/data.json"));
});
afterEach(() => {
  // rm goes in step by step, so it also removes what lies below a path over the system's limit
  if (process.platform === "win32") rmSync(base, { recursive: true, force: true });
  else execFileSync("rm", ["-rf", base]);
});

const write = (file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const project = (path: string) =>
  JSON.stringify({ schemaVersion: 1, assets: [{ id: "a", type: "image", path }] });
const component = (load: string) =>
  write(
    "components/t.ts",
    'import { defineComponent } from "kinetic";\nconst load = (name: string) => ' +
      load +
      ';\nexport default defineComponent({ name: "T", props: {}, draw() { load("data"); } });\n',
  );

it("a name that really holds U+FFFD is judged by where it leads", async () => {
  write(`${UNKNOWN}/data.json`, '"INSIDE"');
  symlinkSync(join(dir, UNKNOWN), join(dir, "dir"), "junction");
  expect(await traceLinks(dir, "dir/data.json")).toEqual({
    path: join(dir, UNKNOWN, "data.json"),
    outside: false,
  });
  const loaded = await loadProjectFolder(dir);
  expect([...loaded.assetFiles.keys()]).toEqual(["a"]);
});

it("an import pattern looks through a folder that is really named U+FFFD", async () => {
  write(`lib/${UNKNOWN}/data.json`, '"INSIDE"');
  component('import("../lib/" + name + ".json")');
  const { code, problems } = await bundleComponents(dir);
  expect(problems.filter((p) => p.severity === "error")).toEqual([]);
  expect(code).toContain("INSIDE");
});

// Windows has no way to make such a link from Node
describe.skipIf(process.platform === "win32")("a real link with such a text", () => {
  const FF = Buffer.from([0xff]);
  const inDir = (...parts: (string | Buffer)[]) =>
    Buffer.concat([`${dir}/`, ...parts].map((p) => Buffer.from(p as string)));
  beforeEach(() => {
    try {
      symlinkSync("../outside", inDir(FF));
    } catch {
      // the disk takes no such name (APFS): the link then leads nowhere, and is refused as well
    }
    symlinkSync(FF, join(dir, "dir"));
  });

  it("an asset", async () => {
    const { assetFiles, problems } = await loadProjectFolder(dir);
    expect(assetFiles.size).toBe(0);
    expect(problems[0]?.message).toBe(
      'asset path must stay inside the project folder: "dir/data.json" (asset "a")',
    );
  });

  it("project.json", async () => {
    rmSync(join(dir, "project.json"));
    symlinkSync(Buffer.concat([FF, Buffer.from("/project.json")]), join(dir, "project.json"));
    write(`${UNKNOWN}/project.json`, project("a.png"));
    const { json, problems } = await loadProjectFolder(dir);
    expect(json).toBeNull();
    expect(problems[0]?.message).toBe(
      "project.json must point to a file inside the project folder",
    );
  });

  it.each([
    // esbuild opens each folder of a pattern through the boundary, and finds none
    [
      "an import pattern",
      'import("../dir/" + name + ".json")',
      "Could not resolve import('../dir/**/*.json')",
    ],
    ["an import", 'import("../dir/data.json")', '"../dir/data.json" is outside'],
  ])("%s", async (_, load, said) => {
    component(load);
    const { code, problems } = await bundleComponents(dir);
    expect(code).toBeNull();
    expect(problems[0]?.message).toContain(said);
  });

  it("a settings file of the build", async () => {
    symlinkSync(Buffer.concat([FF, Buffer.from("/tsconfig.json")]), join(dir, "tsconfig.json"));
    const settings = '{ "compilerOptions": { "jsx": "react", "jsxFactory": "OUTSIDE" } }';
    writeFileSync(join(base, "outside", "tsconfig.json"), settings);
    write("lib/j.jsx", "export default <a />;");
    component('import("../lib/j.jsx")');
    const { code, problems } = await bundleComponents(dir);
    // built as if the settings weren't there
    expect(problems.filter((p) => p.severity === "error")).toEqual([]);
    expect(code).toContain("React.createElement");
    expect(code).not.toContain("OUTSIDE");
  });

  it("a code file", async () => {
    write("components/t.ts", "");
    symlinkSync(Buffer.concat([Buffer.from("../"), FF]), join(dir, "components", "k.ts"));
    expect(await readCodeFile(dir, "components/k.ts")).toMatchObject({
      refusal: { code: "code.outsideComponents" },
    });
  });

  it("an output, and a file to open", async () => {
    const given = { dir, json: null };
    expect(await whyNotWrite(join(dir, "dir", "new.mp4"), given)).toContain(
      "a link leads outside the project folder",
    );
    expect(await confine(dir, "dir/new.mp4", "out_file")).toMatchObject({ code: "path.outside" });
    await expect(resolveInProject(dir, "dir/data.json")).rejects.toThrow("outside the project");
  });
});

/** Links in a row in `folder`: `first`, then names of their own, the last one leading to `end`. */
const chain = (folder: string, first: string, count: number, end: string) => {
  mkdirSync(join(dir, folder), { recursive: true });
  for (let i = 0; i < count; i++)
    symlinkSync(i === count - 1 ? end : `l${i + 1}`, join(dir, folder, i === 0 ? first : `l${i}`));
};

describe.skipIf(process.platform === "win32")("links the check can't follow to their end", () => {
  /** `dir` leads to `end` (from the project folder) through folders so deep that the last link's
      full path is over the system's limit. Built from the inside, by paths that are short. */
  const deep = (end: string) => {
    const names = ["a", "b", "c"].map((n) => n.repeat(200));
    const chunks = process.platform === "darwin" ? 2 : 7;
    const inner = join(base, "inner");
    mkdirSync(inner);
    symlinkSync("../".repeat(chunks * 4 + 1) + end, join(inner, "next"));
    for (let i = 0; i < chunks; i++) {
      const outer = join(base, "outer");
      mkdirSync(join(outer, ...names), { recursive: true });
      renameSync(inner, join(outer, ...names, "in"));
      symlinkSync(join(...names, "in", "next"), join(outer, "next"));
      renameSync(outer, inner);
    }
    renameSync(inner, join(dir, "deep"));
    symlinkSync("deep/next", join(dir, "dir"));
    expect(readdirSync(join(dir, "dir"))).toContain("data.json"); // the disk follows it
  };

  const unchecked = /^Kinetic can't check where "deep\/.*too long$/;
  it.each([
    ["an import", 'import("../dir/data.json")', unchecked],
    ["an import as text", 'import("../dir/data.json", { with: { type: "text" } })', unchecked],
    ["a package", 'import("pkg/data.json")', unchecked],
    [
      "an import pattern",
      'import("../dir/" + name + ".json")',
      /^"Could not resolve import\('\.\.\/dir\/\*\*\/\*\.json'\)"$/,
    ],
  ])("%s through a path over the system's limit", async (_, load, said) => {
    deep("../outside");
    mkdirSync(join(dir, "node_modules"));
    symlinkSync("../dir", join(dir, "node_modules", "pkg"));
    component(load);
    const { code, problems } = await bundleComponents(dir);
    expect(code).toBeNull();
    expect(problems[0]?.message).toMatch(said);
  });

  it("an asset and a file to open through such a path", async () => {
    deep("../outside");
    const { assetFiles, problems } = await loadProjectFolder(dir);
    expect(assetFiles.size).toBe(0);
    expect(problems[0]).toMatchObject({ code: "unreadable-asset-file" });
    expect(problems[0]?.message).toContain('"dir/data.json"');
    // the same answer as for a file that isn't there: nothing is told about what is outside
    for (const file of ["dir/data.json", "dir/none.json"])
      await expect(resolveInProject(dir, file)).rejects.toThrow("it doesn't exist");
    expect(await confine(dir, "dir/new.mp4", "out_file")).toMatchObject({ code: "path.unusable" });
  });

  it("an import pattern over more links than the check follows", async () => {
    chain("hidden", "first", 41, "../../outside/data.json");
    mkdirSync(join(dir, "own"));
    symlinkSync("../hidden/first", join(dir, "own", "data.json"));
    component('import("../own/" + name + ".json")');
    const { code, problems } = await bundleComponents(dir);
    // the build leaves the file out
    expect(problems.filter((p) => p.severity === "error")).toEqual([]);
    expect(code).toContain("../own/");
    expect(code).not.toContain("OUTSIDE");
  });

  it("a components folder over more links than the check follows", async () => {
    chain(".", "components", 41, "../outside");
    const { code, problems } = await bundleComponents(dir);
    expect(code).toBeNull();
    expect(problems[0]?.message).toContain("The components folder is a link");
  });
});

it.each([
  ["LIB", "lib"],
  ["ΑΣ", "ασ"], // a sigma at the end of a word lowers differently in JavaScript
  ["i", "İ"], // two names on an ordinary Mac disk too
  // capitals without a joined form, whose small letters have one
  ["T\u{308}", "t\u{308}"],
  ["j\u{30c}", "J\u{30c}"],
])("an import pattern through %s doesn't take its twin %s", async (asked, twin) => {
  // esbuild looks names up without case, but opens the one that was asked for
  write(`${asked}/data.json`, '"INSIDE"');
  write(`${asked}/sub/data.json`, '"INSIDE"');
  mkdirSync(join(base, "outside", "sub"));
  writeFileSync(join(base, "outside", "sub", "data.json"), '"OUTSIDE"');
  if (existsSync(join(dir, twin))) return; // one name on this disk
  symlinkSync("../outside", join(dir, twin), "junction");
  for (const pattern of [`../${asked}/`, `../${asked}/sub/`]) {
    component(`import("${pattern}" + name + ".json")`);
    const { code, problems } = await bundleComponents(dir);
    expect(problems.filter((p) => p.severity === "error")).toEqual([]);
    expect(code, pattern).toContain("INSIDE");
    expect(code, pattern).not.toContain("OUTSIDE");
  }
});

it("an import pattern doesn't take a twin of the name it asks for, when the folder has another", async () => {
  write("iss/data.json", '"INSIDE"');
  if (!existsSync(join(dir, "iß"))) return; // two names on this disk
  symlinkSync("../outside", join(dir, "İß"), "junction");
  component('import("../iß/" + name + ".json")');
  const { code, problems } = await bundleComponents(dir);
  expect(problems.filter((p) => p.severity === "error")).toEqual([]);
  expect(code).toContain("INSIDE");
  expect(code).not.toContain("OUTSIDE");
});

describe("an ordinary project still loads", () => {
  const link = (to: string, from: string) => {
    mkdirSync(dirname(join(dir, from)), { recursive: true });
    symlinkSync(join(dir, to), join(dir, from), "junction");
  };
  const loads = async (at = dir) => {
    const { code, problems } = await bundleComponents(at);
    expect(problems.filter((p) => p.severity === "error")).toEqual([]);
    expect(code).toContain("INSIDE");
  };

  it("with links inside, as npm packages have them too, and by a link to its folder", async () => {
    write("lib/data.json", '"INSIDE"');
    link("lib", "near");
    link("near", "dir");
    write("node_modules/.store/pkg/index.js", 'export default "PACKAGE";');
    write("node_modules/.store/pkg/package.json", '{ "name": "pkg", "main": "index.js" }');
    link("node_modules/.store/pkg", "node_modules/pkg");
    symlinkSync(dir, join(base, "alias"), "junction");
    for (const load of ['import("../dir/data.json")', 'import("../dir/" + name + ".json")']) {
      component(`[${load}, import("pkg")]`);
      await loads();
      await loads(join(base, "alias"));
    }
    expect([...(await loadProjectFolder(join(base, "alias"))).assetFiles.keys()]).toEqual(["a"]);
  });

  it("with a long path that the system takes", async () => {
    const folder = ["a", "b", "c"].map((n) => n.repeat(200)).join("/");
    if (process.platform === "win32") return; // its limit is shorter, unless a setting lifts it
    write(`${folder}/data.json`, '"INSIDE"');
    write("project.json", project(`${folder}/data.json`));
    component(`import("../${folder}/" + name + ".json")`);
    await loads();
    expect((await loadProjectFolder(dir)).assetFiles.size).toBe(1);
  });

  it("with a folder asked for in another case, where the disk allows that", async () => {
    write("lib/data.json", '"INSIDE"');
    if (!existsSync(join(dir, "LIB"))) return;
    component('import("../LIB/" + name + ".json")');
    await loads();
  });

  it("with a missing file, named as missing", async () => {
    const { problems } = await loadProjectFolder(dir);
    expect(problems.map((p) => p.code)).toEqual(["missing-asset-file"]);
    expect(await confine(dir, "new/a.mp4", "out_file")).toBe(join(dir, "new", "a.mp4"));
  });
});
