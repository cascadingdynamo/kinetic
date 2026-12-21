/**
 * The component bundler reaches the disk only inside the project folder (#514, ADR 0019): fixture
 * projects sit in a parent folder full of settings and packages esbuild would read, and the build's
 * trace lists every path the disk was asked about. Runs on every OS, without Electron.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundleComponents } from "../../src/main/bundle-components.js";
import { bundler } from "../../src/main/bundler/index.js";
import { asarRefusal } from "../../src/shared/asar-name.js";
import { EXAMPLE_SOURCE } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const SECRET = "SECRET-OUTSIDE";
let base: string;
let proj: string;
const write = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
/** A folder link: a junction on Windows, which needs no more rights. */
const link = (to: string, at: string) => {
  mkdirSync(dirname(at), { recursive: true });
  symlinkSync(to, at, "junction");
};

beforeAll(() => {
  base = realTempDir("kinetic-boundary-");
  // decoys: what esbuild would read in the folders above the project
  write(
    join(base, "tsconfig.json"),
    '{"compilerOptions":{"jsxFactory":"OUTER_H","paths":{"*":["decoy/*"]}}}',
  );
  write(join(base, "jsconfig.json"), '{"compilerOptions":{"baseUrl":"decoy"}}');
  write(
    join(base, "package.json"),
    JSON.stringify({
      workspaces: ["proj"],
      browser: { dep: "./decoy/x.js" },
      imports: { "#x": "./decoy/x.js" },
    }),
  );
  write(join(base, ".pnp.cjs"), "throw new Error('read');");
  write(join(base, ".pnp.data.json"), "{}");
  write(join(base, "node_modules", "only-outside", "index.js"), `export const o = "${SECRET}";`);
  write(join(base, "decoy", "x.js"), `export const dep = "${SECRET}";`);
  // the project: its own packages, a workspace link, a pnpm link and its own settings
  proj = join(base, "proj");
  write(join(proj, "node_modules", "dep", "index.js"), 'export const dep = "INSIDE";');
  write(join(proj, "packages", "ws", "package.json"), '{"name":"ws","sideEffects":false}');
  write(
    join(proj, "packages", "ws", "index.js"),
    'export const ws = "WORKSPACE"; export const unused = "UNUSED";',
  );
  link(join(proj, "packages", "ws"), join(proj, "node_modules", "ws"));
  const store = join(proj, "node_modules", ".pnpm", "p@1.0.0", "node_modules", "p");
  write(join(store, "package.json"), '{"name":"p","exports":{".":"./main.js"}}');
  write(join(store, "main.js"), 'export const p = "PNPM";');
  link(store, join(proj, "node_modules", "p"));
  write(
    join(proj, "tsconfig.json"),
    '{"compilerOptions":{"jsxFactory":"h","paths":{"@lib/*":["./shared/*"]}}}',
  );
  write(join(proj, "shared", "tool.ts"), 'export const tool = "TOOL";');
  write(join(proj, "components", "lib", "one.ts"), 'export const one = "ONE";');
  // links out, judged from their text: a folder outside, and a network share or a far place
  link(join(base, "decoy"), join(proj, "components", "far"));
  try {
    const share =
      process.platform === "win32" ? "\\\\127.0.0.1\\nonexistent" : "/nonexistent-kinetic";
    symlinkSync(share, join(proj, "components", "share"), "dir");
  } catch {
    // creating this link on Windows needs more rights than a test has; the junction stands in
  }
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const build = (entry: string) =>
  bundler().build({ root: proj, projectDir: proj, entry, trace: true });
const inside = (p: string) => p === proj || p.startsWith(proj + sep);

/** The problems of a component that imports `spec`. */
const problems = async (spec: string) => {
  const file = join(proj, "components", "X.ts");
  write(file, `import x from "${spec}"; export default x;`);
  try {
    return (await bundleComponents(proj)).problems.map((p) => p.message);
  } finally {
    rmSync(file);
  }
};

describe("the bundler's boundary", () => {
  it("keeps every project feature, and asks the disk about nothing outside", async () => {
    const out = await build(
      [
        'import { dep } from "dep";',
        'import { ws } from "ws";',
        'import { p } from "p";',
        'import { tool } from "@lib/tool";',
        'const load = (n) => import("./components/lib/" + n + ".ts");',
        "console.log(dep, ws, p, tool, load);",
      ].join("\n"),
    );
    expect(out.errors).toEqual([]);
    for (const word of ["INSIDE", "WORKSPACE", "PNPM", "TOOL", "ONE"])
      expect(out.code).toContain(word);
    expect(out.code).not.toContain(SECRET);
    // a package's sideEffects counts again: its unused export is left out
    expect(out.code).not.toContain("UNUSED");
    expect(out.touched?.length).toBeGreaterThan(0);
    expect(out.touched?.filter((p) => !inside(p))).toEqual([]);
  });

  it.each([
    ['import { o } from "only-outside"; console.log(o);', "a package only in a parent folder"],
    ['import { dep } from "../decoy/x.js"; console.log(dep);', "a file above the project"],
    ['import { dep } from "#x"; console.log(dep);', "a parent folder's imports"],
    [
      'import { dep } from "./components/far/x.js"; console.log(dep);',
      "a link to a folder outside",
    ],
    ['import { dep } from "./components/share/x.js"; console.log(dep);', "a link to a share"],
    ['const f = (n) => import("../decoy/" + n); console.log(f);', "a pattern above the project"],
  ])("refuses %s unseen: %s", async (entry) => {
    const out = await build(entry);
    expect(out.code ?? "").not.toContain(SECRET);
    expect(out.touched?.filter((p) => !inside(p))).toEqual([]);
    // a link is read, never what lies past it
    for (const at of ["far", "share"]) {
      const past = join(proj, "components", at) + sep;
      expect(out.touched?.filter((p) => p.startsWith(past))).toEqual([]);
    }
  });
});

describe("the bundler and pnpm's folders", () => {
  const nm = (...p: string[]) => join(proj, "node_modules", ...p);
  /** `name` as pnpm installs it, needing `needs`, which is at `to`. */
  const install = (name: string, needs: string, to: string) => {
    const home = nm(".pnpm", `${name}@1.0.0`, "node_modules");
    write(join(home, name, "index.js"), `import x from "${needs}"; export default x;`);
    link(to, join(home, needs));
    link(join(home, name), nm(name));
  };
  it("finds what a package itself needs, and asks the disk about nothing outside", async () => {
    const inner = nm(".pnpm", "inner@2.0.0", "node_modules", "inner");
    write(join(inner, "index.js"), 'export default "INNER-2";');
    write(nm("inner", "index.js"), 'export default "INNER-1";');
    install("outer", "inner", inner);
    const out = await build('import x from "outer"; console.log(x);');
    expect(out.errors).toEqual([]);
    expect(out.code).toContain("INNER-2");
    expect(out.code).not.toContain("INNER-1");
    expect(out.touched?.filter((p) => !inside(p))).toEqual([]);
  });

  it.each([
    ["in a store outside", "far-store", () => join(base, "store", "far-store")],
    [
      "past a link in the middle",
      "far-mid",
      () => {
        link(join(base, "store"), nm(".pnpm", "mid"));
        return nm(".pnpm", "mid", "far-mid");
      },
    ],
    [
      "by a link to a link",
      "far-chain",
      () => {
        link(join(base, "store", "far-chain"), nm(".pnpm", "step"));
        return nm(".pnpm", "step");
      },
    ],
    [
      "by the project folder's name in another case",
      "far-case",
      () => {
        write(nm(".pnpm", "held", "index.js"), `export default "${SECRET}";`);
        return join(base, "PROJ", "node_modules", ".pnpm", "held");
      },
    ],
  ])("refuses a package %s unseen, and says so", async (_, needs, to) => {
    write(join(base, "store", needs, "index.js"), `export default "${SECRET}";`);
    const target = to();
    install(`needs-${needs}`, needs, target);
    link(target, nm(`top-${needs}`));
    for (const [spec, said] of [
      [`needs-${needs}`, needs],
      [`top-${needs}`, `top-${needs}`],
    ] as const) {
      const out = await build(`import x from "${spec}"; console.log(x);`);
      expect(out.code).toBeNull();
      expect(out.touched?.filter((p) => !inside(p))).toEqual([]);
      expect(out.touched?.filter((p) => p.startsWith(nm(".pnpm", "mid") + sep))).toEqual([]);
      expect(await problems(spec)).toEqual([
        `The link to "${said}" doesn't lead to a place inside the project folder. Keep its files in the project's node_modules folder`,
      ]);
    }
  });
});

describe("a package that can't be resolved", () => {
  it("is only to be renamed when its name, or its folder's, ends in .asar", async () => {
    write(join(proj, "node_modules", "x.asar", "index.js"), "export default 1;");
    write(join(proj, "packages", "st.asar", "index.js"), "export default 1;");
    link(join(proj, "packages", "st.asar"), join(proj, "node_modules", "stored"));
    for (const [spec, item] of [
      ["x.asar", "node_modules/x.asar"],
      ["stored", "packages/st.asar"],
    ] as const)
      expect(await problems(spec)).toEqual([asarRefusal(item)]);
  });

  it("is not called outside for a link in a circle", async () => {
    const at = join(proj, "node_modules", "circle");
    link(at, at);
    expect(await problems("circle")).toEqual([
      "The link to \"circle\" doesn't lead to a place inside the project folder. Keep its files in the project's node_modules folder",
    ]);
  });

  // in a process of its own: an endless loop there would hold this one, and its time limit, too
  it.each([
    ["/", "posix"],
    ["Z:\\", "win32"],
    ["\\\\host\\share\\", "win32"],
  ])("gives its problem when the project is the root %s", async (root, rules) => {
    const out = join(base, `root-${rules}.cjs`);
    const main = fileURLToPath(new URL("../../src/main", import.meta.url));
    // a disk where every path is real, nothing is a link and one component file is listed
    const disk = `const gone = () => Promise.reject(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
      module.exports = { ...require("node:fs/promises"), realpath: async (p) => p, readdir: async () => [{ name: "a.ts", isFile: () => true }], readlink: gone };`;
    const stand: Record<string, string> = {
      "node:path": `module.exports = require("node:path").${rules};`,
      "node:fs/promises": disk,
      electron: "module.exports = {};",
    };
    await bundle({
      stdin: {
        contents: `import { bundleComponents } from "./bundle-components.js";
          import { chooseBundler } from "./bundler/index.js";
          const error = { text: 'Could not resolve "gone"', pluginName: "", location: null };
          chooseBundler({ build: async () => ({ code: null, inputs: [], errors: [error], reads: [], refused: [], asar: [], unsure: [] }) });
          bundleComponents(process.argv[2]).then((r) => console.log(JSON.stringify(r.problems.map((p) => p.message))));`,
        resolveDir: main,
      },
      bundle: true,
      platform: "node",
      format: "cjs",
      logLevel: "error",
      define: { "import.meta.url": JSON.stringify(import.meta.url) },
      outfile: out,
      plugins: [
        {
          name: "stand-ins",
          setup(b) {
            b.onResolve({ filter: /^(node:path|node:fs\/promises|electron)$/ }, (a) =>
              a.namespace === "stand-in"
                ? { path: a.path, external: true }
                : { path: a.path, namespace: "stand-in" },
            );
            b.onLoad({ filter: /.*/, namespace: "stand-in" }, (a) => ({
              contents: stand[a.path] as string,
            }));
          },
        },
      ],
    });
    const run = spawnSync(process.execPath, [out, root], { encoding: "utf8", timeout: 10_000 });
    expect(run.error).toBeUndefined();
    expect(run.stderr).toBe("");
    expect(JSON.parse(run.stdout)).toEqual([
      'Could not resolve "gone" from the project folder. Install it in the project\'s node_modules folder',
    ]);
  });
});

describe("the bundler and special files", () => {
  it.skipIf(process.platform === "win32")("treats a FIFO in a package as missing", async () => {
    const pkg = join(proj, "node_modules", "fifo-pkg");
    mkdirSync(pkg, { recursive: true });
    execFileSync("mkfifo", [join(pkg, "index.js")]);
    try {
      const out = await build('import "fifo-pkg";');
      expect(out.code).toBeNull();
      expect(out.errors.map((m) => m.text)).toEqual(['Could not resolve "fifo-pkg"']);
    } finally {
      rmSync(pkg, { recursive: true, force: true });
    }
  });
});

describe("the bundler's recovery", () => {
  it("gives the next build a new bundler when one breaks esbuild's runtime", async () => {
    // nesting deep enough to overflow the worker's stack inside esbuild
    write(
      join(proj, "deep.js"),
      `export default ${"[".repeat(1_000_000)}${"]".repeat(1_000_000)};`,
    );
    try {
      await build('import d from "./deep.js"; console.log(d);').catch(() => undefined);
      const out = await build('import { tool } from "@lib/tool"; console.log(tool);');
      expect(out.errors).toEqual([]);
      expect(out.code).toContain("TOOL");
    } finally {
      rmSync(join(proj, "deep.js"));
    }
  });
});

describe("the bundler's speed", () => {
  // generous budgets, so a slow runner doesn't fail them: a regression is many times slower

  it("builds the example within budget, cold and warm", async () => {
    // timing-budget: a generous ceiling many times today's time, against a gross regression
    let t = performance.now();
    expect((await bundleComponents(EXAMPLE_SOURCE)).code).not.toBeNull();
    // timing-budget: the first build starts the bundler, a ceiling many times today's
    expect(performance.now() - t).toBeLessThan(15_000);
    const warm: number[] = [];
    for (let i = 0; i < 5; i++) {
      // timing-budget: a warm build, measured to compare with a generous ceiling
      t = performance.now();
      await bundleComponents(EXAMPLE_SOURCE);
      // timing-budget: a warm build, measured to compare with a generous ceiling
      warm.push(performance.now() - t);
    }
    expect(warm.sort((a, b) => a - b)[2]).toBeLessThan(2_000);
  });
});
