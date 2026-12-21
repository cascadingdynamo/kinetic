/**
 * Loading a project touches nothing outside its folder (#505), and what works through links inside it
 * still does. esbuild looks at the disk itself, so for imports the proof is the answer: it must be the
 * same whether the place outside is there or not.
 */
import { chmodSync, cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_WRITE, readAgentNotes } from "../../src/main/agent-write.js";
import { ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import { bundleComponents } from "../../src/main/bundle-components.js";
import {
  applyCodeChange,
  codeVacancy,
  listCodeFiles,
  readCodeFile,
} from "../../src/main/code-files.js";
import { resolveInProject } from "../../src/main/editor.js";
import { resolveProject } from "../../src/main/mcp/projects.js";
import { whyNotWrite } from "../../src/main/output-guard.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { ProjectSession } from "../../src/main/project-session.js";
import { keptRevisions } from "../../src/main/revisions.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { fakeWatch } from "./helpers/fake-watch.js";

/** Every path the disk was asked about, by whatever way. */
const touched = vi.hoisted(() => [] as string[]);
const followed = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (original) => {
  const real = await original<Record<string, unknown>>();
  const recorded = Object.fromEntries(
    Object.entries(real).map(([name, value]) => [
      name,
      typeof value === "function"
        ? (...given: unknown[]) => {
            touched.push(String(given[0]));
            if (name !== "readlink" && name !== "lstat") followed.push(String(given[0]));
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
  followed.length = 0;
  touched.length = 0;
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

function untouched(path: string) {
  expect(followed.filter((p) => p === path)).toEqual([]);
  expect(touched.filter((p) => p.startsWith(join(path, "/")) || p.startsWith(outside))).toEqual([]);
}

it("checks project.json before opening or resolving it", async () => {
  const file = join(dir, "project.json");
  const target = join(outside, "other.json");
  write(target, '{"schemaVersion":99}');
  if (FILE_LINKS) symlinkSync(target, file);
  else link(outside, file);
  const loaded = await loadProjectFolder(dir);
  expect(loaded.bytes).toBeNull();
  expect(loaded.problems[0]?.message).toContain("inside the project folder");
  await expect(
    ProjectSession.open(dir, () => {}, { watch: fakeWatch().watch }),
  ).rejects.toMatchObject({ openCause: "unreadable" });
  untouched(file);
});

it("stops when the disk cannot read a project.json link", async () => {
  const file = join(dir, "project.json");
  link(outside, file);
  const io = {
    async readlink() {
      throw Object.assign(new Error("unavailable"), { code: "EIO" });
    },
  };
  const loaded = await loadProjectFolder(dir, { io });
  expect(loaded.problems[0]?.message).toContain("Couldn't read project.json");
  await expect(
    ProjectSession.open(dir, () => {}, { io, watch: fakeWatch().watch }),
  ).rejects.toMatchObject({ openCause: "unreadable" });
  untouched(file);
});

it.skipIf(!FILE_LINKS)(
  "does not follow a link to diagnose a failed read or load a snapshot",
  async () => {
    const file = join(dir, "project.json");
    symlinkSync(join(outside, "gone.json"), file);
    const snapshot = Buffer.from('{"schemaVersion":99}');
    expect((await loadProjectFolder(dir, { bytes: snapshot })).bytes).toBe(snapshot);
    expect(touched).not.toContain(file);
    const failed = await loadProjectFolder(dir, { bytes: null });
    expect(failed.problems[0]?.message).toContain("Couldn't read project.json");
    untouched(file);
  },
);

it.skipIf(!FILE_LINKS)(
  "accepts project.json links under both names of the opened folder",
  async () => {
    const alias = join(base, "opened");
    link(dir, alias);
    const text = '{"schemaVersion":99}';
    write(join(dir, "real.json"), text);
    symlinkSync(join(dir, "real.json"), join(dir, "inner.json"));
    symlinkSync(join(alias, "inner.json"), join(dir, "project.json"));
    const session = await ProjectSession.open(alias, () => {}, { watch: fakeWatch().watch });
    try {
      expect(session.openedBytes?.toString()).toBe(text);
    } finally {
      session.close();
    }
  },
);

it("does not read agent notes through a linked local folder", async () => {
  const local = join(dir, ".kinetic");
  link(outside, local);
  write(join(outside, AGENT_WRITE), "[]");
  expect(await readAgentNotes(dir)).toEqual([]);
  untouched(local);
});

it("does not list revisions through a linked folder", async () => {
  const revisions = join(dir, ".kinetic/revisions");
  link(outside, revisions);
  expect(await keptRevisions(dir)).toEqual([null]);
  untouched(revisions);
});

it.each(["project.json", ".kinetic"])(
  "an agent's server refuses a linked %s unseen",
  async (name) => {
    link(outside, join(dir, name));
    expect(await resolveProject([dir])).toMatchObject({ code: "project.linksOut" });
    untouched(join(dir, name));
  },
);

it.each(["components", "components/lib"])(
  "code operations check the link at %s before looking through it",
  async (part) => {
    const path = join(dir, part);
    link(outside, path);
    write(join(outside, "X.ts"));
    const file = `${part}/X.ts`;
    expect(await listCodeFiles(dir)).toEqual([]);
    expect(await readCodeFile(dir, file)).toMatchObject({
      refusal: { code: "code.outsideComponents" },
    });
    expect(await codeVacancy(dir, file, REAL_IO)).toMatchObject({
      refusal: { code: "code.outsideComponents" },
    });
    expect(
      await applyCodeChange(dir, { kind: "create", file: `${part}/Y.ts`, text: "x" }),
    ).toMatchObject({ refusal: { code: "code.outsideComponents" } });
    untouched(path);
  },
);

it.skipIf(!FILE_LINKS)("checks a code file link before reading or listing it", async () => {
  write(join(outside, "X.ts"));
  const path = join(dir, "components/X.ts");
  mkdirSync(dirname(path));
  symlinkSync(join(outside, "X.ts"), path);
  expect(await listCodeFiles(dir)).toEqual([]);
  expect(await readCodeFile(dir, "components/X.ts")).toMatchObject({
    refusal: { code: "code.outsideComponents" },
  });
  untouched(path);
});

it("stops when the disk cannot read a code folder link", async () => {
  const path = join(dir, "components");
  link(outside, path);
  const io = ioOf({
    readlink: async () => {
      throw Object.assign(new Error("unavailable"), { code: "EIO" });
    },
  });
  expect(await listCodeFiles(dir, io)).toEqual([]);
  untouched(path);
});

it("checks a newly made code folder again before resolving it", async () => {
  const path = join(dir, "components/lib");
  const io = ioOf({
    mkdir: async () => {
      link(outside, path);
      touched.length = followed.length = 0;
    },
  });
  const change = { kind: "create", file: "components/lib/X.ts", text: "x" };
  expect(await applyCodeChange(dir, change, io)).toMatchObject({
    refusal: { code: "code.outsideComponents" },
  });
  untouched(path);
});

it("rechecks the parent before a busy delete retries", async () => {
  const file = "components/lib/X.ts";
  const path = dirname(join(dir, file));
  write(join(dir, file));
  const saved = await readCodeFile(dir, file);
  if ("refusal" in saved) throw new Error(saved.refusal.code);
  const io = ioOf({
    unlink: async () => {
      await REAL_IO.rename(path, join(dir, "original"));
      link(outside, path);
      touched.length = followed.length = 0;
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    },
  });
  const change = { kind: "delete", file, expect: saved.hash };
  expect(await applyCodeChange(dir, change, io)).toMatchObject({
    refusal: { code: "code.changed" },
  });
  untouched(path);
});

it("accepts code folder links through the project's opening name", async () => {
  const alias = join(base, "opened");
  link(dir, alias);
  write(join(dir, "components/real/X.ts"));
  link(join(alias, "components/real"), join(dir, "components/alt"));
  expect(await readCodeFile(alias, "components/alt/X.ts")).toMatchObject({ text: "x" });
  const change = { kind: "create", file: "components/alt/Y.ts", text: "y" };
  expect(await applyCodeChange(alias, change)).toHaveProperty("undo");
  expect(await readCodeFile(dir, "components/real/Y.ts")).toMatchObject({ text: "y" });
});

it.each(["components", "techniques", ".kinetic", "media"])(
  "the output check leaves a linked %s folder alone and still protects existing files",
  async (part) => {
    const path = join(dir, part);
    link(outside, path);
    write(join(outside, "image.png"));
    const project = {
      dir,
      json: { assets: [{ id: "a", type: "image", path: "media/image.png" }] },
    };
    write(join(dir, "old.png"));
    expect(await whyNotWrite(join(dir, "old.png"), project)).not.toBeNull();
    expect(await whyNotWrite(join(dir, "new.png"), project)).toBeNull();
    untouched(path);
  },
);

it.skipIf(!FILE_LINKS)(
  "the output check never reads project data through an outside link",
  async () => {
    write(join(outside, "data.json"), "{}");
    const path = join(dir, "project.json");
    symlinkSync(join(outside, "data.json"), path);
    const reason = await whyNotWrite(join(dir, "new.png"), { dir, json: {} });
    expect(reason).toContain("try again");
    expect(reason).not.toContain("another name");
    untouched(path);
  },
);

it("refuses an output path that leads out through its project folder", async () => {
  const path = join(dir, "renders");
  link(outside, path);
  expect(await whyNotWrite(join(path, "new.png"), { dir, json: {} })).not.toBeNull();
  untouched(path);
});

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
    `schema: asset path must stay inside the project folder: "${path}" (asset "${id}")`;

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
      paths.map((p, i) => `missing-asset-file: Asset "a${i}" file not found: "${p}"`),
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
    expect(there).toEqual([[`"${spec}" is outside the project folder`, "components/X.ts", 1]]);
    expect(gone).toEqual(there);
  });

  it("by a full path outside says the same, there or not", async () => {
    write(join(outside, "lib.ts"), "export const a = 1;");
    const spec = join(outside, "lib.ts").replaceAll("\\", "/");
    const { there, gone } = await both(`import { a } from "${spec}"; a;`);
    expect(there).toEqual([[`"${spec}" is outside the project folder`, "components/X.ts", 1]]);
    expect(gone).toEqual(there);
  });

  it("through a link that leads outside says the same, there or not", async () => {
    write(join(outside, "lib.ts"), "export const a = 1;");
    link(outside, join(dir, "lib"));
    const { there, gone } = await both('import { a } from "../lib/lib"; a;');
    expect(there).toEqual([['"../lib/lib" is outside the project folder', "components/X.ts", 1]]);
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
    expect(there).toEqual([[`"${spec}" is outside the project folder`, "components/X.ts", 1]]);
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

  it.skipIf(!FILE_LINKS)("isn't refused for a link it can't mean", async () => {
    write(join(dir, "shared", "lib.ts"), "export const a = 1;");
    for (const name of ["lib.md", "library.ts", "other.ts"])
      symlinkSync(join(outside, "gone"), join(dir, "shared", name));
    expect(await messages('import { a } from "../shared/lib"; a;')).toEqual([]);
  });

  // what esbuild tries first differs by place: whichever it is, none may lead outside
  it.skipIf(!FILE_LINKS).each([
    [
      "another ending in a package",
      "pkg/lib",
      "node_modules/pkg/lib.js",
      "node_modules/pkg/lib.ts",
    ],
    ["a farther package", "pkg", "node_modules/pkg", "components/node_modules/pkg/x.md"],
    ["a package with a dot", ".far", "node_modules/.far", "node_modules/pkg/index.js"],
    ["something after a ?", "../lib.ts?x", "lib.ts", "shared/lib.ts"],
    ["something after a #", "../lib#x", "lib.ts", "shared/lib.ts"],
    ["a path after a ?", "../lib.ts?x/y", "lib.ts", "shared/lib.ts"],
    ["a path after a # in a package", "pkg/lib#x/y", "node_modules/pkg/lib.js", "shared/lib.ts"],
    ["another ending beside the file", "../lib", "lib.json", "lib.ts"],
  ])("with a link outside for %s", async (_, spec, at, own) => {
    write(join(outside, "index.js"), "export const a = 1;");
    write(join(dir, own), "export const a = 1;");
    link(outside, join(dir, at));
    const { there, gone } = await both(`import { a } from "${spec}"; a;`);
    expect(there).toHaveLength(1);
    expect(there[0]?.[0]).toMatch(/is outside the project folder|from the project folder/);
    expect(gone).toEqual(there);
  });

  it("of a style sheet is refused, and it is text when asked for", async () => {
    const css = "a{color:red}\n/*# sourceMappingURL=m.map */\n/* open";
    write(join(dir, "components", "s.css"), css);
    expect(await messages('import "./s.css";')).toEqual([
      [
        '"components/s.css" is a style sheet, which a component can only import as text: with { type: "text" }',
        "components/X.ts",
        1,
      ],
    ]);
    write(
      join(dir, "components", "X.ts"),
      `import css from "./s.css" with { type: "text" }; console.log(css);\n${COMPONENT}`,
    );
    const { code, problems } = await bundleComponents(dir);
    expect(problems).toEqual([]);
    expect(code).toContain("color:red");
  });

  it("of data works, and a kind Kinetic doesn't know is refused", async () => {
    write(join(dir, "shared", "a.json"), '{"a":1}');
    write(join(dir, "shared", "a.txt"), "text");
    write(join(dir, "shared", "b.js"), "export {};");
    write(join(dir, "shared", "a.TS"), "export {};");
    expect(
      await messages('import j from "../shared/a.json"; import t from "../shared/a.txt"; j; t;'),
    ).toEqual([]);
    expect((await messages('import "../shared/b.js" with { type: "odd" };'))[0]?.[0]).toBe(
      'Importing with a type attribute of "odd" is not supported',
    );
    const [said] = await messages('import "../shared/a.TS";');
    expect(said).toEqual([
      'No loader is configured for ".TS" files: "shared/a.TS"',
      "components/X.ts",
      1,
    ]);
  });

  it.skipIf(!FILE_LINKS).each([
    ["package.json", "package.json"],
    ["tsconfig.json", "tsconfig.json"],
    ["tsconfig.json", "components/tsconfig.json"],
    ["package.json", "shared/package.json"],
    ["node_modules", "node_modules"],
    [".pnp.cjs", ".pnp.cjs"],
  ])("says so of a %s that is a link outside: %s", async (_, at) => {
    write(join(dir, "shared", "lib.ts"), "export const a = 1;");
    write(join(outside, "x"), "{}");
    link(at === "node_modules" ? outside : join(outside, "x"), join(dir, at));
    const { there, gone } = await both('import { a } from "../shared/lib"; a;');
    expect(there.map(([m]) => m)).toEqual([
      `"${at}" is a link that leads outside the project folder`,
    ]);
    expect(gone).toEqual(there);
    // a project without components needs none of them
    rmSync(join(dir, "components"), { recursive: true });
    expect((await bundleComponents(dir)).problems).toEqual([]);
  });

  describe("with project configuration (#514)", () => {
    it.each(["main", "module", "browser"])(
      "checks a package's %s before resolution",
      async (key) => {
        write(
          join(dir, "node_modules", "pkg", "package.json"),
          JSON.stringify({ [key]: "../../../outside/entry.js" }),
        );
        write(join(outside, "entry.js"), "export default 1;");
        const { there, gone } = await both('import "pkg";');
        expect(there).toEqual([
          [
            '"node_modules/pkg/package.json" points outside the project folder',
            "components/X.ts",
            1,
          ],
        ]);
        expect(gone).toEqual(there);
      },
    );

    it("checks the target of a package entry, including an implied index", async () => {
      write(join(dir, "node_modules/pkg/package.json"), '{"main":"./dist"}');
      link(outside, join(dir, "node_modules/pkg/dist"));
      write(join(outside, "index.js"), "export default 1;");
      const { there, gone } = await both('import "pkg";');
      expect(there[0]?.[0]).toBe(
        '"node_modules/pkg/package.json" points outside the project folder',
      );
      expect(gone).toEqual(there);
    });

    it.each([
      ["pkg", "node_modules/pkg", { exports: "./to/lib.js" }],
      ["pkg", "node_modules/pkg", { exports: { node: "./in.js", default: ["./to/lib.js"] } }],
      ["pkg/a/lib", "node_modules/pkg", { exports: { "./a/*": "./to/*.js" } }],
      ["pkg/a/lib.js", "node_modules/pkg", { exports: { "./a/": "./to/" } }],
      ["pkg", "node_modules/pkg", { exports: "./%2e%2e/%2e%2e/%2e%2e/outside/lib.js" }],
      ["own/lib", ".", { name: "own", exports: { "./lib": "./to/lib.js" } }],
      ["#lib", ".", { imports: { "#lib": { default: "./to/lib.js" } } }],
      ["#lib?x", ".", { imports: { "#lib": "./to/lib.js" } }],
      ["#in/lib", ".", { imports: { "#in/*": "./to/*.js" } }],
      ["#lib", ".", { imports: { "#lib": "linked/lib.js" } }],
      ["other", ".", { browser: { other: "linked" } }],
      ["../a.js", ".", { browser: { "./a.js": "linked" } }],
    ])("checks where %s leads by the package.json in %s: %j", async (spec, at, pkg) => {
      write(join(dir, at, "package.json"), JSON.stringify(pkg));
      write(join(dir, "a.js"), "export {};");
      link(outside, join(dir, at, "to"));
      link(outside, join(dir, "node_modules", "linked"));
      write(join(outside, "lib.js"), "export {};");
      write(join(outside, "index.js"), "export {};");
      const file = join(at, "package.json").replaceAll("\\", "/");
      const { there, gone } = await both(`import "${spec}";`);
      expect(there.map(([m]) => m)).toEqual([`"${file}" points outside the project folder`]);
      expect(gone).toEqual(there);
    });

    it.each([
      ["main", { main: "../sib/lib.js" }],
      ["browser", { browser: { "./in.js": "../sib/lib.js" }, main: "./in.js" }],
      ["exports", { exports: "./%2e%2e/sib/lib.js" }],
    ])("checks %s of a linked package from the link's own place too", async (_, pkg) => {
      const store = join(dir, "node_modules/.store/a/b/pkg");
      write(join(store, "package.json"), JSON.stringify(pkg));
      write(join(store, "in.js"), "export {};");
      link(store, join(dir, "node_modules/pkg"));
      link(outside, join(dir, "node_modules/sib"));
      write(join(outside, "lib.js"), "export {};");
      const { there, gone } = await both('import "pkg";');
      expect(there.map(([m]) => m)).toEqual([
        '"node_modules/pkg/package.json" points outside the project folder',
      ]);
      expect(gone).toEqual(there);
    });

    it.each([
      ["main", '{"main":"./to/lib.js","main":"./in.js"}'],
      ["exports", '{"exports":"./to/lib.js","\\u0065xports":"./in.js"}'],
      ["import", '{"exports":{"import":"./to/lib.js","import":"./in.js"}}'],
    ])("refuses a repeated %s: esbuild may take the other one", async (key, text) => {
      write(join(dir, "node_modules/pkg/package.json"), text);
      write(join(dir, "node_modules/pkg/in.js"), "export {};");
      link(outside, join(dir, "node_modules/pkg/to"));
      write(join(outside, "lib.js"), "export {};");
      const { there, gone } = await both('import "pkg";');
      expect(there.map(([m]) => m)).toEqual([
        `Remove the repeated "${key}" from "node_modules/pkg/package.json"`,
      ]);
      expect(gone).toEqual(there);
    });

    it("leaves a repeated key alone where it names no place", async () => {
      const text = '{"scripts":{"a":"1","a":"2"},"main":"./in.js","x":1,"x":2}';
      write(join(dir, "node_modules/pkg/package.json"), text);
      write(join(dir, "node_modules/pkg/in.js"), "export {};");
      expect(await messages('import "pkg";')).toEqual([]);
    });

    it("refuses an imports name that leads to another one, which could go on forever", async () => {
      write(join(dir, "package.json"), '{"imports":{"#a/*":"#a/x/*","#b":"pkg"}}');
      write(join(dir, "node_modules/pkg/index.js"), "export {};");
      expect(await messages('import "#b";')).toEqual([]);
      expect((await messages('import "#a/lib";')).map(([m]) => m)).toEqual([
        '"package.json" leads "#a/lib" to another name with "#". Use a path or a package there',
      ]);
    });

    it("leaves alone what an import doesn't name, and follows names inside", async () => {
      link(outside, join(dir, "node_modules", "linked"));
      link(outside, join(dir, "node_modules/pkg/to"));
      const value = "export const a = 1;";
      write(join(dir, "shared/one.js"), value);
      write(join(dir, "node_modules/pkg/lib/two.js"), value);
      write(
        join(dir, "node_modules/pkg/lib/all.js"),
        'import { a as b } from "#in/two"; import { a as c } from "pkg/two"; export const a = b + c;',
      );
      write(
        join(dir, "package.json"),
        JSON.stringify({
          imports: { "#pkg": "pkg/all", "#far": "linked", "#fs": "fs" },
          browser: { near: "pkg/all" },
        }),
      );
      write(
        join(dir, "node_modules/pkg/package.json"),
        JSON.stringify({
          name: "pkg",
          exports: { "./*": "./lib/*.js", "./far": "./to/lib.js" },
          imports: { "#in/*": "./lib/*.js" },
        }),
      );
      const specs = ["#pkg", "near", "pkg/two", "../shared/one"];
      const source = specs.map((s, i) => `import { a as a${i} } from "${s}"; a${i};`).join("\n");
      expect(await messages(source)).toEqual([]);
    });

    it.each([
      ["tsconfig.json", '{"extends":"../outside/options.json"}'],
      ["components/jsconfig.json", '{"compilerOptions":{"baseUrl":"../../outside"}}'],
      ["components/tsconfig.json", '{"compilerOptions":{"paths":{"lib":["../../outside/lib"]}}}'],
      ["tsconfig.json", '{"exte\\u006eds" /* local config */ : "../outside/options.json"}'],
      [".pnp.data.json", "{}"],
    ])("checks redirects in %s before loading code", async (name, settings) => {
      write(join(dir, name), settings);
      write(join(outside, "options.json"), "{}");
      const { there, gone } = await both("");
      expect(there).toHaveLength(1);
      expect(there[0]?.[0]).toContain(`"${name}"`);
      expect(gone).toEqual(there);
    });

    it("accepts compiler options, package entries and conditional exports", async () => {
      write(join(dir, "tsconfig.json"), '{\n// "paths": {}\n"compilerOptions":{"strict":true,},}');
      write(join(dir, "node_modules/pkg/package.json"), '{"main":"lib/main.js"}');
      write(join(dir, "node_modules/pkg/tsconfig.json"), '{"extends":"./build.json"}');
      write(join(dir, "node_modules/pkg/lib/main.js"), 'export { color } from "@local/palette";');
      write(
        join(dir, "node_modules/@local/palette/package.json"),
        '{"exports":{".":{"browser":"./dist/browser.js","default":"./dist/index.js"}}}',
      );
      write(
        join(dir, "node_modules/@local/palette/dist/browser.js"),
        'export const color = "sky";',
      );
      write(join(dir, "components/X.ts"), 'import { color } from "pkg"; export default color;');
      const { code, problems } = await bundleComponents(dir);
      expect(problems).toEqual([]);
      expect(code).toContain('"sky"');
    });

    it("refuses configuration it cannot check and names the file", async () => {
      write(join(dir, "package.json"), "{}".padEnd(1024 * 1024 + 1));
      const [problem] = await messages("");
      expect(problem?.[0]).toContain('Could not check "package.json"');
    });
  });

  describe("with a pattern", () => {
    const refusal = (pattern: string) => [
      `"${pattern}" is outside the project folder, or a link in there leads outside`,
      "components/X.ts",
      1,
    ];

    it.each([
      ['import("../../outside/" + n + ".ts")', "../../outside/**/*.ts"],
      [`import(\`../lib/\${n}.ts\`)`, "../lib/**/*.ts"],
      ['(require)("../lib/" + n)', "../lib/**/*"],
      ['\\u0072equire("\\x2e./lib/" + n)', "../lib/**/*"],
      [`import(\`\${"../lib/"}\${n}\`)`, "../lib/**/*"],
      ['false && import(/* a */ "." + "./lib/" + n)', "../lib/**/*"],
      ['import("../deep/" + n)', "../deep/**/*"],
      ['import("../li" + n)', "../li*"],
      ['import("../node_modules/pkg/" + n)', "../node_modules/pkg/**/*"],
    ])("is refused when it leads outside, there or not: %s", async (code, pattern) => {
      write(join(outside, "lib.ts"), "export const a = 'SECRET';");
      for (const at of ["lib", "deep/er/lib", "node_modules/pkg"]) link(outside, join(dir, at));
      const { there, gone } = await both(`export const z = (n: string) => ${code};`);
      expect(there).toEqual([refusal(pattern)]);
      expect(gone).toEqual(there);
    });

    it.each(["evil", ".ts", "e.v.mts"])(
      "is refused in every file esbuild takes for code: %s",
      async (name) => {
        write(join(outside, "lib.ts"), "export const a = 'SECRET';");
        write(
          join(dir, "components/lib", name),
          'export const z = (n) => import("../../../outside/" + n + ".ts");',
        );
        const { there, gone } = await both(`import { z } from "./lib/${name}"; console.log(z);`);
        expect(there).toEqual([
          [refusal("../../../outside/**/*.ts")[0], `components/lib/${name}`, 1],
        ]);
        expect(gone).toEqual(there);
      },
    );

    it.skipIf(!FILE_LINKS).each([
      ["a folder above its own", 'export const z = (n: string) => import("../sub/a/b/" + n);'],
      ["a folder above where a link leads", 'import "../one";'],
      ["a folder above where a folder's index leads", 'import "../fold";'],
      ["a folder above where the project's own index leads", 'import "..";'],
      ["a folder above where a package's index leads", 'import "pkg";'],
    ])("is refused for linked settings in %s", async (_, code) => {
      write(join(dir, "sub/a/b/one.ts"), "export const a = 1;");
      write(join(outside, "t.json"), "{}");
      link(join(outside, "t.json"), join(dir, "sub/a/tsconfig.json"));
      for (const at of ["one.ts", "fold/index.ts", "index.ts", "node_modules/pkg/index.js"])
        link(join(dir, "sub/a/b/one.ts"), join(dir, at));
      const { there, gone } = await both(code);
      expect(there).toEqual([
        [
          '"sub/a/tsconfig.json" is a link that leads outside the project folder',
          "components/X.ts",
          1,
        ],
      ]);
      expect(gone).toEqual(there);
    });

    it("is refused when it climbs to the disk's root and down again", async () => {
      write(join(outside, "lib.ts"), "export const a = 'SECRET';");
      const path = outside.replace(/^[A-Za-z]:/, "").replaceAll("\\", "/");
      const spec = `${"../".repeat(60)}${path.slice(1)}/`;
      const { there, gone } = await both(`export const z = (n: string) => import("${spec}" + n);`);
      expect(there).toEqual([refusal(`${spec}**/*`)]);
      expect(gone).toEqual(there);
    });

    it("works inside, and in text it is no pattern", async () => {
      write(join(dir, "shared", "one.ts"), "export const a = 'ONE';");
      link(join(dir, "shared"), join(dir, "also"));
      link(join(dir, "shared"), join(dir, "shared", "round"));
      write(
        join(dir, "components", "X.ts"),
        `export const z = (n: string) => [import("../shared/" + n + ".ts"), import(\`../also/\${n}.ts\`)];\nexport const s = "import('../../outside/' + n)";\n${COMPONENT}`,
      );
      const { code, problems } = await bundleComponents(dir);
      expect(problems).toEqual([]);
      expect(code).toContain("ONE");
    });
  });

  describe("with a source map comment", () => {
    const map = (more: object) =>
      JSON.stringify({ version: 3, names: [], mappings: "AAAA;AAAA;AAAA;AAAA", ...more });
    const inline = (json: string) =>
      `data:application/json;base64,${Buffer.from(json).toString("base64")}`;
    const mapOf = (code: string | null) =>
      JSON.parse(
        Buffer.from(/base64,([\w+/=]+)\s*$/.exec(code ?? "")?.[1] ?? "", "base64").toString(),
      ) as { sources: string[]; sourcesContent: string[] };

    it.each([
      ["a map outside", () => "../../../outside/m.map"],
      ["a map inside that names a file outside", () => "m.map"],
      ["a file's address", () => inline(map({ sources: [pathToFileURL(join(outside, "o.txt"))] }))],
    ])("reads nothing it names: %s", async (_, url) => {
      write(join(outside, "o.txt"), "SECRET");
      write(join(outside, "m.map"), map({ sources: ["o.ts"], sourcesContent: ["SECRET"] }));
      write(join(dir, "components/lib/m.map"), map({ sources: ["../../../outside/o.txt"] }));
      const text = `//# sourceMappingURL=${url()}`;
      const own = `export const a = 1;\nexport const s = "//# sourceMappingURL=kept";\n${text}\n/*# sourceMappingURL=${url()} */`;
      write(join(dir, "components/lib/y.js"), own);
      write(
        join(dir, "components/X.ts"),
        `import { a, s } from "./lib/y.js"; console.log(a, s);\n${COMPONENT}${text}`,
      );
      const { code, problems } = await bundleComponents(dir);
      expect(problems).toEqual([]);
      const found = mapOf(code);
      expect(JSON.stringify(found)).not.toContain("SECRET");
      expect(code).toContain('"//# sourceMappingURL=kept"');
      // the project's own files are still in the map, for the lines of errors
      expect(found.sources).toEqual(
        expect.arrayContaining([
          expect.stringContaining("lib/y.js"),
          expect.stringContaining("X.ts"),
        ]),
      );
    });

    it("isn't followed in a file without an ending", async () => {
      write(join(outside, "o.txt"), "SECRET");
      const url = inline(map({ sources: [pathToFileURL(join(outside, "o.txt"))] }));
      write(join(dir, "components/lib/y"), `export const a = 1;\n//# sourceMappingURL=${url}`);
      write(
        join(dir, "components/X.ts"),
        `import { a } from "./lib/y"; console.log(a);\n${COMPONENT}`,
      );
      const found = mapOf((await bundleComponents(dir)).code);
      expect(JSON.stringify(found)).not.toContain("SECRET");
    });

    it("leaves the line of an error as it is", async () => {
      write(join(dir, "components/lib/y.js"), "//# sourceMappingURL=m.map\n/* open");
      const [open] = await messages('import "./lib/y.js";');
      expect(open?.slice(1)).toEqual(["components/lib/y.js", 2]);
      const [said] = await messages("//# sourceMappingURL=m.map\n\nconst = 1;");
      expect(said?.slice(1)).toEqual(["components/X.ts", 3]);
    });
  });

  // Windows has no such right, and root may read everything
  it.skipIf(!FILE_LINKS || process.getuid?.() === 0)(
    "of a file that can't be read is esbuild's to say",
    async () => {
      const file = join(dir, "shared", "lib.ts");
      write(file);
      chmodSync(file, 0);
      const [said] = await messages('import { a } from "../shared/lib"; a;');
      expect(said?.[0]).toMatch(/^"Cannot read file '.*lib.ts': permission denied"$/);
    },
  );

  it("of a file is read as strictly as its ending asks", async () => {
    write(join(dir, "shared", "a.mts"), "export const a = <any>1;");
    const [said] = await messages('import { a } from "../shared/a.mts"; a;');
    expect(said?.[1]).toBe("shared/a.mts");
  });

  it("a missing one is still esbuild's to say", async () => {
    const [said] = await messages('import { a } from "./gone"; a;');
    expect(said?.[0]).toBe("\"Could not resolve './gone'\"");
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
