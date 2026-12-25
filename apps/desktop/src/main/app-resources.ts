/** Where this app reads its resources from: the packaged app's own folder, or in dev the repo. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { resourceFolder, resourceRoot } from "./templates/resource-dir.js";

export const appResources = (): { resourceRoot: string; packaged: boolean } => ({
  resourceRoot: resourceRoot({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    repoRoot: join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".."),
  }),
  packaged: app.isPackaged,
});

/** The folder of the resource at `path`. */
export function appResourceFolder(path: string): string {
  const { resourceRoot, packaged } = appResources();
  return resourceFolder(resourceRoot, path, packaged);
}
