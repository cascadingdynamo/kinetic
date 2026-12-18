/** Turns a loaded project folder into what the render worker needs, reading its asset files. */
import { readFile } from "node:fs/promises";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { type Problem, validateProject } from "@kinetic/project";
import type { LoadAsset, LoadPayload } from "../worker/protocol.js";
import type { LoadedProject } from "./project-folder.js";
import { readOnlyOf } from "./project-upgrade.js";

/** A rejected reload keeps the previous picture. Only the worker knows all the project's
    components, so main cannot claim a component is missing. */
export function rejectedReload(load: LoadPayload): Problem[] | null {
  if (load.readOnly) return null;
  const { project, problems } = validateProject(
    load.project,
    BUILTIN_COMPONENTS,
    BUILTIN_MODIFIERS,
    "project.json",
  );
  return project ? null : problems.filter((x) => x.code !== "unknown-component");
}

/**
 * The worker's load message for a project, or null when the project cannot be rendered at all
 * (project.json missing, unparsable or failing the schema, or the components do not build).
 * That is the same rule as `RenderBlockedError`; any other problem still renders. A project from a
 * newer Kinetic arrives with only its version, marked `readOnly` so the page shows its notice
 * without sending anything to the preview worker.
 */
export async function buildLoadPayload(p: LoadedProject): Promise<LoadPayload | null> {
  if (p.json === null || p.componentCode === null) return null;
  const declared = (p.json as { assets?: unknown }).assets;
  const assets: LoadAsset[] = [];
  for (const a of Array.isArray(declared) ? declared : []) {
    const { id, type } = (a ?? {}) as { id?: unknown; type?: unknown };
    if (typeof id !== "string" || (type !== "image" && type !== "font")) continue;
    const file = p.assetFiles.get(id);
    if (!file) continue;
    assets.push({ id, kind: type, bytes: new Uint8Array(await readFile(file)) });
  }
  const readOnly = readOnlyOf(p.json);
  return {
    project: p.json,
    componentCode: p.componentCode,
    assets,
    ...(readOnly ? { readOnly } : {}),
  };
}
