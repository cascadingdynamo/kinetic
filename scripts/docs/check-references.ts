import { existsSync, statSync } from "node:fs";
import { dirname, matchesGlob, posix } from "node:path";
import {
  expand,
  type Finding,
  formatFinding,
  isMain,
  matchesAny,
  type RepoPaths,
  readDocMap,
  readText,
  repoPaths,
  scannedDocs,
} from "./lib.ts";

const IGNORE = "<!-- docs-check: ignore-next-line -->";
const EXT = /\.(ts|tsx|js|mjs|cjs|json|md|sh|ya?ml|toml|mp4|css|html)$/;

type Line = { n: number; text: string; fenced: boolean };

function lines(text: string): Line[] {
  const out: Line[] = [];
  let fenced = false;
  text.split("\n").forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      out.push({ n: i + 1, text: raw, fenced: true });
    } else out.push({ n: i + 1, text: raw, fenced });
  });
  return out;
}

/** GitHub's heading anchor: markup reduced to text, lowercase, strip punctuation, spaces to hyphens. */
export function slug(heading: string): string {
  return heading
    .trim()
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*+/g, "")
    .replace(/(^|[^\p{L}\p{N}])_+([^_]+?)_+(?![\p{L}\p{N}])/gu, "$1$2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function anchors(text: string): Set<string> {
  const set = new Set<string>();
  const seen = new Map<string, number>();
  for (const l of lines(text)) {
    const m = l.fenced ? null : /^#{1,6}\s+(.*?)\s*#*$/.exec(l.text);
    if (!m?.[1]) continue;
    const base = slug(m[1]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    set.add(n === 0 ? base : `${base}-${n}`);
  }
  return set;
}

function scriptNames(root: string): Set<string> {
  const names = new Set<string>();
  const pkgs = [
    "package.json",
    ...expand(root, ["packages/*/package.json", "apps/*/package.json"]),
  ];
  for (const p of pkgs) {
    if (!existsSync(`${root}/${p}`)) continue;
    const json = JSON.parse(readText(root, p)) as { scripts?: Record<string, string> };
    for (const k of Object.keys(json.scripts ?? {})) names.add(k);
  }
  return names;
}

function cliCommands(root: string): Set<string> | undefined {
  if (!existsSync(`${root}/docs/generated/cli.md`)) return undefined;
  const cmds = new Set<string>();
  for (const l of lines(readText(root, "docs/generated/cli.md"))) {
    const m = l.fenced ? null : /^#{2,6}\s+`?([\w:-]+)/.exec(l.text);
    if (m?.[1]) cmds.add(m[1]);
  }
  return cmds;
}

function looksLikePath(token: string): boolean {
  if (/[\s*<>{}$|]|:\/\/|^[@~$-]|^node:/.test(token)) return false;
  if (token.startsWith(".") && !token.includes("/")) {
    return (
      /^\.[\w-]+\.(ts|tsx|js|mjs|cjs|json|md|sh|ya?ml|toml)$/.test(token) ||
      /^\.(gitignore|gitattributes|nvmrc|npmrc|editorconfig)$/.test(token)
    );
  }
  return token.includes("/") || EXT.test(token);
}

function pathExists(paths: RepoPaths, docDir: string, token: string): boolean {
  const clean = token.replace(/#.*$/, "").replace(/:\d+(-\d+)?$/, "");
  return paths.exists(clean) || paths.exists(posix.join(docDir, clean));
}

export function checkReferences(root: string, paths: RepoPaths = repoPaths(root)): Finding[] {
  const found: Finding[] = [];
  const scripts = scriptNames(root);
  const cli = cliCommands(root);
  const anchorCache = new Map<string, Set<string>>();
  const anchorsOf = (rel: string): Set<string> => {
    const cached = anchorCache.get(rel);
    if (cached) return cached;
    const fresh = anchors(readText(root, rel));
    anchorCache.set(rel, fresh);
    return fresh;
  };

  for (const file of scannedDocs(root)) {
    const docDir = dirname(file);
    let skip = false;
    for (const l of lines(readText(root, file))) {
      if (skip) {
        skip = false;
        continue;
      }
      if (l.text.includes(IGNORE)) {
        skip = true;
        continue;
      }
      const add = (problem: string) => found.push({ file, line: l.n, problem });

      for (const m of l.text.matchAll(/npm run (?:-[\w-]+ )*([\w:.-]+)/g)) {
        const name = m[1] ?? "";
        if (!scripts.has(name)) add(`unknown npm script \`${name}\``);
      }

      if (cli) {
        const re = /(?:^|[\s`])(?:kinetic|npm run (?:-[\w-]+ )*cli --) ([A-Za-z][\w:-]*)/g;
        const cmdLine = l.fenced || l.text.includes("`");
        if (cmdLine) {
          for (const m of l.text.matchAll(re)) {
            const cmd = m[1] ?? "";
            if (!cli.has(cmd)) add(`unknown CLI command \`${cmd}\` (not in docs/generated/cli.md)`);
          }
        }
      }

      if (l.fenced) continue;

      for (const m of l.text.matchAll(/`([^`]+)`/g)) {
        const token = m[1] ?? "";
        if (looksLikePath(token) && !pathExists(paths, docDir, token)) {
          add(`path does not exist: \`${token}\``);
        }
      }

      for (const m of l.text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const target = m[1] ?? "";
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        const [pathPart = "", anchor] = target.split("#");
        const resolved = pathPart === "" ? file : posix.join(docDir, pathPart);
        if (pathPart !== "" && !paths.exists(resolved)) {
          add(`broken link, file does not exist: ${target}`);
          continue;
        }
        if (anchor && resolved.endsWith(".md") && !anchorsOf(resolved).has(anchor.toLowerCase())) {
          add(`broken link, no heading for anchor: ${target}`);
        }
      }
    }
  }
  return found;
}

export function checkDocMap(root: string, paths: RepoPaths = repoPaths(root)): Finding[] {
  const file = "docs/doc-map.json";
  const found: Finding[] = [];
  const map = readDocMap(root);
  const tracked = paths.files;
  const matchesSome = (g: string): boolean =>
    tracked ? tracked.some((f) => matchesGlob(f, g)) : expand(root, [g]).length > 0;
  for (const area of map.areas) {
    for (const [kind, globs] of [
      ["code", area.code],
      ["docs", area.docs],
    ] as const) {
      for (const g of globs) {
        if (!matchesSome(g)) {
          found.push({
            file,
            line: 1,
            problem: `area "${area.name}" ${kind} glob "${g}" matches no files`,
          });
        }
      }
    }
  }
  return found;
}

function referencedDocs(root: string, file: string): string[] {
  const out: string[] = [];
  const dir = dirname(file);
  for (const l of lines(readText(root, file))) {
    if (l.fenced) continue;
    const targets = [
      ...[...l.text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? ""),
      ...[...l.text.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ""),
    ];
    for (const t of targets) {
      const p = t.replace(/#.*$/, "");
      if (!p.endsWith(".md") || /[\s*<>:]/.test(p)) continue;
      for (const cand of [posix.join(dir, p), p]) {
        if (existsSync(`${root}/${cand}`) && statSync(`${root}/${cand}`).isFile()) {
          out.push(cand);
          break;
        }
      }
    }
  }
  return out;
}

export function checkOrphans(root: string): Finding[] {
  const hubs = ["README.md", "CLAUDE.md", "docs/README.md"].filter((h) =>
    existsSync(`${root}/${h}`),
  );
  const reached = new Set(hubs);
  const queue = [...hubs];
  for (let f = queue.pop(); f !== undefined; f = queue.pop()) {
    for (const t of referencedDocs(root, f)) {
      if (!reached.has(t)) {
        reached.add(t);
        queue.push(t);
      }
    }
  }
  const mapped = existsSync(`${root}/docs/doc-map.json`)
    ? readDocMap(root).areas.flatMap((a) => a.docs)
    : [];
  const found: Finding[] = [];
  const candidates = expand(root, ["docs/**/*.md"]).filter(
    (f) => f !== "docs/README.md" && !/^docs\/(archive|decisions|superpowers|generated)\//.test(f),
  );
  for (const f of candidates) {
    if (!reached.has(f)) {
      found.push({
        file: f,
        line: 1,
        problem: "orphan doc — link it from a hub and map it, merge it, or delete it",
      });
    } else if (!matchesAny(f, mapped)) {
      found.push({
        file: f,
        line: 1,
        problem:
          "orphan doc — not listed under any area in docs/doc-map.json; map it, merge it, or delete it",
      });
    }
  }
  return found;
}

export function checkAll(root: string): Finding[] {
  const paths = repoPaths(root);
  return [...checkDocMap(root, paths), ...checkReferences(root, paths), ...checkOrphans(root)];
}

if (isMain(import.meta.url)) {
  const findings = checkAll(process.cwd());
  for (const f of findings) console.error(formatFinding(f));
  if (findings.length > 0) {
    console.error(`\n${findings.length} doc problem(s). See CLAUDE.md "Docs".`);
    process.exit(1);
  }
  console.log("docs: references, doc map and orphans OK");
}
