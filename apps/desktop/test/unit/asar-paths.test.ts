/**
 * Every way into a project refuses a path through a name ending in .asar before anything looks at
 * it, says which item to rename, and leaves the rest of the project working. Plain Node reads
 * `x.asar` as the folder it is; what Electron does is in integration/asar-electron.test.ts.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createOperationContext, exampleProject } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { applyCodeChange, hashOf, listCodeFiles, readCodeFile } from "../../src/main/code-files.js";
import { discardForCreator, reviewForCreator } from "../../src/main/draft-review.js";
import { readDraftView, readViewOf } from "../../src/main/draft-view.js";
import { resolveInProject } from "../../src/main/editor.js";
import { exportFile } from "../../src/main/mcp/export-file.js";
import {
  confine,
  isOutside,
  resolveProject,
  resolveProjects,
} from "../../src/main/mcp/projects.js";
import { whyNotWrite } from "../../src/main/output-guard.js";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { ProjectSession } from "../../src/main/project-session.js";
import { ProjectSnapshots } from "../../src/main/snapshots.js";
import { techniqueFile, techniquesOf } from "../../src/main/techniques.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { fakeWatch } from "./helpers/fake-watch.js";

/** Every path the disk was asked about through the promises API. */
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

let base: string;
let dir: string;
beforeEach(() => {
  base = realTempDir("kinetic-asar-");
  dir = join(base, "project");
  mkdirSync(dir);
  touched.length = 0;
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const write = (file: string, text = "x") => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const link = (to: string, at: string) => {
  mkdirSync(dirname(join(dir, at)), { recursive: true });
  symlinkSync(join(dir, to), join(dir, at), "junction");
};
const project = (...paths: string[]) =>
  write(
    "project.json",
    JSON.stringify({
      schemaVersion: 1,
      assets: paths.map((path, i) => ({ id: `a${i}`, type: "image", path })),
    }),
  );
const COMPONENT =
  'import { defineComponent } from "kinetic";\nexport default defineComponent({ name: "T", props: {}, draw() {} });\n';
const rename = (item: string) => `Rename "${item}" without “.asar”.`;
const FILE_LINKS = process.platform !== "win32";
/** Nothing asked the disk about the item or anything in it. */
const untouched = (item: string) =>
  expect(touched.filter((p) => `${p}/`.startsWith(`${join(dir, item)}/`))).toEqual([]);

describe("a path through a name ending in .asar is refused", () => {
  it.each(["x.asar", "X.ASAR", "x.asar."])("an asset in %s", async (name) => {
    write(`media/${name}/a.png`);
    project(`media/${name}/a.png`);
    touched.length = 0;
    const loaded = await loadProjectFolder(dir);
    expect(loaded.assetFiles.size).toBe(0);
    expect(loaded.problems.map((p) => p.message)).toEqual([
      expect.stringContaining(rename(`media/${name}`)),
    ]);
    untouched(`media/${name}`);
  });

  it("an asset that a link leads to one", async () => {
    write("pack/x.asar/a.png");
    link("pack/x.asar", "media/l");
    project("media/l/a.png");
    const { assetFiles, problems } = await loadProjectFolder(dir);
    expect(assetFiles.size).toBe(0);
    expect(problems[0]?.message).toContain(rename("pack/x.asar"));
    untouched("pack/x.asar");
  });

  it.skipIf(!FILE_LINKS)("a project.json that is a link through one", async () => {
    write("x.asar/project.json", '{"schemaVersion":1}');
    symlinkSync("x.asar/project.json", join(dir, "project.json"));
    touched.length = 0;
    const loaded = await loadProjectFolder(dir);
    expect(loaded.bytes).toBeNull();
    expect(loaded.problems[0]?.message).toContain(rename("x.asar"));
    await expect(
      ProjectSession.open(dir, () => {}, { watch: fakeWatch().watch }),
    ).rejects.toMatchObject({ openCause: "asar", item: "x.asar" });
    expect(await resolveProject([dir])).toMatchObject({
      code: "project.linksOut",
      message: expect.stringContaining(rename("x.asar")),
    });
    untouched("x.asar");
  });

  it.skipIf(!FILE_LINKS)(
    "a project.json changed to such a link while the project is open",
    async () => {
      project();
      const { watch, emit } = fakeWatch();
      const got: ProjectPayload[] = [];
      const session = await ProjectSession.open(dir, (p) => got.push(p), { watch });
      try {
        write("x.asar/project.json", '{"schemaVersion":1}');
        rmSync(join(dir, "project.json"));
        symlinkSync("x.asar/project.json", join(dir, "project.json"));
        emit(dir, "project.json");
        await vi.waitFor(() => expect(got.length).toBe(2), 5000);
        expect(got[1]?.problems[0]?.message).toContain(rename("x.asar"));
      } finally {
        session.close();
      }
    },
  );

  it.skipIf(!FILE_LINKS)("a draft of a project whose project.json became such a link", async () => {
    write("project.json", JSON.stringify(exampleProject()));
    const key = { agent: "Agent", id: "request" };
    const ctx = createOperationContext();
    const call = {
      type: "setProp",
      payload: { clip: "title", path: ["props", "text"], value: "A" },
    };
    const allowed = async () => true;
    const staged = await (await readDraftView(dir, key, null, ctx)).stage([call], { allowed });
    if ("problem" in staged || !staged.revision) throw new Error("not staged");
    const { revision } = staged;
    write("x.asar/project.json", readFileSync(join(dir, "project.json"), "utf8"));
    rmSync(join(dir, "project.json"));
    symlinkSync("x.asar/project.json", join(dir, "project.json"));
    touched.length = 0;
    for (const use of [
      () => readViewOf(dir, key),
      () => readDraftView(dir, { ...key, id: "new" }, null, ctx),
      () => reviewForCreator(dir, key, revision, [], ctx),
    ])
      await expect(use()).rejects.toMatchObject({
        item: "x.asar",
        why: expect.stringContaining(rename("x.asar")),
      });
    // the project isn't needed for this
    await discardForCreator(dir, key, revision);
    untouched("x.asar");
  });

  it("code files: list, read, write, create, rename and delete", async () => {
    write("components/x.asar/a.ts", "// a");
    write("components/T.ts", "// t");
    touched.length = 0;
    const file = "components/x.asar/a.ts";
    const expected = {
      refusal: {
        code: "code.asarName",
        message: expect.stringContaining(rename("components/x.asar")),
      },
    };
    // named, so the menu can say what to rename; nothing in it is
    expect(await listCodeFiles(dir)).toEqual(["components/T.ts", "components/x.asar"]);
    expect(await readCodeFile(dir, file)).toMatchObject(expected);
    const missing = await readCodeFile(dir, "components/Gone.ts");
    expect(missing).toMatchObject({ refusal: { code: "code.missing" } });
    expect(JSON.stringify(missing)).not.toContain("asar");
    const expect_ = hashOf(Buffer.from("// a"));
    for (const change of [
      { kind: "write", file, text: "new", expect: expect_ },
      { kind: "create", file: "components/x.asar/b.ts", text: "new" },
      { kind: "rename", file, to: "components/b.ts", expect: expect_ },
      {
        kind: "rename",
        file: "components/T.ts",
        to: "components/x.asar/T.ts",
        expect: hashOf(Buffer.from("// t")),
      },
      { kind: "delete", file, expect: expect_ },
    ])
      expect(await applyCodeChange(dir, change)).toMatchObject(expected);
    untouched("components/x.asar");
    expect(readFileSync(join(dir, file), "utf8")).toBe("// a");
    link("components/x.asar", "components/lib");
    expect(await readCodeFile(dir, "components/lib/a.ts")).toMatchObject(expected);
  });

  it("an import, by its path, through a link, a pattern or a package", async () => {
    write("lib/x.asar/a.ts", "export const a = 1;");
    link("lib/x.asar", "lib/l");
    write("node_modules/pkg/x.asar/i.js", "export const a = 1;");
    write("node_modules/pkg/package.json", '{"name":"pkg","main":"./x.asar/i.js"}');
    for (const [code, item] of [
      ['import { a } from "../lib/x.asar/a"; a;', "lib/x.asar"],
      ['import { a } from "../lib/l/a"; a;', "lib/x.asar"],
      ['const n = "a"; import("../lib/" + n + "/a.ts");', "lib/x.asar"],
      ['import { a } from "pkg"; a;', "node_modules/pkg/x.asar"],
    ] as const) {
      write("components/T.ts", `${code}\n${COMPONENT}`);
      const built = await bundleComponents(dir);
      expect(built.code).toBeNull();
      expect(built.problems.map((p) => p.message)).toEqual([expect.stringContaining(rename(item))]);
    }
  });

  it("the build's settings and a package's source map, which esbuild would go on without", async () => {
    write("components/T.ts", `import "pkg";\n${COMPONENT}`);
    write("lib/x.asar/t.json", "{}");
    write("tsconfig.json", '{"extends":"./lib/x.asar/t.json"}');
    write("node_modules/pkg/index.js", "console.log(1);\n//# sourceMappingURL=y.asar/m.map\n");
    write("node_modules/pkg/y.asar/m.map", "{}");
    const { code, problems } = await bundleComponents(dir);
    expect(code).toBeNull();
    expect(problems.map((p) => p.message).sort()).toEqual([
      expect.stringContaining(rename("lib/x.asar")),
      expect.stringContaining(rename("node_modules/pkg/y.asar")),
    ]);
  });

  it("a components folder that is a link to one", async () => {
    write("x.asar/T.ts", COMPONENT);
    link("x.asar", "components");
    const { code, problems } = await bundleComponents(dir);
    expect(code).toBeNull();
    expect(problems[0]?.message).toContain(rename("x.asar"));
    expect(await listCodeFiles(dir)).toEqual([]);
  });

  it("a file for the editor", async () => {
    write("components/x.asar/a.ts");
    await expect(resolveInProject(dir, "components/x.asar/a.ts")).rejects.toMatchObject({
      code: "asar",
      values: { item: "components/x.asar" },
    });
  });

  it("an output, for a person and an agent", async () => {
    write("x.asar/old.png", "mine");
    project();
    touched.length = 0;
    for (const name of ["old.png", "new.png"])
      expect(await whyNotWrite(join(dir, "x.asar", name), { dir, json: null })).toContain(
        rename("x.asar"),
      );
    const refusal = { code: "path.unusable", message: expect.stringContaining(rename("x.asar")) };
    expect(await confine(dir, "x.asar/new.mp4", "out_file")).toMatchObject(refusal);
    expect(await isOutside(dir, join(dir, "x.asar/new.mp4"))).toBe(false);
    expect(
      await exportFile(dir, "x.asar/new.mp4", {
        outside: false,
        overwrite: false,
        made: new Map(),
        json: null,
      }),
    ).toMatchObject(refusal);
    untouched("x.asar");
  });

  it("an output outside the project, only through a file named so", async () => {
    project();
    writeFileSync(join(base, "x.asar"), "a file");
    mkdirSync(join(base, "folder.asar"));
    expect(await whyNotWrite(join(base, "x.asar/a.png"), { dir, json: null })).toContain(".asar");
    expect(await whyNotWrite(join(base, "folder.asar/a.png"), { dir, json: null })).toBeNull();
  });

  it("a technique's folder, and a folder in a technique", async () => {
    const skill = "---\nname: n\ndescription: d\n---\ntext";
    write("techniques/x.asar/SKILL.md", skill);
    write("techniques/ok/SKILL.md", skill);
    write("techniques/ok/y.asar/a.md");
    write("techniques/ok/b.md");
    const { found, skipped } = await techniquesOf(dir);
    expect(found).toMatchObject([{ folder: "ok", files: [{ file: "b.md" }], more: true }]);
    expect(skipped).toMatchObject([{ folder: "x.asar", why: expect.stringContaining("rename") }]);
    expect(await techniqueFile(dir, "x.asar")).toHaveProperty("why");
  });

  it("a snapshot, which leaves it out and refuses an old copy holding one", async () => {
    project();
    write("components/T.ts", "// t");
    write("components/x.asar/a.ts", "// a");
    const snapshots = new ProjectSnapshots(dir, { kept: () => 5 });
    touched.length = 0;
    const taken = await snapshots.take("open");
    if (!taken.ok) throw new Error(taken.reason);
    untouched("components/x.asar");
    const copy = join(".kinetic/snapshots", taken.name);
    expect(existsSync(join(dir, copy, "components/T.ts"))).toBe(true);
    expect(existsSync(join(dir, copy, "components/x.asar"))).toBe(false);
    write(join(copy, "components/x.asar/a.ts"), "// a");
    await expect(snapshots.read(taken.name)).rejects.toThrow(rename("components/x.asar"));
  });

  it("a project folder that is, or lies in, a file named so; a real folder named so works", async () => {
    const file = join(base, "file.asar");
    writeFileSync(file, "not a folder");
    expect((await loadProjectFolder(file)).problems[0]?.message).toContain(".asar");
    const folder = join(base, "real.asar", "mine.asar");
    dir = folder;
    project("a.png");
    write("a.png");
    write("components/T.ts", COMPONENT);
    const loaded = await loadProjectFolder(folder);
    expect(loaded.problems).toEqual([]);
    expect(loaded.assetFiles.size).toBe(1);
    expect(await resolveProjects([folder])).toEqual([folder]);
    expect(
      await applyCodeChange(folder, { kind: "create", file: "components/N.ts", text: "" }),
    ).toHaveProperty("undo");
  });
});

describe("a refused project folder on Windows", () => {
  it("names the item, though the disk says there is nothing below a file", async () => {
    const file = join(base, "file.asar");
    writeFileSync(file, "not a folder");
    // macOS and Linux say ENOTDIR here
    const lstat = vi.fn(async () => {
      throw Object.assign(new Error("no such file"), { code: "ENOENT" });
    });
    const loaded = await loadProjectFolder(file, { io: { lstat } });
    expect(loaded.problems.map((p) => p.message)).toEqual([expect.stringContaining(".asar")]);
    expect(lstat).not.toHaveBeenCalled();
  });
});

describe("what a project may still hold", () => {
  it("files with .asar elsewhere in the name, links inside, and packages", async () => {
    write("media/x.asar.txt/a.png");
    write("media/x.asar.unpacked/b.png");
    write("shared/c.png");
    link("shared", "media/l");
    project("media/x.asar.txt/a.png", "media/x.asar.unpacked/b.png", "media/l/c.png");
    write("node_modules/pkg/index.js", "export const a = 1;");
    write("lib/asar-notes.ts", "export const b = 1;");
    write(
      "components/T.ts",
      `import { a } from "pkg"; import { b } from "../lib/asar-notes"; a; b;\n${COMPONENT}`,
    );
    const { assetFiles, componentCode, problems } = await loadProjectFolder(dir);
    expect(problems).toEqual([]);
    expect(assetFiles.size).toBe(3);
    expect(componentCode).not.toBeNull();
    expect(await listCodeFiles(dir)).toEqual(["components/T.ts"]);
  });

  it("an item ending in .asar that nothing uses: it opens, saves a snapshot and an output", async () => {
    project("a.png");
    write("a.png");
    write("old.png");
    write("x.asar", "a file");
    write("components/y.asar", "a file");
    write("components/z.asar/a.ts", "// a");
    write("components/T.ts", COMPONENT);
    const loaded = await loadProjectFolder(dir);
    expect(loaded.problems).toEqual([]);
    expect(loaded.componentCode).not.toBeNull();
    const session = await ProjectSession.open(dir, () => {}, { watch: fakeWatch().watch });
    session.close();
    expect(await new ProjectSnapshots(dir, { kept: () => 5 }).take("open")).toMatchObject({
      ok: true,
    });
    expect(await whyNotWrite(join(dir, "old.png"), loaded)).toBeNull();
    expect(await whyNotWrite(join(dir, "new.png"), loaded)).toBeNull();
  });

  it("an unusable asset doesn't stop an output beside it", async () => {
    project("x.asar/a.png");
    write("old.png");
    const loaded = await loadProjectFolder(dir);
    expect(await whyNotWrite(join(dir, "old.png"), loaded)).toBeNull();
    expect(await whyNotWrite(join(dir, "new.png"), loaded)).toBeNull();
  });
});
