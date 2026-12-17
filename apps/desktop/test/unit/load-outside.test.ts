/**
 * Loading a project touches nothing outside its folder (#505), and what works through links inside it
 * still does. esbuild looks at the disk itself, so for imports the proof is the answer: it must be the
 * same whether the place outside is there or not.
 */
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { resolveInProject } from "../../src/main/editor.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** Every path the disk was asked about, by whatever way. */
const touched = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (original) => {
  const real = await original<Record<string, unknown>>();
  const recorded = Object.fromEntries(
    Object.entries(real).map(([name, value]) => [
      name,
      typeof value === "function"
        ? (...given: unknown[]) => {
            touched.push(String(given[0]));
            return value(...given);
          }
        : value,
    ]),
  );
  return { ...recorded, default: recorded };
});

const OK = fileURLToPath(new URL("../fixtures/ok", import.meta.url));
const COMPONENT =
  'import { defineComponent } from "kinetic";\nexport default defineComponent({ name: "X", props: {}, draw() {} });\n';
let base: string;
let dir: string;
let outside: string;
beforeEach(() => {
  base = realTempDir("kinetic-load-outside-");
  dir = join(base, "project");
  outside = join(base, "outside");
  mkdirSync(dir);
  mkdirSync(outside);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const write = (file: string, text = "x") => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
/** On Windows only a folder can be linked without more rights. */
const link = (to: string, at: string) => {
  mkdirSync(dirname(at), { recursive: true });
  symlinkSync(to, at, "junction");
};
const FILE_LINKS = process.platform !== "win32";

describe("an asset", () => {
  const load = async (paths: string[], at = dir) => {
    const assets = paths.map((path, i) => ({ id: `a${i}`, type: "image", path }));
    write(join(dir, "project.json"), JSON.stringify({ assets }));
    touched.length = 0;
    const loaded = await loadProjectFolder(at);
    return {
      files: [...loaded.assetFiles.values()],
      said: loaded.problems.map((p) => `${p.code}: ${p.message}`),
    };
  };
  const refused = (path: string, id = "a0") =>
    `schema: asset path must stay inside the project folder: ${path} (asset "${id}")`;

  it("is refused for a link that leads outside, and the place isn't looked at", async () => {
    write(join(outside, "there.png"));
    link(outside, join(dir, "media"));
    const paths = ["media/there.png", "media/gone.png"];
    if (FILE_LINKS) {
      symlinkSync(join(outside, "there.png"), join(dir, "one.png"));
      symlinkSync("../outside/there.png", join(dir, "two.png"));
      symlinkSync("one.png", join(dir, "three.png"));
      paths.push("one.png", "two.png", "three.png");
    }
    const { files, said } = await load(paths);
    expect(files).toEqual([]);
    expect(said).toEqual(paths.map((p, i) => refused(p, `a${i}`)));
    expect(touched.length).toBeGreaterThan(0);
    const inside = [dir, join(dir, "/")];
    expect(touched.filter((p) => p !== inside[0] && !p.startsWith(inside[1] as string))).toEqual(
      [],
    );
    expect(touched.filter((p) => /there|gone/.test(p))).toEqual([]);
  });

  it("is found through links inside, and in a project opened through a link", async () => {
    write(join(dir, "media", "a.png"));
    link(join(dir, "media"), join(dir, "also"));
    link(dir, join(base, "alias"));
    link(join(base, "alias", "media"), join(dir, "by-alias"));
    const paths = ["media/a.png", "also/a.png", "by-alias/a.png"];
    expect(await load(paths, join(base, "alias"))).toEqual({
      files: paths.map((p) => join(base, "alias", p)),
      said: [],
    });
    expect((await load(paths.slice(0, 2))).said).toEqual([]);
  });

  it("is still said to be missing when it is, also for a link to itself", async () => {
    const paths = ["gone.png", "none/gone.png"];
    if (FILE_LINKS) {
      symlinkSync("round.png", join(dir, "round.png"));
      symlinkSync("nowhere.png", join(dir, "dangling.png"));
      paths.push("round.png", "dangling.png");
    }
    expect((await load(paths)).said).toEqual(
      paths.map((p, i) => `missing-asset-file: Asset "a${i}" file not found: ${p}`),
    );
  });

  it("costs no more looks at the disk for each than before", async () => {
    const paths = Array.from({ length: 50 }, (_, i) => `media/deep/${i}.png`);
    for (const path of paths) write(join(dir, path));
    expect((await load(paths)).said).toEqual([]);
    // three: whether it's a link, what it is and where it leads; each folder is asked about once
    expect(touched.length).toBeLessThan(3 * paths.length + 15);
  });
});

describe("an import", () => {
  const messages = async (source: string, at = dir) => {
    write(join(dir, "components", "X.ts"), `${source}\n${COMPONENT}`);
    return (await bundleComponents(at)).problems.map((p) => [p.message, p.file, p.line]);
  };
  /** What is said with the place there, then without it. */
  const both = async (source: string) => {
    touched.length = 0;
    const there = await messages(source);
    // our own looks; esbuild's are in its answer
    expect(touched.filter((p) => p === outside || p.startsWith(join(outside, "/")))).toEqual([]);
    rmSync(outside, { recursive: true });
    return { there, gone: await messages(source) };
  };

  it.each([
    ["by its path", "../../outside/lib"],
    ["with its ending", "../../outside/lib.ts"],
    ["as a folder", "../../outside"],
  ])("outside the project says the same, there or not: %s", async (_, spec) => {
    write(join(outside, "lib.ts"), "export const a = 1;");
    write(join(outside, "index.ts"), "export const a = 1;");
    const { there, gone } = await both(`import { a } from "${spec}"; a;`);
    expect(there).toEqual([[`'${spec}' is outside the project folder`, "components/X.ts", 1]]);
    expect(gone).toEqual(there);
  });

  it("by a full path outside says the same, there or not", async () => {
    write(join(outside, "lib.ts"), "export const a = 1;");
    const spec = join(outside, "lib.ts").replaceAll("\\", "/");
    const { there, gone } = await both(`import { a } from "${spec}"; a;`);
    expect(there).toEqual([[`'${spec}' is outside the project folder`, "components/X.ts", 1]]);
    expect(gone).toEqual(there);
  });

  it("through a link that leads outside says the same, there or not", async () => {
    write(join(outside, "lib.ts"), "export const a = 1;");
    link(outside, join(dir, "lib"));
    const { there, gone } = await both('import { a } from "../lib/lib"; a;');
    expect(there).toEqual([["'../lib/lib' is outside the project folder", "components/X.ts", 1]]);
    expect(gone).toEqual(there);
  });

  it.skipIf(!FILE_LINKS).each([
    ["./lib/one", "components/lib/one.ts"],
    ["./lib/one.js", "components/lib/one.ts"],
    ["./lib", "components/lib/index.ts"],
  ])("whose ending is left out, a link outside: %s", async (spec, at) => {
    write(join(outside, "lib.ts"), "export const a = 1;");
    mkdirSync(join(dir, "components", "lib"), { recursive: true });
    symlinkSync(join(outside, "lib.ts"), join(dir, at));
    const { there, gone } = await both(`import { a } from "${spec}"; a;`);
    expect(there).toEqual([[`'${spec}' is outside the project folder`, "components/X.ts", 1]]);
    expect(gone).toEqual(there);
  });

  it.each(["pkg", "pkg/lib.js", "@own/pkg", "pkg/../../../outside/lib.js"])(
    "of a package that leads outside says the same, there or not: %s",
    async (spec) => {
      write(join(outside, "index.js"), "export const a = 1;");
      write(join(outside, "lib.js"), "export const a = 1;");
      link(outside, join(dir, "node_modules", "pkg"));
      link(outside, join(dir, "node_modules", "@own", "pkg"));
      const { there, gone } = await both(`import { a } from "${spec}"; a;`);
      expect(there).toEqual([
        [`Could not resolve "${spec}" from the project folder`, "components/X.ts", 1],
      ]);
      expect(gone).toEqual(there);
    },
  );

  it("works from links inside, packages, and a project opened through a link", async () => {
    const one = "export const a = 1;";
    write(join(dir, "shared", "lib.ts"), one);
    write(join(dir, "shared", "dir", "index.ts"), one);
    link(join(dir, "shared"), join(dir, "components", "linked"));
    link(dir, join(base, "alias"));
    write(join(dir, "node_modules", ".store", "pkg", "index.js"), 'export { a } from "./in.js";');
    write(join(dir, "node_modules", ".store", "pkg", "in.js"), one);
    link(join(dir, "node_modules", ".store", "pkg"), join(dir, "node_modules", "pkg"));
    const full = join(base, "alias", "shared", "lib.ts").replaceAll("\\", "/");
    const specs = ["../shared/lib", "../shared/lib.js", "./linked/lib", "../shared/dir", "pkg"];
    const source = (all: string[]) =>
      `${all.map((s, i) => `import { a as a${i} } from "${s}";`).join("\n")}\n${all.map((_, i) => `a${i};`).join("")}`;
    expect(await messages(source(specs))).toEqual([]);
    expect(await messages(source([...specs, full]), join(base, "alias"))).toEqual([]);
  });

  it.skipIf(!FILE_LINKS)("isn't refused for a link beside the file it means", async () => {
    write(join(dir, "shared", "lib.ts"), "export const a = 1;");
    symlinkSync(join(outside, "gone.json"), join(dir, "shared", "lib.json"));
    expect(await messages('import { a } from "../shared/lib"; a;')).toEqual([]);
  });

  it("a missing one is still esbuild's to say", async () => {
    const [said] = await messages('import { a } from "./gone"; a;');
    expect(said?.[0]).toBe('Could not resolve "./gone"');
  });
});

it("a components folder that leads outside is refused, and isn't looked at", async () => {
  cpSync(join(OK, "project.json"), join(dir, "project.json"));
  write(join(outside, "X.ts"), COMPONENT);
  link(outside, join(dir, "components"));
  touched.length = 0;
  const there = await bundleComponents(dir);
  expect(there.code).toBeNull();
  expect(there.problems.map((p) => p.message)).toEqual([
    "The components folder is a link that leads outside the project folder",
  ]);
  expect(touched.filter((p) => p.startsWith(join(dir, "components", "/")))).toEqual([]);
  rmSync(outside, { recursive: true });
  expect(await bundleComponents(dir)).toEqual(there);
});

it("a file to open in an editor is refused by its link, and the place isn't looked at", async () => {
  link(outside, join(dir, "lib"));
  touched.length = 0;
  for (const name of ["there.ts", "gone.ts"]) {
    write(join(outside, "there.ts"));
    await expect(resolveInProject(dir, `lib/${name}`)).rejects.toMatchObject({ code: "outside" });
  }
  expect(touched.length).toBeGreaterThan(0);
  expect(touched.filter((p) => /there|gone/.test(p))).toEqual([]);
});
