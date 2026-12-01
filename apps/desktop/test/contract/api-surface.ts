/**
 * The public extension API's surface, as text, and the release check built on it.
 * `index.ts` is types and one constant, so a small tokenizer is enough (no TypeScript parser).
 * CLI: `tsx apps/desktop/test/contract/api-surface.ts --write` rewrites api-surface.snap.txt.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const repoRoot = join(import.meta.dirname, "..", "..", "..", "..");
export const INDEX_PATH = "apps/desktop/src/ui/extension-api/index.ts";
export const SNAPSHOT_PATH = join(import.meta.dirname, "api-surface.snap.txt");

const VERSION_RE = /(\bKINETIC_API_VERSION\s*(?::\s*[^=]+)?=\s*)(["'])([^"']*)\2/;

/** Removes comments, keeping string literals intact. */
function stripComments(src: string): string {
  return src.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (_m, str: string | undefined) => (str !== undefined ? str : " "),
  );
}

export function apiSurface(source: string): string {
  let s = stripComments(source).replace(VERSION_RE, '$1"<version>"');
  s = s.replace(/\s+/g, " ");
  s = s.replace(/\s*([{}()[\],;:])\s*/g, "$1");
  s = s.replace(/,([}\])])/g, "$1");
  // one top-level export per line
  const lines: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") depth--;
    else if (depth === 0 && s.startsWith("export ", i) && i > start) {
      lines.push(s.slice(start, i).trim());
      start = i;
    }
  }
  lines.push(s.slice(start).trim());
  return `${lines.filter(Boolean).join("\n")}\n`;
}

export function apiVersion(source: string): string {
  const m = VERSION_RE.exec(stripComments(source));
  if (!m) throw new Error("KINETIC_API_VERSION literal not found");
  return m[3] as string;
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function git(cwd: string, args: string[]): string | null {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.error || r.status !== 0) return null;
  return r.stdout;
}

export function lastReleaseTag(cwd: string): string | null {
  const out = git(cwd, ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "HEAD"]);
  const tag = out?.trim();
  return tag ? tag : null;
}

export function fileAtTag(cwd: string, tag: string, path: string): string | null {
  return git(cwd, ["show", `${tag}:${path}`]);
}

export function releaseCheck(cwd: string): {
  tag: string;
  before: string;
  now: string;
  changed: boolean;
} {
  const tag = lastReleaseTag(cwd);
  if (tag === null) {
    throw new Error(
      "No release tag (v*) is reachable from HEAD. Fetch tags: git fetch --tags (in CI: actions/checkout with fetch-depth: 0).",
    );
  }
  const before = fileAtTag(cwd, tag, INDEX_PATH) ?? "";
  const now = readFileSync(join(cwd, INDEX_PATH), "utf8");
  return { tag, before, now, changed: apiSurface(before) !== apiSurface(now) };
}

if (
  process.argv[1] &&
  import.meta.filename === process.argv[1] &&
  process.argv.includes("--write")
) {
  writeFileSync(SNAPSHOT_PATH, apiSurface(readFileSync(join(repoRoot, INDEX_PATH), "utf8")));
  console.log(`wrote ${SNAPSHOT_PATH}`);
}
