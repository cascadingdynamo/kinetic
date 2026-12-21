/**
 * A link's text that isn't valid UTF-8 reads as another name than the one the disk follows, so where
 * the link leads can't be told: every way into a project refuses it and names the item.
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix, win32 } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { readCodeFile } from "../../src/main/code-files.js";
import { resolveInProject } from "../../src/main/editor.js";
import { confine } from "../../src/main/mcp/projects.js";
import { whyNotWrite } from "../../src/main/output-guard.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { traceLinks, wayOut } from "../../src/main/way-out.js";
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

let base: string;
let dir: string;
beforeEach(() => {
  base = realTempDir("kinetic-link-text-");
  dir = join(base, "project");
  mkdirSync(join(base, "outside"));
  writeFileSync(join(base, "outside", "data.json"), '"OUTSIDE"');
  write("project.json", project("dir/data.json"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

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

it("an import pattern doesn't look through a folder whose name can't be known", async () => {
  write(`lib/${UNKNOWN}/data.json`, '"INSIDE"');
  component('import("../lib/" + name + ".json")');
  const { code, problems } = await bundleComponents(dir);
  expect(code).toBeNull();
  expect(problems[0]?.message).toContain('"../lib/**/*.json" is outside the project folder');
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
    ["an import pattern", 'import("../dir/" + name + ".json")', '"../dir/**/*.json" is outside'],
    ["an import", 'import("../dir/data.json")', '"../dir/data.json" is outside'],
  ])("%s", async (_, load, said) => {
    component(load);
    const { code, problems } = await bundleComponents(dir);
    expect(code).toBeNull();
    expect(problems[0]?.message).toContain(said);
  });

  it("a settings file of the build", async () => {
    symlinkSync(Buffer.concat([FF, Buffer.from("/tsconfig.json")]), join(dir, "tsconfig.json"));
    component("name");
    const { code, problems } = await bundleComponents(dir);
    expect(code).toBeNull();
    expect(problems[0]?.message).toBe(
      '"tsconfig.json" is a link that leads outside the project folder',
    );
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
