import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bundleComponents,
  componentsEntry,
  EMPTY_BUILD,
} from "../../src/main/bundle-components.js";
import { BundlerTimeout, bundler, chooseBundler } from "../../src/main/bundler/index.js";
import { recoveryFile } from "../../src/main/render-recovery.js";
import { codeLineHash } from "../../src/shared/code-line-hash.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const fx = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

describe("bundleComponents", () => {
  it.each([
    [new BundlerTimeout(), "took too long"],
    [new Error("the bundler stopped"), "the bundler stopped"],
  ])("gives a build error when the bundler fails: %s", async (failure, words) => {
    const real = bundler();
    chooseBundler({ build: () => Promise.reject(failure) });
    try {
      const r = await bundleComponents(fx("ok"));
      expect(r.code).toBeNull();
      expect(r.problems).toHaveLength(1);
      expect(r.problems[0]?.code).toBe("component-build");
      expect(JSON.stringify(r.problems[0]?.message)).toContain(words);
    } finally {
      chooseBundler(real);
    }
  });

  it("bundles the ok fixture into one ESM string", async () => {
    const r = await bundleComponents(fx("ok"));
    expect(r.problems).toEqual([]);
    expect(r.code).not.toBeNull();
    expect(r.code).toContain("__KINETIC__");
    expect(r.code).toContain("circlePath");
    expect(r.code).not.toContain("packages/engine");
    expect(r.code).toMatch(/export\s*\{[^}]*as default/);
  });

  it.each(["export const name = 'square';", "exports.name = 'square';"])(
    "a snapshot shares a crash record with the same build using %s",
    async (module) => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-bundle-"));
      try {
        const snapshot = join(dir, ".kinetic", "snapshots", "saved");
        const dep = join(dir, "node_modules", "shape");
        mkdirSync(dep, { recursive: true });
        writeFileSync(join(dep, "index.js"), module);
        const box = (label: string) =>
          `import { name } from "shape"; export default { name, label: "${label}" };`;
        for (const root of [dir, snapshot]) {
          mkdirSync(join(root, "components"), { recursive: true });
          writeFileSync(join(root, "components", "Box.ts"), box("../../../node_modules/shape"));
        }
        const key = async (root: string) => {
          const { code } = await bundleComponents(root, dir);
          if (!code) throw new Error("did not build");
          return recoveryFile(dir, code);
        };
        const original = await key(dir);
        expect(await key(snapshot)).toBe(original);
        writeFileSync(join(dir, "components", "Box.ts"), box("node_modules/shape"));
        expect(await key(dir)).not.toBe(original);
        writeFileSync(join(dep, "index.js"), module.replace("square", "circle"));
        expect(await key(snapshot)).not.toBe(original);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("default export is the array of component defs (lib excluded)", async () => {
    const r = await bundleComponents(fx("ok"));
    const g = globalThis as unknown as { __KINETIC__?: unknown };
    const engine = await import("@kinetic/engine");
    g.__KINETIC__ = { defineComponent: engine.defineComponent, p: engine.p, ease: engine.ease };
    try {
      const mod = (await import(
        `data:text/javascript;base64,${Buffer.from(r.code ?? "").toString("base64")}`
      )) as { default: { name: string }[] };
      expect(mod.default.map((c) => c.name)).toEqual(["Badge"]);
    } finally {
      delete g.__KINETIC__;
    }
  });

  it("says which file it loads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-bundle-"));
    try {
      mkdirSync(join(dir, "components"));
      for (const name of ["A", "B"])
        writeFileSync(
          join(dir, "components", `${name}.ts`),
          `globalThis.__KINETIC__.seen.push("${name}");\nexport default "${name}";\n`,
        );
      const { code } = await bundleComponents(dir);
      const g = globalThis as unknown as { __KINETIC__?: unknown };
      const seen: unknown[] = [];
      g.__KINETIC__ = { seen, loading: (file?: string) => seen.push(file) };
      try {
        await import(`data:text/javascript;base64,${Buffer.from(code ?? "").toString("base64")}`);
      } finally {
        delete g.__KINETIC__;
      }
      expect(seen).toEqual(["components/A.ts", "A", "components/B.ts", "B"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["a\\ud800", "../a\\ud800.ts", "a\\x07"])(
    "gives a located problem for an import by the odd name %s",
    async (name) => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-bundle-"));
      try {
        mkdirSync(join(dir, "components"));
        writeFileSync(
          join(dir, "components", "A.ts"),
          `import a from "${name}";\nexport default a;`,
        );
        const { code, problems } = await bundleComponents(dir);
        expect(code).toBeNull();
        expect(problems).toMatchObject([
          { severity: "error", code: "component-build", file: "components/A.ts", line: 1 },
        ]);
        expect(problems[0]?.message).toContain("Could not resolve");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("blocks Node built-ins with a located component-build problem", async () => {
    const r = await bundleComponents(fx("node-import"));
    expect(r.code).toBeNull();
    expect(r.files).toEqual([]);
    expect(r.problems).toHaveLength(1);
    const pr = r.problems[0];
    expect(pr?.code).toBe("component-build");
    expect(pr?.severity).toBe("error");
    expect(pr?.file).toBe("components/Bad.ts");
    expect(pr?.line).toBe(1);
    expect(pr?.message).toBe('"fs" is not available to components');
  });

  it("reports syntax errors with line and column", async () => {
    const r = await bundleComponents(fx("syntax-error"));
    expect(r.code).toBeNull();
    const pr = r.problems[0];
    expect(pr?.code).toBe("component-build");
    expect(pr?.file).toBe("components/Bad.ts");
    expect(pr?.line).toBe(1);
    expect(pr?.column).toBeGreaterThan(0);
    expect(pr?.lineHash).toBe(codeLineHash("export default defineComponent({ name: ;"));
  });

  it("reports a file without a default export", async () => {
    const r = await bundleComponents(fx("no-default"));
    expect(r.code).toBeNull();
    expect(r.problems[0]?.code).toBe("component-build");
    expect(r.problems[0]?.file).toBe("components/Nothing.ts");
  });

  it("does not resolve bare imports from the app's node_modules", async () => {
    const r = await bundleComponents(fx("zod-import"));
    expect(r.code).toBeNull();
    expect(r.problems[0]?.code).toBe("component-build");
    expect(r.problems[0]?.message).toContain("Could not resolve");
  });

  describe("the make-it-a-prop hint", () => {
    const LIVE = `import { defineComponent, p } from "kinetic";
export default defineComponent({
  name: "Live",
  props: { size: p.number({ default: 64 }) },
  draw(ctx, props) {
    ctx.fillStyle = "#ff0000";
    ctx.fillText("LIVE", 0, props.size);
  },
});
`;
    const project = (files: Record<string, string>): string => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-hints-"));
      mkdirSync(join(dir, "components"));
      for (const [name, text] of Object.entries(files))
        writeFileSync(join(dir, "components", name), text);
      return dir;
    };

    it("adds one suggestion for a built component, at its first fixed value", async () => {
      const dir = project({ "Live.ts": LIVE });
      try {
        const r = await bundleComponents(dir);
        expect(r.code).not.toBeNull();
        expect(r.problems).toEqual([
          {
            severity: "suggestion",
            code: "literal-in-draw",
            message:
              'Live has 2 fixed values clips can\'t change: "#ff0000" (line 6) and "LIVE" (line 7). Make each a prop, or keep it as a named constant at the top of the file',
            path: [],
            file: "components/Live.ts",
            line: 6,
            column: 21,
            places: [
              { what: 'color "#ff0000"', line: 6, column: 21 },
              { what: 'text "LIVE"', line: 7, column: 18 },
            ],
          },
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("counts the values in a file the components share, once, and not in one they don't use", async () => {
      const shared = "export const paint = (ctx) => { ctx.fillStyle = '#ff0000'; };\n";
      const user = (name: string) =>
        `import { defineComponent } from "kinetic";\nimport { paint } from "./lib/paint";\nexport default defineComponent({ name: "${name}", props: {}, draw(ctx) { paint(ctx); } });\n`;
      const dir = project({ "A.ts": user("A"), "B.ts": user("B") });
      mkdirSync(join(dir, "components", "lib"));
      writeFileSync(join(dir, "components", "lib", "paint.ts"), shared);
      writeFileSync(join(dir, "components", "lib", "unused.ts"), shared);
      try {
        const { problems } = await bundleComponents(dir);
        expect(problems.map((p) => [p.file, p.places?.length])).toEqual([
          ["components/lib/paint.ts", 1],
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("adds none when the components don't build (the build error is the one to fix)", async () => {
      const dir = project({ "Live.ts": LIVE, "Bad.ts": "export default (;" });
      try {
        const r = await bundleComponents(dir);
        expect(r.code).toBeNull();
        expect(r.problems.every((p) => p.code === "component-build")).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("the ok fixture raises none (the example: clip-content-time.test.ts)", async () => {
      expect((await bundleComponents(fx("ok"))).problems).toEqual([]);
    });
  });
});

describe("a project without component files", () => {
  let base: string;
  let dir: string;
  let builds: number;
  const real = bundler();
  beforeEach(() => {
    base = realTempDir("kinetic-empty-");
    dir = join(base, "project");
    mkdirSync(dir);
    builds = 0;
    chooseBundler({ build: (r) => (builds++, real.build(r)) });
  });
  afterEach(() => {
    chooseBundler(real);
    rmSync(base, { recursive: true, force: true });
  });

  it("starts no bundler, and gives what the bundler gives for no entries", async () => {
    const empty = { code: EMPTY_BUILD, files: [], problems: [] };
    expect(await bundleComponents(dir)).toEqual(empty);
    mkdirSync(join(dir, "components", "lib"), { recursive: true });
    writeFileSync(join(dir, "components", "lib", "a.ts"), "not code (((");
    writeFileSync(join(dir, "components", "a.d.ts"), "not code (((");
    expect(await bundleComponents(dir)).toEqual(empty);
    expect(builds).toBe(0);
    const built = await real.build({ root: dir, projectDir: dir, entry: componentsEntry([]) });
    expect(built.errors).toEqual([]);
    expect(built.code).toBe(EMPTY_BUILD);
  });

  it("starts one when it gains its first component file, and builds it", async () => {
    mkdirSync(join(dir, "components"));
    await bundleComponents(dir);
    writeFileSync(join(dir, "components", "Box.ts"), "export default { name: 'BoxFirst' };");
    const r = await bundleComponents(dir);
    expect(builds).toBe(1);
    expect(r).toMatchObject({ files: ["components/Box.ts"], problems: [] });
    expect(r.code).toContain("BoxFirst");
  });

  it.each([
    ["a link outside", () => join(base, "outside")],
    ["a link to a name ending in .asar", () => join(dir, "x.asar")],
  ])(
    "refuses the components folder through %s with the same words, empty or not",
    async (_, at) => {
      mkdirSync(at());
      symlinkSync(at(), join(dir, "components"));
      const empty = await bundleComponents(dir);
      writeFileSync(join(at(), "Box.ts"), "export default {};");
      expect(await bundleComponents(dir)).toEqual(empty);
      expect(empty.code).toBeNull();
      expect(empty.problems).toHaveLength(1);
      expect(builds).toBe(0);
    },
  );

  // a listing that is empty or fails gives what the bundler gave before the shortcut; Windows makes
  // this link from the byte 0xff, as it has no way to make one whose text can't be read
  it.each([
    ["a link to a missing name", (c: string) => symlinkSync(String.fromCodePoint(0xfffd), c)],
    ["a file", (c: string) => writeFileSync(c, "export default {};")],
    ["a folder of folders only", (c: string) => mkdirSync(join(c, "Box.ts"), { recursive: true })],
  ])("gives what the bundler gives when the components folder is %s", async (_, make) => {
    make(join(dir, "components"));
    const r = await bundleComponents(dir);
    expect(builds).toBe(0);
    const built = await real.build({ root: dir, projectDir: dir, entry: componentsEntry([]) });
    expect(built.errors).toEqual([]);
    expect(r).toEqual({ code: built.code, files: [], problems: [] });
  });

  // Windows has no way to make such a link from Node
  it.skipIf(process.platform === "win32")(
    "refuses a components folder whose link text can't be read, and starts no bundler",
    async () => {
      symlinkSync(Buffer.from([0xff]), join(dir, "components"));
      const r = await bundleComponents(dir);
      expect(r.code).toBeNull();
      expect(r.problems).toMatchObject([{ code: "component-build" }]);
      expect(builds).toBe(0);
    },
  );
});
