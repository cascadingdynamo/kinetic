/**
 * Where a `resource` template's folder is (ADR 0013): in the packaged app, under its `resources`
 * folder at the template's `path` (an `extraResources` entry puts it there); in dev, in the repo,
 * at the folder that entry copies from.
 */
import { join } from "node:path";

/** The starter font and its licence (main/starter-font.ts), as a resource's `path`. */
export const STARTER_FONT_RESOURCE = "fonts";

/**
 * A resource template's `path` to the repo folder it is copied from, repo-relative and
 * `/`-separated: the same string as its `extraResources` entry's `from`, so dev reads exactly the
 * folder the installers ship. One line per resource template, and one for the starter font.
 */
export const DEV_RESOURCE_PATHS: Readonly<Record<string, string>> = Object.freeze({
  "templates/example": "examples/hello-short",
  // the Example's own files
  [STARTER_FONT_RESOURCE]: "examples/hello-short/assets/fonts",
});

/** The folder resource paths are read from: the app's `resources` when packaged, else the repo. */
export function resourceRoot(e: {
  isPackaged: boolean;
  resourcesPath: string;
  repoRoot: string;
}): string {
  return e.isPackaged ? e.resourcesPath : e.repoRoot;
}

/** The folder of the resource at `path` under `root` (`resourceRoot`); throws in dev for a path
    with no `DEV_RESOURCE_PATHS` entry. */
export function resourceFolder(root: string, path: string, packaged: boolean): string {
  const rel = packaged ? path : DEV_RESOURCE_PATHS[path];
  if (rel === undefined) throw new Error(`No repo folder for the template resource ${path}`);
  return join(root, ...rel.split("/"));
}
