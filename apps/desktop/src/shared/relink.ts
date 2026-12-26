import { type Asset, projectSchema } from "@kinetic/project";

/** A path already in the project can be one Kinetic wouldn't write today. */
export function isAssetFile(value: unknown): value is Asset {
  return projectSchema.shape.assets.element.safeParse(value).success;
}

/** The picker, Retry Save and the locked write must agree even on a hand-written project.
    A repeated id names no one asset. Keep only the three fields the choice depends on. */
export function assetFiles(project: unknown): Map<string, Asset | undefined> {
  const assets = (project as { assets?: unknown } | null)?.assets;
  const files = new Map<string, Asset | undefined>();
  if (!Array.isArray(assets)) return files;
  for (const a of assets) {
    if (typeof a?.id !== "string") continue;
    const { id, path, type } = a;
    files.set(id, files.has(id) || !isAssetFile(a) ? undefined : { id, path, type });
  }
  return files;
}
