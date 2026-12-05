/**
 * Rules every operation's result keeps, checked in one place (`applyOperation` and the undo check
 * run them), never repeated per operation file: a locked track's clips stay as they are, an asset
 * path Kinetic writes stays inside the project folder, and a change adds no validation error the
 * document didn't have.
 */
import { assetPathProblem } from "../asset-path.js";
import { validateProject } from "../validate.js";
import { cachedCheck } from "./check-cache.js";
import { isObj, lockedProblem, registryOf, type Track } from "./clips.js";
import type { OperationContext } from "./context.js";
import { sameDocument } from "./self-check.js";
import type { ProjectDoc } from "./types.js";

/**
 * Why the change from `before` to `after` touches a clip of a track that is locked in `before`,
 * or null: the track's clips must be exactly as they were (spec §6: lock blocks every operation
 * on the track's clips; a clip moved onto it or off it counts, and so does removing the track
 * while it has clips).
 * The track's own members (its name, the lock itself) and its place may change.
 */
export function trackLockProblem(before: ProjectDoc, after: ProjectDoc): string | null {
  if (!Array.isArray(before.tracks)) return null;
  const now = new Map<string, unknown>();
  if (Array.isArray(after.tracks))
    for (const t of after.tracks)
      if (isObj(t) && typeof t.id === "string" && !now.has(t.id)) now.set(t.id, t);
  for (const t of before.tracks) {
    if (!isObj(t) || t.locked !== true || typeof t.id !== "string") continue;
    const a = now.get(t.id);
    // a locked track with no clips may go: no clip under the lock changes (the undo of addTrack)
    const empty = !Array.isArray(t.clips) || t.clips.length === 0;
    if (!isObj(a) ? !empty : !sameDocument(t.clips, a.clips)) return lockedProblem(t as Track);
  }
  return null;
}

/**
 * Why `after` holds an asset path that is new or changed since `before` (an asset added, or one
 * whose path differs from the same id's path before) and is not a safe relative path, or null. A
 * path the file already held is left alone: an edit elsewhere never refuses over it.
 */
export function assetPathsProblem(before: ProjectDoc, after: ProjectDoc): string | null {
  if (!Array.isArray(after.assets)) return null;
  const had = new Map<unknown, unknown>();
  if (Array.isArray(before.assets))
    for (const a of before.assets) if (isObj(a) && !had.has(a.id)) had.set(a.id, a.path);
  for (const a of after.assets) {
    if (!isObj(a) || typeof a.path !== "string") continue;
    if (had.has(a.id) && had.get(a.id) === a.path) continue;
    const problem = assetPathProblem(a.path);
    if (problem !== null) return problem;
  }
  return null;
}

/** The validation errors main counts (an unknown component is the render worker's to report). */
function errorsOf(doc: ProjectDoc, ctx: OperationContext) {
  return cachedCheck(doc, "document", () =>
    validateProject(doc, registryOf(ctx), ctx.modifiers).problems.filter(
      (x) => x.severity === "error" && x.code !== "unknown-component",
    ),
  );
}

/**
 * Why `after` has a validation error `before` didn't (compared by code and message, so a member
 * that only moved doesn't count), or null. A file with errors refuses every later change, its
 * undo too, so such a change is refused (hard rule 3). The check for operations that change more
 * than clips (tracks, assets, settings, checks, the whole document); clip changes use the
 * clip-scoped `clipResultProblem`.
 */
export function documentResultProblem(
  before: ProjectDoc,
  after: ProjectDoc,
  ctx: OperationContext,
): string | null {
  const now = errorsOf(after, ctx);
  if (now.length === 0) return null;
  const key = (x: { code: string; message: string }) => `${x.code}\0${x.message}`;
  const had = new Set(errorsOf(before, ctx).map(key));
  const added = now.find((x) => !had.has(key(x)));
  if (!added) return null;
  const where = added.path.join(".");
  return `${added.message}${where ? ` (at ${where})` : ""}`;
}
