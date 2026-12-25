/** The files of the open project that are missing: what Find File… acts on. */
import type { Problem } from "@kinetic/project";
import { assetName } from "../../shared/clip-name.js";
import type { ApiCheck } from "../extension-api/index.js";
import { allProblems, type StoreState } from "../store.js";

/** The asset whose file it is, by id, and the file's name: with its folders, as project.json has
    them, when another missing file has the same one. */
export interface MissingFile {
  asset: string;
  type: unknown;
  name: string;
}

/** Each by the finding that says so, in the order Live Checks has them. What the Preview's worker
    says isn't one: that file is there and can't be drawn, so there is nothing to find. */
export function missingFiles(
  s: Pick<StoreState, "project" | "problems" | "workerProblems" | "soundProblems">,
): Map<Problem, MissingFile> {
  const doc = s.project?.load.project as { assets?: unknown } | null | undefined;
  const assets: unknown[] = Array.isArray(doc?.assets) ? doc.assets : [];
  const lost = new Map<Problem, Record<string, unknown>>();
  const pathsOf = new Map<string, Set<unknown>>();
  for (const p of allProblems(s)) {
    if (p.code !== "missing-asset-file" || s.workerProblems.includes(p)) continue;
    const entry = assets.find((a) => (a as { id?: unknown } | null)?.id === p.asset);
    if (p.asset === undefined || !entry) continue;
    const a = entry as Record<string, unknown>;
    lost.set(p, a);
    pathsOf.set(assetName(a), (pathsOf.get(assetName(a)) ?? new Set()).add(a.path));
  }
  return new Map(
    [...lost].map(([p, a]) => {
      const name = assetName(a);
      const shared = (pathsOf.get(name)?.size ?? 0) > 1 && typeof a.path === "string";
      return [p, { asset: String(a.id), type: a.type, name: shared ? String(a.path) : name }];
    }),
  );
}

// by the finding's own open action, as in code-location.ts
const files = new WeakMap<NonNullable<ApiCheck["open"]>, MissingFile>();

export function bindMissingFile(check: ApiCheck, file: MissingFile | undefined): ApiCheck {
  if (check.open && file) files.set(check.open, file);
  return check;
}

export const missingFileOf = (check: ApiCheck): MissingFile | undefined =>
  check.open && files.get(check.open);
