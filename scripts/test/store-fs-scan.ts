/**
 * Finds direct `fs` calls in the settings stores, for the store-io guard
 * (no-direct-store-fs.test.ts, issue #113). The scan works on the source with comments removed
 * and strings masked. A call is `ns.name(` through a namespace or default import of `fs`,
 * `node:fs`, `fs/promises` or `node:fs/promises` (`import * as fsp`, `import { promises as fsp }`),
 * or `name(` for a function imported from one of them by name. The same holds for a module bound
 * by `require(...)` or `await import(...)`, and for names destructured from any of these
 * (`const { readFile } = fsp`); a `require`/`import(...)` of fs used in place is itself reported.
 * `constants` is a value, not a step.
 * Each call is reported with the top-level declaration it sits in (a function, a const, a class),
 * so an allow-list can name the few that may touch the disk directly; a signature in an
 * interface or type is not a call.
 */
import { maskStrings } from "./sleep-scan.js";

/** The settings stores (apps/desktop/src/main/<name>.ts). */
export const STORE_MODULES = [
  "atomic-file",
  "keyed-file",
  "pending-file",
  "settings-migrate",
  "settings",
  "state",
  "project-local",
  "local-folder",
  // new projects from templates (ADR 0013)
  "templates/create-project",
  "templates/make-generated",
  "templates/make-resource",
  "templates/resource-dir",
];

/** The declarations that may call fs directly, by module. */
export const STORE_FS_ALLOWED: Record<string, string[]> = {
  "atomic-file": [
    // the seam's own real steps
    "durableWrite",
    "durableWriteNew",
    "openFile",
    "REAL_IO",
    // a folder flush: best effort, POSIX only
    "syncFolder",
    // the synchronous end-of-session write and its link lookup (it has its own `SyncIo`)
    "readSync",
    "writeJsonSync",
    "linkTargetSync",
    "REAL_SYNC_IO",
  ],
  "local-folder": [
    // `flushSync`'s folder steps, synchronous while the session ends (its write is the file's
    // own `flushSync`, through `SyncIo`)
    "kindOfSync",
    "ensureFolderSync",
  ],
};

export interface StoreFsCall {
  line: number;
  call: string;
  /** The top-level declaration the call sits in ("" at module level). */
  fn: string;
}

const FS = /^(node:)?fs(\/promises)?$/;

export function scanStoreFs(src: string, allowed: readonly string[]): StoreFsCall[] {
  const masked = maskStrings(src);
  const namespaces: string[] = [];
  const named: string[] = [];
  // the module names are masked: read them from the source at the same place
  for (const m of masked.matchAll(/\bimport\s+([^;]*?)\s+from\s*(["'])/g)) {
    const at = (m.index ?? 0) + m[0].length;
    const spec = src.slice(at, src.indexOf(m[2] as string, at));
    if (!FS.test(spec)) continue;
    const clause = (m[1] as string).replace(/^type\s+/, "");
    const ns = clause.match(/\*\s*as\s+(\w+)/);
    if (ns) namespaces.push(ns[1] as string);
    const def = clause.match(/^(\w+)\s*(,|$)/);
    if (def) namespaces.push(def[1] as string);
    const braces = clause.match(/\{([^}]*)\}/);
    for (const part of braces?.[1]?.split(",") ?? []) {
      const [orig, alias] = part
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/);
      if (!orig || part.trim().startsWith("type ")) continue;
      const local = (alias ?? orig).trim();
      if (orig === "promises") namespaces.push(local);
      else if (orig !== "constants") named.push(local);
    }
  }
  const specAt = (quoteAt: number) => {
    const q = src[quoteAt] as string;
    return src.slice(quoteAt + 1, src.indexOf(q, quoteAt + 1));
  };
  const addNames = (pattern: string) => {
    for (const part of pattern.split(",")) {
      const [orig, alias] = part.split(":").map((x) => x.trim());
      if (!orig) continue;
      const local = alias ?? orig;
      if (orig === "promises") namespaces.push(local);
      else if (orig !== "constants") named.push(local);
    }
  };
  // `const fs = require("fs")`, `const { stat } = await import("node:fs/promises")`
  const bound = new Set<number>();
  for (const m of masked.matchAll(
    /\b(?:const|let|var)\s+(\{[^}]*\}|\w+)\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*(?=["'])/g,
  )) {
    const quote = (m.index ?? 0) + m[0].length;
    if (!FS.test(specAt(quote))) continue;
    bound.add(quote);
    const target = m[1] as string;
    if (target.startsWith("{")) addNames(target.slice(1, -1));
    else namespaces.push(target);
  }
  // `const { readFile } = fsp` (after every namespace is known; one pass catches a chain of one)
  for (const m of masked.matchAll(/\b(?:const|let|var)\s+\{([^}]*)\}\s*=\s*(\w+)\s*[;\n]/g))
    if (namespaces.includes(m[2] as string)) addNames(m[1] as string);
  const decls = [
    ...masked.matchAll(
      /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(function\s*\*?\s*|const\s+|let\s+|class\s+|interface\s+|type\s+)(\w+)/gm,
    ),
  ].map((m) => ({
    name: m[2] as string,
    type: /^(interface|type)\b/.test(m[1] as string),
    at: m.index ?? 0,
  }));
  const declAt = (i: number) => decls.filter((d) => d.at <= i).at(-1);
  const lineAt = (i: number) => masked.slice(0, i).split("\n").length;
  const out: StoreFsCall[] = [];
  const find = (re: RegExp, name: (m: RegExpMatchArray) => string) => {
    for (const m of masked.matchAll(re)) {
      const i = m.index ?? 0;
      const decl = declAt(i);
      if (decl?.type) continue; // a method signature in a type, not a call
      const fn = decl?.name ?? "";
      if (!allowed.includes(fn)) out.push({ line: lineAt(i), call: name(m), fn });
    }
  };
  for (const ns of namespaces)
    find(new RegExp(`(?<![\\w$.])${ns}\\s*\\.\\s*(\\w+)\\s*\\(`, "g"), (m) => `${ns}.${m[1]}`);
  for (const n of named) find(new RegExp(`(?<![\\w$.])${n}\\s*\\(`, "g"), () => n);
  // fs required or imported in place: `require("fs").rmSync(p)`
  for (const m of masked.matchAll(/(?<![\w$.])(require|import)\s*\(\s*(?=["'])/g)) {
    const quote = (m.index ?? 0) + m[0].length;
    const spec = specAt(quote);
    if (bound.has(quote) || !FS.test(spec)) continue;
    const fn = declAt(m.index ?? 0)?.name ?? "";
    if (!allowed.includes(fn))
      out.push({ line: lineAt(m.index ?? 0), call: `${m[1]}(${spec.replace(/^node:/, "")})`, fn });
  }
  return out.sort((a, b) => a.line - b.line);
}
