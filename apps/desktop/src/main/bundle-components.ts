import { readdir, readFile, realpath } from "node:fs/promises";
import { builtinModules } from "node:module";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { quoted, type Sentence, say } from "@kinetic/engine";
import { componentHints, type Problem } from "@kinetic/project";
import type { Loader, Message, Plugin, PluginBuild } from "esbuild";
import { isComponentEntry } from "../shared/code-files.js";
import { codeLineHash } from "../shared/code-line-hash.js";
import { parseJsonText } from "./atomic-file.js";
import { readPlainFile } from "./bounded-file.js";
import { pointEsbuildAtBundledBinary } from "./esbuild-binary.js";
import { isInside } from "./library.js";
import { AsarPathError, isAbsent, LinkReadError, readlinkOnce, wayOut } from "./way-out.js";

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

/** The sentences of Kinetic's own build errors, by the detail each rides along with (esbuild hands
    a plugin's detail back as it was given). */
const ownSentences = new WeakMap<object, Sentence>();
const ownError = (why: Sentence) => {
  const detail = {};
  ownSentences.set(detail, why);
  return { text: why, detail };
};
/** A build error of Kinetic's own. */
const refused = (why: Sentence) => ({ errors: [ownError(why)] });

/** What esbuild may add to an import's name. */
const ENDING = /^(\.[\w-]+)*\.([cm]?[jt]s|[jt]sx|css|json)$/;
/** What esbuild reads in every folder it comes by. */
const SETTINGS = /^((package|tsconfig|jsconfig)\.json|node_modules|\.pnp\.(c?js|data\.json))$/;
/** One spelling for names a disk or esbuild may hold to be one: each letter lowered by itself to one
    letter, as esbuild does ("Σ" at the end of a word, "İ"), and only then accents in one form: some
    letters have a joined form only when small. */
const folded = (name: string) =>
  Array.from(name, (c) => Array.from(c.toLowerCase())[0])
    .join("")
    .normalize("NFC");
const CONFIG_MIB = 1;

/** Read keys only. A TS config can have comments, escaped keys and trailing commas. */
function compilerRedirect(text: string): string | undefined {
  const tokens = /"(?:[^"\\]|\\.)*"|\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|:/g;
  let previous = "";
  for (const [part] of text.matchAll(tokens)) {
    if (part.startsWith("/")) continue;
    if (part === ":" && previous.startsWith('"')) {
      const key: string = JSON.parse(previous);
      if (key === "extends" || key === "paths" || key === "baseUrl") return key;
    }
    previous = part;
  }
  return undefined;
}

/** The first key held twice by an object in which `text` (valid JSON) names places. JSON.parse keeps
    the last of them, esbuild mostly takes the first. */
function repeatedKey(text: string): string | undefined {
  const open: Set<string>[] = [];
  let field = "";
  for (const [part, name] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:|"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (part === "{") open.push(new Set());
    else if (part === "}") open.pop();
    else if (name !== undefined) {
      const key: string = JSON.parse(name);
      if (open.length === 1) field = key;
      if (!/^(main|module|browser|exports|imports)$/.test(field)) continue;
      const keys = open.at(-1);
      if (keys?.has(key)) return key;
      keys?.add(key);
    }
  }
  return undefined;
}

/** An import by name, not by path. */
const isBare = (spec: string) =>
  !/^\.{1,2}(\/|$)/.test(spec) && !isAbsolute(spec) && !/^[A-Za-z]:[\\/]/.test(spec);
/** "pkg" of "pkg/lib", "@own/pkg" of "@own/pkg/lib". */
const packageOf = (spec: string) =>
  spec
    .split("/")
    .slice(0, spec.startsWith("@") ? 2 : 1)
    .join("/");

/** A place a package.json names. `key`: only for the imports that this key of `exports` or
    `imports` stands for. `named`: it may be a package's name too. */
interface Target {
  to: string;
  key?: string;
  named?: boolean;
}

/** Every place in a value of `exports` or `imports`, whatever its condition. */
function placesIn(value: unknown): string[] {
  const all = [value];
  for (const one of all)
    if (one && typeof one === "object") for (const inner of Object.values(one)) all.push(inner);
  return all.filter((one) => typeof one === "string");
}

/** Where `target` leads for the import `spec`; null when it isn't about that import. */
function placeFor({ to, key }: Target, spec: string | undefined): string | null {
  if (key === undefined) return to;
  if (spec === undefined || !isBare(spec)) return null;
  const asked = key.startsWith("#") ? spec : `.${spec.slice(packageOf(spec).length)}`;
  let place = to;
  if (key !== asked) {
    // "./a/*.js", or the older "./a/"
    const [start = "", end = ""] = key.split("*");
    if (!key.includes("*") && !key.endsWith("/")) return null;
    if (!asked.startsWith(start) || !asked.endsWith(end)) return null;
    const rest = asked.slice(start.length, asked.length - end.length);
    place = key.includes("*") ? to.replaceAll("*", () => rest) : to + rest;
  }
  if (isBare(place)) return place;
  try {
    return decodeURIComponent(place); // as esbuild does
  } catch {
    return place;
  }
}

/** Only read configuration whose location has already passed the link check. */
async function configTargets(path: string, file: string): Promise<Target[] | Sentence> {
  const name = folded(basename(file));
  if (name.startsWith(".pnp."))
    return say`Use a project node_modules folder instead of ${quoted(file)}`;
  try {
    // esbuild ignores compiler settings inside dependencies.
    if (name !== "package.json" && file.split("/").includes("node_modules")) return [];
    const bytes = await readPlainFile(path, CONFIG_MIB * 1024 * 1024);
    if (name !== "package.json") {
      const key = compilerRedirect(bytes.toString("utf8"));
      if (key) return say`Remove ${quoted(key)} from ${quoted(file)} and use relative imports`;
      return [];
    }
    const pkg = parseJsonText(bytes);
    if (!pkg || typeof pkg !== "object") return [];
    const twice = repeatedKey(bytes.toString("utf8"));
    if (twice !== undefined) return say`Remove the repeated ${quoted(twice)} from ${quoted(file)}`;
    const targets: Target[] = [];
    for (const [field, value] of Object.entries(pkg)) {
      const map: object | null = value && typeof value === "object" ? value : null;
      if (field === "main" || field === "module" || field === "browser") {
        if (typeof value === "string") targets.push({ to: value });
        else if (field === "browser" && map)
          for (const to of Object.values(map))
            if (typeof to === "string") targets.push({ to, named: isBare(to) });
      } else if (field === "exports" || field === "imports") {
        const keyed = map && Object.keys(map).some((key) => /^[.#]/.test(key));
        for (const [key, places] of keyed ? Object.entries(map) : [[".", value] as const])
          for (const to of placesIn(places))
            targets.push({ to, key, named: field === "imports" && isBare(to) });
      }
    }
    return targets;
  } catch {
    return say`Could not check ${quoted(file)}. Use a readable JSON file of at most ${CONFIG_MIB} MiB`;
  }
}

/**
 * Says why an import may not be looked for, before esbuild does: it follows every link. Which file
 * esbuild would take isn't worked out: a link outside under any name it could try is refused.
 * `also` is the project's folder as it was given.
 */
function outsideCheck(projectDir: string, dependencyRoot: string, also: string) {
  const readlink = readlinkOnce();
  const once = <T>(work: (path: string) => Promise<T>) => {
    const known = new Map<string, Promise<T>>();
    return (path: string) => {
      const answer = known.get(path) ?? work(path);
      known.set(path, answer);
      return answer;
    };
  };
  /** For a `catch`: `none` when nothing is at `path`. What the disk can't tell is refused. */
  const ifAbsent =
    <T>(path: string, none: T) =>
    (e: unknown): T => {
      if (isAbsent(e)) return none;
      throw new LinkReadError(relative(projectDir, path).split(sep).join("/"), e);
    };
  const real = once((path) => realpath(path).catch(ifAbsent(path, null)));
  const entries = once((folder) =>
    readdir(folder, { withFileTypes: true }).catch(ifAbsent(folder, [])),
  );
  const linksIn = once(async (folder) =>
    (await entries(folder)).filter((e) => e.isSymbolicLink()).map((e) => e.name),
  );
  const leaves = async (root: string, path: string) =>
    (await wayOut(root, path, root === projectDir ? { readlink, also } : { readlink })) !== null;
  const targets = once(async (path) => {
    const root = isInside(dependencyRoot, path) ? dependencyRoot : projectDir;
    const file = relative(root, path).split(sep).join("/");
    return configTargets((await real(path)) ?? path, file);
  });

  /** Follow the configuration esbuild reads from `folder` up to the project, for the import
      `spec` if there is one yet. An entry can point back to its own package, so share one set of
      visited folders per check. */
  const settings = async (
    folder: string,
    spec?: string,
    seen = new Set<string>(),
  ): Promise<Sentence | null> => {
    const root = isInside(dependencyRoot, folder) ? dependencyRoot : projectDir;
    for (let at = folder; at === root || isInside(root, at); at = dirname(at)) {
      const visit = JSON.stringify([at, spec]);
      if (seen.has(visit)) break;
      seen.add(visit);
      for (const entry of await entries(at)) {
        const name = folded(entry.name);
        if (!SETTINGS.test(name)) continue;
        const path = join(at, entry.name);
        const file = relative(root, path).split(sep).join("/");
        if (entry.isSymbolicLink() && (await leaves(root, path)))
          return say`${quoted(file)} is a link that leads outside the project folder`;
        if (name === "node_modules") continue;
        const paths = await targets(path);
        if (typeof paths === "string") return paths;
        for (const target of paths) {
          const to = placeFor(target, spec);
          if (to === null) continue;
          // esbuild doesn't follow it, and "#a/*": "#a/x/*" has no end
          if (target.named && target.key !== undefined && to.startsWith("#"))
            return say`${quoted(file)} leads ${quoted(spec ?? "")} to another name with "#". Use a path or a package there`;
          const refusal = say`${quoted(file)} points outside the project folder`;
          const why =
            (await check(root, resolve(at, to), refusal, spec, seen)) ??
            (target.named && spec !== undefined ? await byName(to, at, refusal, seen) : null);
          if (why) return why;
        }
      }
      if (at === root) break;
    }
    return null;
  };

  /** `refusal` when `target`, or a file esbuild could take for it, leads outside. */
  const check = async (
    root: string,
    target: string,
    refusal: Sentence,
    spec: string | undefined,
    seen = new Set<string>(),
  ): Promise<Sentence | null> => {
    if (target !== root && (await leaves(root, target))) return refusal;
    const name = folded(basename(target));
    const stems = [name, name.replace(/\.[cm]?jsx?$/, "")];
    const named = (n: string) =>
      stems.some((stem) => n === stem || (n.startsWith(stem) && ENDING.test(n.slice(stem.length))));
    const beside = dirname(target);
    const index = (n: string) => n.startsWith("index") && ENDING.test(n.slice("index".length));
    const paths = target === root ? [target] : [beside, target];
    for (const folder of [...paths]) {
      const wanted = folder === target ? index : named;
      for (const link of await linksIn(folder)) {
        if (!wanted(folded(link))) continue;
        const path = join(folder, link);
        if (await leaves(root, path)) return refusal;
        paths.push(path);
      }
    }
    // also above the places that links inside lead to: esbuild reads an entry from the link's place
    for (const path of paths) {
      for (const folder of new Set([path, (await real(path)) ?? path])) {
        const why = await settings(folder, spec, seen);
        if (why) return why;
      }
    }
    return null;
  };

  /** A package, in every folder from the importing file's up in which esbuild may look. */
  const byName = async (
    spec: string,
    from: string,
    refusal: Sentence,
    seen = new Set<string>(),
  ): Promise<Sentence | null> => {
    // the importing file's own package may stand for the name too
    const why = await settings(from, spec, seen);
    if (why) return why;
    for (let at = from; at === dependencyRoot || isInside(dependencyRoot, at); at = dirname(at)) {
      for (const path of new Set([packageOf(spec), spec])) {
        const why = await check(
          dependencyRoot,
          join(at, "node_modules", path),
          refusal,
          spec,
          seen,
        );
        if (why) return why;
      }
      if (at === dependencyRoot) break;
    }
    return null;
  };

  return {
    settings,
    file: check,
    package: byName,
    /** Why `pattern` ("../lib/**" + "/*.ts") is refused: it leads outside, or a link in its folder. */
    pattern: async (root: string, from: string, pattern: string) => {
      const folders = [resolve(from, pattern.replace(/[^/\\]*\*.*$/s, "."))];
      const seen = new Set<string>();
      const refusal = say`${quoted(pattern)} is outside the project folder, or a link in there leads outside`;
      const [start = root] = folders;
      if (start !== root && (await leaves(root, start))) return refusal;
      // esbuild looks a name up without case, so it may take another one than the disk does
      for (let at = start; at !== root && isInside(root, at); at = dirname(at)) {
        const name = basename(at);
        const same = (await entries(dirname(at)))
          .map((e) => e.name)
          .filter((n) => folded(n) === folded(name));
        const other = same.find((n) => n !== name) ?? name;
        const twin = join(dirname(at), other);
        // one name in another spelling is fine when the disk takes both for the same place
        if (
          same.length > 1 ||
          (await leaves(root, twin)) ||
          (await real(twin)) !== (await real(at))
        )
          return say`${quoted(pattern)} is unclear: ${quoted(name)} and ${quoted(other)} differ only in case. Rename one`;
      }
      for (const at of folders) {
        if (at !== root && (await leaves(root, at))) return refusal;
        const folder = await real(at);
        if (folder === null || seen.has(folder)) continue;
        seen.add(folder);
        const why = await settings(folder, pattern);
        if (why) return why;
        for (const e of await entries(at)) {
          if (!e.isDirectory() && !e.isSymbolicLink()) continue;
          // maybe not its real name (`traceLinks`), and esbuild goes in by the real one
          if (e.name.includes("\u{fffd}")) return refusal;
          folders.push(join(at, e.name));
        }
      }
      return null;
    },
  };
}

/** The refusal of a check that met a name Electron takes for an archive, or something it can't tell
    to be a link or not (`wayOut`). */
function asarWhy(e: unknown): Sentence {
  if (e instanceof AsarPathError || e instanceof LinkReadError) return e.why;
  throw e;
}

/** The files esbuild reads as code, by their ending: one without any too. */
const CODE: Record<string, Loader> = {
  "": "js",
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
};
const DATA = [".json", ".txt"];

/** Only the opening build has a consumer for the exact input bytes. */
export interface OpeningSources {
  readonly maxBytes: number;
  listed(names: readonly string[]): void;
  read(file: string, bytes: Buffer | null): void;
}

/** Code that may hold an import with a pattern: an `import(` or `require` of more than one plain
    string, or an escape, which may spell either. */
const MAY_HOLD_PATTERN =
  /\\[ux]|\brequire\b(?!\s*\(\s*(["'])[^"'\\\n]*\1\s*\))|\bimport\s*(?:[/.]|\(\s*(?!(["'])[^"'\\\n]*\2\s*\)))/;

/**
 * The imports of `code` that esbuild makes a pattern of (`import("./" + name)`), which no plugin
 * hears of. esbuild says them itself, from a folder that isn't there and is deeper than any `..` in
 * the code can climb, so it finds nothing to look at.
 */
async function patternsIn(build: PluginBuild, code: string, loader: Loader): Promise<Message[]> {
  if (!MAY_HOLD_PATTERN.test(code)) return [];
  const ups = (code.match(/[.\\]/g)?.length ?? 0) / 2 + 1;
  const { errors, warnings } = await build.esbuild
    .build({
      stdin: {
        contents: code,
        loader,
        resolveDir: join(parse(process.cwd()).root, "kinetic-nowhere", "x/".repeat(ups)),
      },
      external: ["*"],
      bundle: true,
      write: false,
      logLevel: "silent",
    })
    .catch((e: { errors?: Message[]; warnings?: Message[] }) => e);
  return [...(errors ?? []), ...(warnings ?? [])].filter((m) =>
    /^(Could not resolve|The glob pattern) [\w.]+\(/.test(m.text),
  );
}

/** A last, empty source map comment: the one esbuild follows. It would read the files that a map
    names, wherever they are. What the file itself says stays as it is, strings and lines too. */
const NO_MAP =
  '//# sourceMappingURL=data:application/json,{"version":3,"sources":[],"mappings":""}';
/** On the last line, so that an error at the end keeps its line, unless a comment may hold it. */
const withoutMap = (code: string) =>
  (/\/\/|<!--|-->|#!/.test(code.slice(code.lastIndexOf("\n") + 1)) ? "\n" : " ") + NO_MAP;

function componentsPlugin(
  projectDir: string,
  dependencyRoot: string,
  outside: ReturnType<typeof outsideCheck>,
  opening?: OpeningSources,
): Plugin {
  const dependencies = join(dependencyRoot, "node_modules");
  return {
    name: "kinetic-components",
    setup(b) {
      b.onResolve({ filter: /.*/ }, async (args) => {
        if (args.pluginData === "inner") return undefined;
        if (args.kind === "entry-point") return undefined;
        const spec = args.path;
        if (spec === KINETIC) return { path: KINETIC, namespace: VIRTUAL_NS };
        if (spec.startsWith(LOADING)) return { path: spec, namespace: VIRTUAL_NS };
        if (isBlocked(spec)) return refused(say`${quoted(spec)} is not available to components`);
        const bare = isBare(spec);
        const refusal = bare
          ? say`Could not resolve ${quoted(spec)} from the project folder`
          : say`${quoted(spec)} is outside the project folder`;
        const byPackage = isInside(dependencies, args.importer);
        const root = byPackage ? dependencyRoot : projectDir;
        let why: Sentence | null = null;
        // a whole name may hold a "?" or a "#", but esbuild also leaves out what follows one
        for (const path of new Set([spec, spec.replace(/(?<=.)[?#].*$/s, "")]))
          why ??= await (bare
            ? outside.package(path, args.resolveDir, refusal)
            : outside.file(root, resolve(args.resolveDir, path), refusal, path)
          ).catch(asarWhy);
        if (why) return refused(why);
        const r = await b.resolve(spec, {
          kind: args.kind,
          importer: args.importer,
          resolveDir: args.resolveDir,
          pluginData: "inner",
        });
        if (r.errors.length > 0) return { errors: r.errors, warnings: r.warnings };
        const real = await realpath(r.path).catch((e) => (isAbsent(e) ? r.path : null));
        // Bare imports resolve only from the project's own node_modules, never the app's.
        const own =
          real !== null &&
          (bare
            ? isInside(dependencies, real)
            : isInside(projectDir, real) || (byPackage && isInside(dependencies, real)));
        return own ? { path: r.path } : refused(refusal);
      });
      b.onLoad({ filter: /.*/, namespace: "file" }, async (args) => {
        // no code: esbuild follows nothing in it
        const { type } = args.with;
        if (type !== undefined && type !== "text" && type !== "bytes" && type !== "json")
          return refused(say`Importing with a type attribute of ${quoted(type)} is not supported`);
        const ending = /\.[^.]*$/.exec(basename(args.path))?.[0] ?? "";
        const file = relative(projectDir, args.path).split(sep).join("/");
        // Data imports normally go straight to esbuild. During an open the copier
        // needs the same bytes, including text imported from a nested folder.
        if (type !== undefined || DATA.includes(ending)) {
          if (!opening || !file.startsWith("components/")) return undefined;
          // Never make a large or special file a new unbounded read in main.
          const contents = await readPlainFile(args.path, opening.maxBytes).catch(() => null);
          opening.read(file, contents);
          if (!contents) return undefined; // leave the original loader in charge
          return { contents, loader: type === "bytes" ? "binary" : (type ?? "default") };
        }
        const loader = Object.hasOwn(CODE, ending) ? CODE[ending] : undefined;
        if (loader === undefined) {
          return refused(
            ending === ".css"
              ? say`${quoted(file)} is a style sheet, which a component can only import as text: with { type: "text" }`
              : say`No loader is configured for ${quoted(ending)} files: ${quoted(file)}`,
          );
        }
        const bytes = await readFile(args.path).catch(() => null);
        if (bytes === null) return undefined; // esbuild says why
        opening?.read(file, bytes);
        const text = bytes.toString("utf8");
        const errors = [];
        for (const m of await patternsIn(b, text, loader)) {
          const pattern = /"((?:\\.|[^"\\])*)"/.exec(m.text)?.[1]?.replaceAll("\\\\", "\\") ?? "..";
          const root = isInside(dependencies, args.path) ? dependencyRoot : projectDir;
          const why = await outside.pattern(root, dirname(args.path), pattern).catch(asarWhy);
          if (why) errors.push({ ...ownError(why), location: { ...m.location, file } });
        }
        const contents = text.includes("sourceMappingURL")
          ? Buffer.concat([bytes, Buffer.from(withoutMap(text))])
          : bytes;
        return { contents, loader: "default", errors };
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

/** A build message in Kinetic's words: the plugin's own sentence, else esbuild's text, which holds
    the project's names and code, quoted. */
const sentenceOf = (m: Message): Sentence =>
  (m.pluginName === "kinetic-components" && ownSentences.get(Object(m.detail))) ||
  say`${quoted(m.text)}`;

function toProblem(m: Message, fallbackFile: string | undefined): Problem {
  const loc = m.location;
  const problem: Problem = {
    severity: "error",
    code: "component-build",
    message: sentenceOf(m),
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

/** A code file of the components folder, as the build names it (from the project folder), not one of
    a package in it. */
const PROJECT_CODE = /^components\/(?!(?:.*\/)?node_modules\/).*\.[cm]?[jt]sx?$/;

/** The "make it a prop" suggestion of each of the project's own code files in the build, so a value
    counts the same in a file the components share (asked only after a clean build: a file that
    doesn't build has its build error to fix first). A file gone since the build has none. */
async function hints(dir: string, files: string[]): Promise<Problem[]> {
  const out: Problem[] = [];
  for (const f of files) {
    const text = await readFile(join(dir, f), "utf8").catch(() => null);
    if (text !== null) out.push(...componentHints(text, f));
  }
  return out;
}

interface ComponentBundle {
  code: string | null;
  files: string[];
  problems: Problem[];
}

export async function bundleComponents(
  projectDir: string,
  dependencyRoot?: string,
  opening?: OpeningSources,
): Promise<ComponentBundle> {
  const dir = await realpath(projectDir);
  const also = resolve(projectDir);
  const components = join(dir, "components");
  const refusedBundle = (message: Sentence): ComponentBundle => ({
    code: null,
    files: [],
    problems: [{ severity: "error", code: "component-build", message, path: [] }],
  });
  let out: string | null;
  try {
    out = await wayOut(dir, components, { also });
  } catch (e) {
    return refusedBundle(asarWhy(e));
  }
  if (out !== null)
    return refusedBundle(
      say`The components folder is a link that leads outside the project folder`,
    );
  let files: string[];
  try {
    const entries = await readdir(components, { withFileTypes: true });
    opening?.listed(entries.map((e) => e.name));
    files = entries
      .filter((e) => e.isFile() && isComponentEntry(`components/${e.name}`))
      .map((e) => e.name)
      .sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") opening?.listed([]);
    files = [];
  }
  const dependencies = dependencyRoot ? await realpath(dependencyRoot) : dir;
  const outside = outsideCheck(dir, dependencies, also);
  const why =
    files.length > 0 ? await outside.settings(await realpath(components)).catch(asarWhy) : null;
  if (why) return refusedBundle(why);
  // Keep the generated source map independent of the folder that a snapshot lives in.
  const entries = files.map((f) => `components/${f}`);
  const imports = files
    .map(
      (f, i) =>
        `import ${JSON.stringify(LOADING + f)};\nimport d${i} from ${JSON.stringify(`./${entries[i]}`)};`,
    )
    .join("\n");
  // `files[i]` names the file of `default[i]`, so load problems can point at the right file.
  const contents = `${imports}\nexport default [${files.map((_, i) => `d${i}`).join(", ")}];\nexport const files = ${JSON.stringify(entries)};\n`;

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
      metafile: true,
      logLevel: "silent",
      plugins: [componentsPlugin(dir, dependencies, outside, opening)],
    });
    const code = result.outputFiles?.[0]?.text ?? null;
    const own = Object.keys(result.metafile.inputs).filter((f) => PROJECT_CODE.test(f));
    return { code, files: code === null ? [] : entries, problems: await hints(dir, own.sort()) };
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
          message: say`${quoted(file)} has no default export (expected export default defineComponent(...))`,
          path: [],
          file: file.split(sep).join("/"),
        } satisfies Problem;
      }
      return toProblem(m, undefined);
    });
    return { code: null, files: [], problems };
  }
}
