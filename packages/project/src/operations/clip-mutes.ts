/**
 * Muted checks follow their clips (#15). A change that takes clips out of the project
 * (`removeClip`, `removeTrack`, `replaceClips`) takes those clips' entries out of `checks.muted` in
 * the same change (`withoutGoneMutes`), and its undo puts the clips and the entries back as they
 * were (`withMutesBack`, which wraps the plain undo in the internal `restoreRemoved`). So no entry
 * is left naming a clip that is gone, and a later clip given the same id (agents reuse ids such as
 * `title`) is never muted without anyone choosing it. An entry whose clip was already missing (a
 * hand edit) is left alone: validation reports it, and the user unmutes it.
 */
import { isObj, type Obj, tracksOf } from "./clips.js";
import { membersNow, withMembers } from "./members.js";
import type { OperationCall, ProjectDoc } from "./types.js";

/** The ids of every clip in the document. */
export function clipIdsOf(doc: ProjectDoc): Set<string> {
  const ids = new Set<string>();
  for (const t of tracksOf(doc))
    for (const c of t.clips) if (isObj(c) && typeof c.id === "string") ids.add(c.id);
  return ids;
}

/**
 * `doc` with its checks object's `list` member set to `list` (`undefined`, or an empty list, takes
 * it out, and the checks object too when nothing else is left in it).
 */
export function withCheckList(
  doc: ProjectDoc,
  checks: Obj,
  name: string,
  list: readonly unknown[] | undefined,
): ProjectDoc {
  const next = withMembers(checks, [
    { name, value: list !== undefined && list.length > 0 ? list : undefined },
  ]);
  return withMembers(doc, [
    { name: "checks", value: Object.keys(next).length > 0 ? next : undefined },
  ]);
}

/** `after` without the muted entries of the clips `before` had and `after` hasn't. */
export function withoutGoneMutes(before: ProjectDoc, after: ProjectDoc): ProjectDoc {
  const checks = after.checks;
  if (!isObj(checks) || !Array.isArray(checks.muted) || checks.muted.length === 0) return after;
  const left = clipIdsOf(after);
  const had = clipIdsOf(before);
  const gone = (e: unknown) =>
    isObj(e) && typeof e.clip === "string" && had.has(e.clip) && !left.has(e.clip);
  const kept = (checks.muted as unknown[]).filter((e) => !gone(e));
  if (kept.length === checks.muted.length) return after;
  return withCheckList(after, checks, "muted", kept);
}

/** The project's `checks` member as it is in `doc`, as `restoreRemoved` puts it back. */
export const checksNow = (doc: ProjectDoc) => membersNow(doc, ["checks"]);

/**
 * The undo of a change from `before` to `after` whose plain undo is `call`: `call` itself when
 * the change left `checks` as it was, else `call` wrapped so that it puts `checks` back too.
 */
export function withMutesBack(
  before: ProjectDoc,
  after: ProjectDoc,
  call: OperationCall,
): OperationCall {
  if (before.checks === after.checks) return call;
  return { type: "restoreRemoved", payload: { call, checks: checksNow(before) } };
}
