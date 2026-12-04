import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { type Problem, parseProjectText } from "@kinetic/project";
import { bundleComponents } from "./bundle-components.js";
import { upgradeForReading } from "./project-upgrade.js";

export interface LoadedProject {
  dir: string;
  projectFile: string;
  json: unknown | null;
  componentCode: string | null;
  /** asset id -> absolute path */
  assetFiles: Map<string, string>;
  problems: Problem[];
}

function assetEntries(json: unknown): { index: number; id: string; path: string }[] {
  const assets = (json as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return [];
  const out: { index: number; id: string; path: string }[] = [];
  assets.forEach((a: unknown, index) => {
    const o = a as { id?: unknown; path?: unknown } | null;
    if (typeof o?.id === "string" && typeof o.path === "string") {
      out.push({ index, id: o.id, path: o.path });
    }
  });
  return out;
}

/** Reads a project folder. Read-only: never writes anything under `dir` (a version 1 project.json
    is upgraded in memory only). */
export async function loadProjectFolder(dir: string): Promise<LoadedProject> {
  const projectFile = join(dir, "project.json");
  const loaded: LoadedProject = {
    dir,
    projectFile,
    json: null,
    componentCode: null,
    assetFiles: new Map(),
    problems: [],
  };

  let text: string;
  try {
    text = await readFile(projectFile, "utf8");
  } catch {
    loaded.problems.push({
      severity: "error",
      code: "schema",
      message: "project.json not found",
      path: [],
      file: "project.json",
    });
    return loaded;
  }

  const parsed = parseProjectText(text, "project.json");
  if ("problem" in parsed) {
    loaded.problems.push(parsed.problem);
    return loaded;
  }
  // a version 1 file is upgraded in memory, with ids that stay the same until the upgrade is
  // written on the first change (project-upgrade.ts); the file is not touched
  const upgraded = upgradeForReading(parsed.json);
  loaded.json = upgraded.json;
  for (const pr of upgraded.problems) loaded.problems.push({ ...pr, file: "project.json" });

  const bundle = await bundleComponents(dir);
  loaded.componentCode = bundle.code;
  loaded.problems.push(...bundle.problems);

  const root = resolve(dir);
  for (const a of assetEntries(parsed.json)) {
    const abs = resolve(root, a.path);
    const rel = relative(root, abs);
    if (isAbsolute(a.path) || rel === "" || rel.startsWith("..") || rel.startsWith(sep)) {
      loaded.problems.push({
        severity: "error",
        code: "schema",
        message: `asset path must stay inside the project folder: ${a.path} (asset "${a.id}")`,
        path: ["assets", a.index, "path"],
      });
      continue;
    }
    const ok = await stat(abs).then(
      (s) => s.isFile(),
      () => false,
    );
    if (!ok) {
      loaded.problems.push({
        severity: "error",
        code: "missing-asset-file",
        message: `Asset "${a.id}" file not found: ${a.path}`,
        path: ["assets", a.index, "path"],
      });
      continue;
    }
    const real = await realpath(abs);
    const realRel = relative(await realpath(root), real);
    if (realRel.startsWith("..") || isAbsolute(realRel)) {
      loaded.problems.push({
        severity: "error",
        code: "schema",
        message: `asset path must stay inside the project folder: ${a.path} (asset "${a.id}")`,
        path: ["assets", a.index, "path"],
      });
      continue;
    }
    loaded.assetFiles.set(a.id, abs);
  }
  return loaded;
}
