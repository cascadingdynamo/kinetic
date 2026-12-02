import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { matchesGlob, posix } from "node:path";

export type Finding = { file: string; line: number; problem: string };
export type Area = { name: string; code: string[]; docs: string[] };
export type DocMap = { areas: Area[] };

export const formatFinding = (f: Finding): string => `${f.file}:${f.line}: ${f.problem}`;

export function readText(root: string, rel: string): string {
  return readFileSync(`${root}/${rel}`, "utf8");
}

export function readDocMap(root: string): DocMap {
  return JSON.parse(readText(root, "docs/doc-map.json")) as DocMap;
}

/** Files (relative, forward slashes, sorted) matching any pattern. node_modules and .git are skipped. */
export function expand(root: string, patterns: string[]): string[] {
  const out = new Set<string>();
  for (const p of patterns) {
    for (const f of globSync(p, {
      cwd: root,
      exclude: (n) => n === "node_modules" || n === ".git",
    })) {
      out.add(f.split("\\").join("/"));
    }
  }
  return [...out].filter((f) => !f.endsWith("/")).sort();
}

export const matchesAny = (path: string, globs: string[]): boolean =>
  globs.some((g) => matchesGlob(path, g));

/** Run git in root; throws on failure. */
export function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

/**
 * What a doc may call an existing repo path.
 *
 * In a git work tree, a path exists only if git tracks it (`git ls-files`: the index, so staged
 * files count) or it is a folder holding a tracked file. Gitignored build output and untracked
 * scratch files on disk do not count, so a local run and a clean CI checkout give the same result.
 *
 * Outside a git work tree (an exported tarball, a test fixture without `git init`) there is
 * nothing to ask, so it falls back to the file system. Any other git failure throws: a broken git
 * setup must not silently switch the check to the disk.
 */
export type RepoPaths = {
  /** True if `rel` (relative to the root, `/` separated) is a tracked file or a folder holding one. */
  exists(rel: string): boolean;
  /** Tracked files in git mode, else undefined (callers glob the disk). */
  files: string[] | undefined;
};

export function repoPaths(root: string): RepoPaths {
  const files = trackedFiles(root);
  if (!files) {
    return { exists: (rel) => existsSync(`${root}/${rel}`), files: undefined };
  }
  const known = new Set<string>([""]);
  for (const f of files) {
    known.add(f);
    for (let d = posix.dirname(f); d !== "."; d = posix.dirname(d)) {
      if (known.has(d)) break;
      known.add(d);
    }
  }
  return { exists: (rel) => known.has(normalizeRel(rel)), files };
}

function normalizeRel(rel: string): string {
  const n = posix.normalize(rel).replace(/\/+$/, "");
  return n === "." ? "" : n;
}

function trackedFiles(root: string): string[] | undefined {
  try {
    return git(root, "ls-files", "-z").split("\0").filter(Boolean);
  } catch (e) {
    const stderr = String((e as { stderr?: unknown }).stderr ?? "");
    if (/not a git repository/i.test(stderr)) return undefined;
    throw e;
  }
}

/** Docs checked for stale references: hubs plus docs/** minus history folders. */
export function scannedDocs(root: string): string[] {
  return expand(root, ["README.md", "CLAUDE.md", "docs/**/*.md"]).filter(
    (f) => !/^docs\/(archive|superpowers|decisions)\//.test(f),
  );
}

/** Whether the module at `metaUrl` is the script being run, also through a linked path. */
export { isMain } from "../is-main.mjs";

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
