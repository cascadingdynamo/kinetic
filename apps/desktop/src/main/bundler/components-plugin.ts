/**
 * Kinetic's part in a component build, as an esbuild plugin: the `kinetic` module, no Node
 * built-ins, and the project's own files read for an open. It doesn't hold the project boundary:
 * the bundler's file system does (project-boundary.ts), so esbuild resolves imports on its own and
 * keeps what packages say about themselves (`sideEffects`).
 */
import { readFile, realpath } from "node:fs/promises";
import { builtinModules } from "node:module";
import { basename, relative, sep } from "node:path";
import type { Loader, Plugin } from "esbuild-wasm";
import { readPlainFile } from "../bounded-file.js";
import { withinProject } from "../project-boundary.js";

export const PLUGIN_NAME = "kinetic-components";
const KINETIC = "kinetic";
const VIRTUAL_NS = "kinetic-virtual";
const VIRTUAL_SOURCE =
  "export const { defineComponent, p, ease, EASING_NAMES } = globalThis.__KINETIC__;";

/** Before each component's import: says which file loads next, so one whose own code never ends can
    be named (`host/host.ts`). */
export const LOADING = "kinetic:loading/";

/** `node:*`, every Node built-in (and its subpaths, like `fs/promises`) and `electron`. */
const BLOCKED = new RegExp(
  `^(?:node:|(?:${[
    ...new Set(
      [...builtinModules, "electron"]
        .filter((n) => !n.startsWith("node:"))
        .map((n) => n.split("/")[0]),
    ),
  ].join("|")})(?:/|$))`,
);

/** Why the plugin refused, for main to say in Kinetic's words (bundle-components.ts). */
export type Refusal =
  | { kind: "blocked"; spec: string }
  | { kind: "style-sheet"; file: string }
  | { kind: "type"; type: string }
  | { kind: "loader"; ending: string; file: string };
/** A build error of Kinetic's own: what it is rides along in `detail`. */
const refused = (why: Refusal) => ({ errors: [{ text: why.kind, detail: { kinetic: why } }] });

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

/** A last, empty source map comment: the one esbuild follows. It would take the names a map lists
    over the project's own, which error lines need. What the file itself says stays as it is. */
const NO_MAP =
  '//# sourceMappingURL=data:application/json,{"version":3,"sources":[],"mappings":""}';
/** On the last line, so that an error at the end keeps its line, unless a comment may hold it. */
const withoutMap = (code: string) =>
  (/\/\/|<!--|-->|#!/.test(code.slice(code.lastIndexOf("\n") + 1)) ? "\n" : " ") + NO_MAP;

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

interface Options {
  root: string;
  projectDir: string;
  platform: NodeJS.Platform;
  /** During an open: each file of the components folder read, with its bytes (null: too big). */
  opening?: { maxBytes: number; reads: [string, Uint8Array | null][] };
}

export function componentsPlugin(o: Options): Plugin {
  const own = new RegExp(`^${escaped(o.projectDir)}[\\\\/]`);
  return {
    name: PLUGIN_NAME,
    setup(b) {
      b.onResolve({ filter: /^kinetic$/ }, () => ({ path: KINETIC, namespace: VIRTUAL_NS }));
      b.onResolve({ filter: /^kinetic:loading\// }, ({ path }) => ({
        path,
        namespace: VIRTUAL_NS,
      }));
      b.onResolve({ filter: BLOCKED }, ({ path }) => refused({ kind: "blocked", spec: path }));
      b.onLoad({ filter: /\.css$/, namespace: "file" }, ({ path, with: w }) => {
        if (w.type !== undefined) return undefined;
        const file = relative(o.projectDir, path).split(sep).join("/");
        return refused({ kind: "style-sheet", file });
      });
      b.onLoad({ filter: own, namespace: "file" }, async (args) => {
        const file = relative(o.projectDir, args.path).split(sep).join("/");
        if (file.split("/").includes("node_modules")) return undefined;
        const { type } = args.with;
        if (type !== undefined && type !== "text" && type !== "bytes" && type !== "json")
          return refused({ kind: "type", type });
        const ending = /\.[^.]*$/.exec(basename(args.path))?.[0] ?? "";
        const data = type !== undefined || DATA.includes(ending);
        if (!data && !Object.hasOwn(CODE, ending)) return refused({ kind: "loader", ending, file });
        // Data goes straight to esbuild, through the boundary, except during an open: the copier
        // needs the same bytes. Code is read here, by the same rule, to leave out its map.
        const copied = o.opening && file.startsWith("components/") ? o.opening : undefined;
        if (data && !copied) return undefined;
        const inside = await withinProject(o.root, args.path, { platform: o.platform });
        if (!inside) return undefined; // esbuild's read is refused too, and says why
        // a source reached through a link isn't the project's own copy: the copier leaves it out
        const linked = copied && (await realpath(args.path).catch(() => null)) !== args.path;
        // Never make a large or special file a new unbounded read.
        const bytes = await (data && copied
          ? readPlainFile(args.path, copied.maxBytes)
          : readFile(args.path)
        ).catch(() => null);
        if (!linked) copied?.reads.push([file, bytes]);
        if (bytes === null) return undefined; // esbuild says why
        if (data)
          return { contents: bytes, loader: type === "bytes" ? "binary" : (type ?? "default") };
        const text = bytes.toString("utf8");
        const contents = text.includes("sourceMappingURL")
          ? Buffer.concat([bytes, Buffer.from(withoutMap(text))])
          : bytes;
        return { contents, loader: "default" };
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
