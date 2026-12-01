import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { pathToFileURL } from "node:url";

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

/** Docs checked for stale references: hubs plus docs/** minus history folders. */
export function scannedDocs(root: string): string[] {
  return expand(root, ["README.md", "CLAUDE.md", "docs/**/*.md"]).filter(
    (f) => !/^docs\/(archive|superpowers|decisions)\//.test(f),
  );
}

export function isMain(metaUrl: string): boolean {
  return process.argv[1] !== undefined && metaUrl === pathToFileURL(process.argv[1]).href;
}

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
