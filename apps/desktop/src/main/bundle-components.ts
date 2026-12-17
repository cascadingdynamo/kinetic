import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { builtinModules } from "node:module";
import { dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import { componentHints, type Problem } from "@kinetic/project";
import type { Message, Plugin } from "esbuild";
import { isComponentEntry } from "../shared/code-files.js";
import { codeLineHash } from "../shared/code-line-hash.js";
import { pointEsbuildAtBundledBinary } from "./esbuild-binary.js";
import { isInside } from "./library.js";
import { readlinkOnce, wayOut } from "./way-out.js";

const BLOCKED = new Set<string>([...builtinModules, "electron"]);

/** `node:*`, every Node built-in (and its subpaths, like `fs/promises`) and `electron`. */
function isBlocked(spec: string): boolean {
  if (spec.startsWith("node:")) return true;
  if (BLOCKED.has(spec)) return true;
  const root = spec.split("/")[0] ?? spec;
  return BLOCKED.has(root) && !root.startsWith("@");
}

const KINETIC = "kinetic";
const VIRTUAL_NS = "kinetic-virtual";
const VIRTUAL_SOURCE =
  "export const { defineComponent, p, ease, EASING_NAMES } = globalThis.__KINETIC__;";

/** Before each component's import: says which file loads next, so one whose own code never ends can
    be named (`host/host.ts`). */
const LOADING = "kinetic:loading/";

/** The endings esbuild adds to an import, in its order, and those it takes for a script's own. */
const ENDINGS = [".tsx", ".ts", ".jsx", ".js", ".css", ".json"];
const INSTEAD: Record<string, string[]> = {
  ".js": [".ts", ".tsx"],
  ".jsx": [".ts", ".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};

/** The files esbuild looks for when `spec` means `target`, in its order. */
function candidates(target: string, spec: string): string[] {
  const inFolder = ENDINGS.map((e) => join(target, `index${e}`));
  if (/(^|[\\/])\.{0,2}$/.test(spec)) return inFolder;
  const ending = extname(target);
  const instead = (INSTEAD[ending] ?? []).map((e) => target.slice(0, -ending.length) + e);
  return [target, ...ENDINGS.map((e) => target + e), ...instead, ...inFolder];
}

/**
 * Whether an import leads outside, asked before esbuild looks for it: esbuild follows every link.
 * `also` is the project's folder as it was given.
 * shortcut: what a package.json ("main") or a tsconfig.json ("extends", "paths") names is esbuild's
 * to follow, and is refused only afterwards; knowing it first would take a resolver of our own.
 */
function outsideCheck(projectDir: string, dependencyRoot: string, also: string) {
  const readlink = readlinkOnce();
  const there = (p: string) => stat(p).catch(() => null);
  const leads = async (root: string, files: string[]) => {
    for (const file of files) {
      const out = await wayOut(root, file, root === projectDir ? { readlink, also } : { readlink });
      // links that never end lead nowhere: no file for esbuild either
      if (out === file && isInside(root, file)) continue;
      if (out !== null) return true;
      if ((await there(file))?.isFile()) return false;
    }
    return false;
  };
  return {
    file: (spec: string, from: string, root: string) => {
      const target = resolve(from, spec);
      return leads(root, candidates(target, target === root ? "." : spec));
    },
    package: async (spec: string, from: string) => {
      const name = spec
        .split("/")
        .slice(0, spec.startsWith("@") ? 2 : 1)
        .join("/");
      // from the importing file's folder up, as esbuild goes, to the first that has the package
      for (let at = from; at === dependencyRoot || isInside(dependencyRoot, at); at = dirname(at)) {
        const folder = join(at, "node_modules");
        if (await leads(dependencyRoot, candidates(join(folder, spec), spec))) return true;
        if (at === dependencyRoot || (await there(join(folder, name)))) return false;
      }
      return false;
    },
  };
}

function componentsPlugin(projectDir: string, dependencyRoot: string, also: string): Plugin {
  const dependencies = join(dependencyRoot, "node_modules");
  const outside = outsideCheck(projectDir, dependencyRoot, also);
  return {
    name: "kinetic-components",
    setup(b) {
      b.onResolve({ filter: /.*/ }, async (args) => {
        if (args.pluginData === "inner") return undefined;
        if (args.kind === "entry-point") return undefined;
        const spec = args.path;
        if (spec === KINETIC) return { path: KINETIC, namespace: VIRTUAL_NS };
        if (spec.startsWith(LOADING)) return { path: spec, namespace: VIRTUAL_NS };
        if (isBlocked(spec))
          return { errors: [{ text: `'${spec}' is not available to components` }] };
        const bare = !spec.startsWith(".") && !isAbsolute(spec) && !/^[A-Za-z]:[\\/]/.test(spec);
        const refusal = bare
          ? `Could not resolve "${spec}" from the project folder`
          : `'${spec}' is outside the project folder`;
        const byPackage = isInside(dependencies, args.importer);
        if (
          await (bare
            ? outside.package(spec, args.resolveDir)
            : outside.file(spec, args.resolveDir, byPackage ? dependencyRoot : projectDir))
        )
          return { errors: [{ text: refusal }] };
        const r = await b.resolve(spec, {
          kind: args.kind,
          importer: args.importer,
          resolveDir: args.resolveDir,
          pluginData: "inner",
        });
        if (r.errors.length > 0) return { errors: r.errors, warnings: r.warnings };
        const real = await realpath(r.path).catch(() => r.path);
        // Bare imports resolve only from the project's own node_modules, never the app's.
        const own = bare
          ? isInside(dependencies, real)
          : isInside(projectDir, real) || (byPackage && isInside(dependencies, real));
        return own ? { path: r.path } : { errors: [{ text: refusal }] };
      });
      b.onLoad({ filter: /.*/, namespace: VIRTUAL_NS }, ({ path }) => {
        if (!path.startsWith(LOADING)) return { contents: VIRTUAL_SOURCE, loader: "js" };
        const file = path.slice(LOADING.length);
        const said = JSON.stringify(`components/${file}`);
        return { contents: `globalThis.__KINETIC__?.loading?.(${said});`, loader: "js" };
      });
    },
  };
}

function toProblem(m: Message, fallbackFile: string | undefined): Problem {
  const loc = m.location;
  const problem: Problem = {
    severity: "error",
    code: "component-build",
    message: m.text,
    path: [],
  };
  const file = loc && loc.file !== "<stdin>" ? loc.file : fallbackFile;
  if (file !== undefined) problem.file = file.split(sep).join("/");
  if (loc && loc.file !== "<stdin>") {
    problem.line = loc.line;
    problem.column = loc.column + 1;
    problem.lineHash = codeLineHash(loc.lineText);
  }
  return problem;
}

/** The "make it a prop" suggestions of each component file (asked only after a clean build: a
    file that doesn't build has its build error to fix first). A file gone since the build has none. */
async function hints(dir: string, files: string[]): Promise<Problem[]> {
  const out: Problem[] = [];
  for (const f of files) {
    const text = await readFile(join(dir, "components", f), "utf8").catch(() => null);
    if (text !== null) out.push(...componentHints(text, `components/${f}`));
  }
  return out;
}

export async function bundleComponents(
  projectDir: string,
  dependencyRoot?: string,
): Promise<{ code: string | null; problems: Problem[] }> {
  const dir = await realpath(projectDir);
  const also = resolve(projectDir);
  const components = join(dir, "components");
  const out = await wayOut(dir, components, { also });
  if (out !== null && out !== components) {
    const message = "The components folder is a link that leads outside the project folder";
    return {
      code: null,
      problems: [{ severity: "error", code: "component-build", message, path: [] }],
    };
  }
  let files: string[];
  try {
    const entries = await readdir(components, { withFileTypes: true });
    files = entries
      .filter((e) => e.isFile() && isComponentEntry(`components/${e.name}`))
      .map((e) => e.name)
      .sort();
  } catch {
    files = [];
  }
  const imports = files
    .map(
      (f, i) =>
        `import ${JSON.stringify(LOADING + f)};\nimport d${i} from ${JSON.stringify(join(dir, "components", f))};`,
    )
    .join("\n");
  // `files[i]` names the file of `default[i]`, so load problems can point at the right file.
  const contents = `${imports}\nexport default [${files.map((_, i) => `d${i}`).join(", ")}];\nexport const files = ${JSON.stringify(files.map((f) => `components/${f}`))};\n`;

  // esbuild reads ESBUILD_BINARY_PATH once, when it is first loaded, so set it first and load
  // esbuild lazily (a top-level import would run before this and the setting would be ignored).
  pointEsbuildAtBundledBinary();
  const { build } = await import("esbuild");
  try {
    const result = await build({
      stdin: { contents, resolveDir: dir, sourcefile: "<stdin>", loader: "js" },
      absWorkingDir: dir,
      platform: "browser",
      format: "esm",
      bundle: true,
      sourcemap: "inline",
      write: false,
      logLevel: "silent",
      plugins: [componentsPlugin(dir, dependencyRoot ? await realpath(dependencyRoot) : dir, also)],
    });
    const out = result.outputFiles?.[0]?.text;
    return { code: out ?? null, problems: await hints(dir, files) };
  } catch (e) {
    const errors = (e as { errors?: Message[] }).errors;
    if (!errors) throw e;
    const problems = errors.map((m) => {
      // A missing default export is reported at the generated entry; name the file instead.
      const missing = /No matching export in "([^"]+)" for import "default"/.exec(m.text);
      if (missing?.[1]) {
        const file = missing[1];
        return {
          severity: "error",
          code: "component-build",
          message: `${file} has no default export (expected export default defineComponent(...))`,
          path: [],
          file: file.split(sep).join("/"),
        } satisfies Problem;
      }
      return toProblem(m, undefined);
    });
    return { code: null, problems };
  }
}
