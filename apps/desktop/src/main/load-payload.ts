/** Turns a loaded project folder into what the render worker needs, reading its asset files. */
import { readFile } from "node:fs/promises";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { type Problem, validateProject } from "@kinetic/project";
import { editorTiming } from "../shared/editor-timing.js";
import type { LoadAsset, LoadPayload } from "../worker/protocol.js";
import { type LoadedProject, unreadableAsset } from "./project-folder.js";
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

/** What each file held at its last read, for as long as a payload still has those bytes. */
const lastRead = new Map<string, { bytes: WeakRef<LoadAsset["bytes"]>; contentHash: string }>();

/** Comparing with the bytes read before is sure, where a file's size and times aren't, and far
    cheaper than hashing them again. The same bytes are also kept only once. */
async function keepOnce(
  file: string,
  read: Buffer<ArrayBuffer>,
): Promise<Pick<LoadAsset, "bytes" | "contentHash">> {
  const last = lastRead.get(file);
  const kept = last?.bytes.deref();
  if (last && kept && Buffer.compare(kept, read) === 0)
    return { bytes: kept, contentHash: last.contentHash };
  // sent to the page, a part of a larger buffer would take all of it along
  const whole = read.byteLength === read.buffer.byteLength;
  const bytes = whole ? new Uint8Array(read.buffer) : new Uint8Array(read);
  // not `hashOf`: hashing a large picture there would hold main up
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const contentHash = Buffer.from(digest).toString("hex");
  lastRead.set(file, { bytes: new WeakRef(bytes), contentHash });
  return { bytes, contentHash };
}

/** An open resets History and transfers Preview to the new session. Report unusable
    timing with this read's other problems before the editor can make that switch. */
export async function buildEditorLoad(
  p: LoadedProject,
  over?: () => boolean,
): Promise<LoadPayload | null> {
  const load = await buildLoadPayload(p, over);
  if (!load || editorTiming(load)) return load;
  p.problems.push(...(rejectedReload(load) ?? []));
  return null;
}

/**
 * The worker's load message for a project, or null when the project cannot be rendered at all
 * (project.json missing, unparsable or failing the schema, or the components do not build).
 * That is the same rule as `RenderBlockedError`; any other problem still renders. A project from a
 * newer Kinetic arrives with only its version, marked `readOnly` so the page shows its notice
 * without sending anything to the preview worker. Null as well once `over` says before an asset that
 * nobody waits for it any more.
 */
export async function buildLoadPayload(
  p: LoadedProject,
  over?: () => boolean,
): Promise<LoadPayload | null> {
  if (p.json === null || p.componentCode === null) return null;
  const declared = (p.json as { assets?: unknown }).assets;
  const assets: LoadAsset[] = [];
  for (const [index, a] of (Array.isArray(declared) ? declared : []).entries()) {
    const { id, type, path } = (a ?? {}) as { id?: unknown; type?: unknown; path?: unknown };
    if (typeof id !== "string" || (type !== "image" && type !== "font")) continue;
    const file = p.assetFiles.get(id);
    if (!file) continue;
    if (over?.()) return null;
    const read = await readFile(file).catch((e: NodeJS.ErrnoException) => {
      // the system's error, with which asset it was: an export must not take it for its own file
      throw Object.assign(e, { asset: unreadableAsset({ index, id, path: String(path) }, e.code) });
    });
    assets.push({ id, kind: type, ...(await keepOnce(file, read)) });
  }
  const readOnly = readOnlyOf(p.json);
  return {
    project: p.json,
    componentCode: p.componentCode,
    assets,
    ...(readOnly ? { readOnly } : {}),
  };
}
