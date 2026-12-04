/**
 * Finds direct `fs` calls in the settings stores, for the store-io guard
 * (no-direct-store-fs.test.ts, issue #113). The scan works on the source with comments removed
 * and strings masked. A call is `ns.name(` through a namespace or default import of `fs`,
 * `node:fs`, `fs/promises` or `node:fs/promises` (`import * as fsp`, `import { promises as fsp }`),
 * or `name(` for a function imported from one of them by name. `constants` is a value, not a step.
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
];

/** The declarations that may call fs directly, by module. */
export const STORE_FS_ALLOWED: Record<string, string[]> = {
  "atomic-file": [
    // the seam's own real steps
    "durableWrite",
    "durableWriteNew",
    "REAL_IO",
    // a folder flush: best effort, POSIX only
    "syncFolder",
    // the synchronous end-of-session write and its link lookup (it has its own `SyncIo`)
    "writeJsonSync",
    "linkTargetSync",
    "REAL_SYNC_IO",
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
  return out.sort((a, b) => a.line - b.line);
}
