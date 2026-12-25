/**
 * Rules every operation's result keeps, checked in one place (`applyOperation` and the undo check
 * run them), never repeated per operation file: a locked track's clips stay as they are, an asset
 * path Kinetic writes stays inside the project folder, and a change adds no validation error the
 * document didn't have.
 */

import { pathText, type Sentence, say } from "@kinetic/engine";
import { assetPathProblem } from "../asset-path.js";
import { validateProject } from "../validate.js";
import { cachedCheck } from "./check-cache.js";
import {
  clipResultProblem,
  isObj,
  lockedProblem,
  registryOf,
  type Track,
  withOnlyClips,
} from "./clips.js";
import type { OperationContext } from "./context.js";
import type { Target } from "./members.js";
import type { Reason, Refusal } from "./refusal.js";
import { sameDocument } from "./self-check.js";
import type { ProjectDoc } from "./types.js";

/**
 * Why the change from `before` to `after` touches a clip of a track that is locked in `before`,
 * or null: the track's clips must be exactly as they were (spec §6: lock blocks every operation
 * on the track's clips; a clip moved onto it or off it counts, and so does removing the track
 * while it has clips).
 * The track's own members (its name, the lock itself) and its place may change.
 */
export function trackLockProblem(before: ProjectDoc, after: ProjectDoc): Refusal | null {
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
 * path the file already held is left alone: an edit elsewhere never refuses over it. The refusal
 * names the payload member that gave it: addAsset's `asset.path`, or setAssetPath's `path` for an
 * asset that is there.
 */
export function assetPathsProblem(before: ProjectDoc, after: ProjectDoc): Refusal | null {
  if (!Array.isArray(after.assets)) return null;
  const had = new Map<unknown, unknown>();
  if (Array.isArray(before.assets))
    for (const a of before.assets) if (isObj(a) && !had.has(a.id)) had.set(a.id, a.path);
  for (const a of after.assets) {
    if (!isObj(a) || typeof a.path !== "string") continue;
    if (had.has(a.id) && had.get(a.id) === a.path) continue;
    const problem = assetPathProblem(a.path);
    if (problem !== null)
      return {
        code: "asset.badPath",
        message: problem,
        field: had.has(a.id) ? "path" : "asset.path",
      };
  }
  return null;
}

/** The validation errors main counts (an unknown component is the render worker's to report). */
export function errorsOf(doc: ProjectDoc, ctx: OperationContext) {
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
): Sentence | null {
  const now = errorsOf(after, ctx);
  if (now.length === 0) return null;
  const key = (x: { code: string; message: string }) => `${x.code}\0${x.message}`;
  const had = new Set(errorsOf(before, ctx).map(key));
  const added = now.find((x) => !had.has(key(x)));
  if (!added) return null;
  const where = pathText(added.path);
  return say`${added.message}${where ? say` (at ${where})` : ""}`;
}

const NO_CLIPS: ReadonlySet<string> = new Set();

/**
 * The check for a change outside the clips (a track's own members, assets, settings, muted
 * checks): what `documentResultProblem` says with every clip left out, so its cost doesn't grow
 * with the clips (spec §4 budgets). Such a change can't give a clip an error (removing an asset a
 * clip uses is refused before); `ctx.checkScope: "document"` checks the whole document (the
 * equivalence test compares the two).
 */
export function outsideClipsResultProblem(
  before: ProjectDoc,
  after: ProjectDoc,
  ctx: OperationContext,
): Sentence | null {
  if (ctx.checkScope === "document") return documentResultProblem(before, after, ctx);
  return documentResultProblem(
    withOnlyClips(before, NO_CLIPS),
    withOnlyClips(after, NO_CLIPS),
    ctx,
  );
}

/**
 * The check for a change to members of `targets` (`restoreMembers`, the undo of the meta
 * operations): clips and modifiers are checked as a clip change of those clips; tracks, assets,
 * markers, the settings and the project (its muted checks) as a change outside the clips.
 */
export function membersResultProblem(
  before: ProjectDoc,
  after: ProjectDoc,
  targets: readonly Target[],
  ctx: OperationContext,
): Reason {
  const clips = new Set<string>();
  let outside = false;
  for (const t of targets) {
    if (typeof t !== "string" && "clip" in t) clips.add(t.clip);
    else outside = true;
  }
  return (
    (outside ? outsideClipsResultProblem(before, after, ctx) : null) ??
    (clips.size > 0 ? clipResultProblem(before, after, clips, NO_CLIPS, ctx) : null)
  );
}

/**
 * The check for a change that adds ids outside the clips (an asset, a track and its clips): the
 * id rules over the whole project (`clipRulesProblem`), the new track's clips as a clip change,
 * then the rest as `outsideClipsResultProblem`.
 */
export function newIdsResultProblem(
  before: ProjectDoc,
  after: ProjectDoc,
  ctx: OperationContext,
  clips: ReadonlySet<string> = NO_CLIPS,
  tracks: ReadonlySet<string> = NO_CLIPS,
): Reason {
  return (
    clipResultProblem(before, after, clips, tracks, ctx) ??
    outsideClipsResultProblem(before, after, ctx)
  );
}
