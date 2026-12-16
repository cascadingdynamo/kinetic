import { readdir, readFile, realpath } from "node:fs/promises";
import { builtinModules } from "node:module";
import { join, relative, sep } from "node:path";
import { componentHints, type Problem } from "@kinetic/project";
import type { Message, Plugin } from "esbuild";
import { isComponentEntry } from "../shared/code-files.js";
import { codeLineHash } from "../shared/code-line-hash.js";
import { pointEsbuildAtBundledBinary } from "./esbuild-binary.js";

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

/** Between the components' imports: says which file loads next, or that they are all past, so one
    whose own code never ends can be named (`host/host.ts`). */
const LOADING = "kinetic:loading/";

function inside(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel);
}

function componentsPlugin(projectDir: string, dependencies: string): Plugin {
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
        const bare =
          !spec.startsWith(".") && !spec.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(spec);
        const r = await b.resolve(spec, {
          kind: args.kind,
          importer: args.importer,
          resolveDir: args.resolveDir,
          pluginData: "inner",
        });
        if (r.errors.length > 0) return { errors: r.errors, warnings: r.warnings };
        const real = await realpath(r.path).catch(() => r.path);
        if (bare) {
          // Bare imports resolve only from the project's own node_modules, never the app's.
          if (!inside(dependencies, real)) {
            return { errors: [{ text: `Could not resolve "${spec}" from the project folder` }] };
          }
        } else if (
          !inside(projectDir, real) &&
          !(inside(dependencies, args.importer) && inside(dependencies, real))
        ) {
          return { errors: [{ text: `'${spec}' is outside the project folder` }] };
        }
        return { path: r.path };
      });
      b.onLoad({ filter: /.*/, namespace: VIRTUAL_NS }, ({ path }) => {
        if (!path.startsWith(LOADING)) return { contents: VIRTUAL_SOURCE, loader: "js" };
        const file = path.slice(LOADING.length);
        const said = file === "" ? "" : JSON.stringify(`components/${file}`);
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
  let files: string[];
  try {
    const entries = await readdir(join(dir, "components"), { withFileTypes: true });
    files = entries
      .filter((e) => e.isFile() && isComponentEntry(`components/${e.name}`))
      .map((e) => e.name)
      .sort();
  } catch {
    files = [];
  }
  const imports = [
    ...files.map(
      (f, i) =>
        `import ${JSON.stringify(LOADING + f)};\nimport d${i} from ${JSON.stringify(join(dir, "components", f))};`,
    ),
    `import ${JSON.stringify(LOADING)};`,
  ].join("\n");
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
      plugins: [
        componentsPlugin(
          dir,
          join(dependencyRoot ? await realpath(dependencyRoot) : dir, "node_modules"),
        ),
      ],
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
