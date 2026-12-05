import { setMemberAt } from "../json-edit.js";
import type { OperationContext } from "./context.js";
import { getOperation } from "./registry.js";
import { assetPathsProblem, trackLockProblem } from "./rules.js";
import { sameDocument } from "./self-check.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

export { type AddAssetPayload, addAsset } from "./add-asset.js";
export { type AddClipPayload, addClip } from "./add-clip.js";
export { type AddModifierPayload, addModifier } from "./add-modifier.js";
export { type AddTrackPayload, addTrack } from "./add-track.js";
export { createOperationContext, type IdPrefix, type OperationContext } from "./context.js";
export { type MoveClipPayload, moveClip } from "./move-clip.js";
export { type MoveModifierPayload, moveModifier } from "./move-modifier.js";
export { type MuteCheckPayload, muteCheck } from "./mute-check.js";
export {
  getOperation,
  operationTypes,
  publicOperationTypes,
  registerOperation,
} from "./registry.js";
export { type RemoveAssetPayload, removeAsset } from "./remove-asset.js";
export { type RemoveClipPayload, removeClip } from "./remove-clip.js";
export { type RemoveKeyframePayload, removeKeyframe } from "./remove-keyframe.js";
export { type RemoveModifierPayload, removeModifier } from "./remove-modifier.js";
export { type RemoveTrackPayload, removeTrack } from "./remove-track.js";
export { type ReorderTracksPayload, reorderTracks } from "./reorder-tracks.js";
export { type ReplaceClipsPayload, replaceClips } from "./replace-clips.js";
export { type ReplaceDocumentPayload, replaceDocument } from "./replace-document.js";
export { type RestoreMembersPayload, restoreMembers } from "./restore-members.js";
export { type RestoreValuePayload, restoreValue } from "./restore-value.js";
export { type SetAnimatedPayload, setAnimated } from "./set-animated.js";
export { type SetClipGroupPayload, setClipGroup } from "./set-clip-group.js";
export { type SetClipMetaPayload, setClipMeta } from "./set-clip-meta.js";
export { type SetKeyframePayload, setKeyframe } from "./set-keyframe.js";
export { type SetModifierEnabledPayload, setModifierEnabled } from "./set-modifier-enabled.js";
export {
  isSettingId,
  MAX_PREF_BYTES,
  MAX_PREF_DEPTH,
  type SetProjectPrefPayload,
  setProjectPref,
} from "./set-project-pref.js";
export { type SetPropPayload, setProp } from "./set-prop.js";
export { type SetTrackMetaPayload, setTrackMeta } from "./set-track-meta.js";
export { type SplitClipPayload, splitClip } from "./split-clip.js";
export { type TrimClipPayload, trimClip } from "./trim-clip.js";
export type { Operation, OperationCall, ProjectDoc } from "./types.js";
export { type UnmuteCheckPayload, unmuteCheck } from "./unmute-check.js";
export { type UpdateSettingsPayload, updateSettings } from "./update-settings.js";

/**
 * Runs one operation on a parsed document: checks the payload's shape, then `validate`, then
 * `apply`, then `check` on the result. Returns the new document and the call that undoes it, or the reason it was refused.
 * The document given is never changed.
 */
export function applyOperation(
  doc: ProjectDoc,
  call: OperationCall,
  ctx: OperationContext,
): { doc: ProjectDoc; inverse: OperationCall } | OperationProblem {
  try {
    const op = getOperation(call.type);
    if (!op) return { problem: `Unknown operation "${call.type}"` };
    const parsed = op.schema.safeParse(call.payload);
    if (!parsed.success)
      return {
        problem: `Bad ${call.type} payload: ${parsed.error.issues[0]?.message ?? "wrong shape"}`,
      };
    const payload = parsed.data;
    const reason = op.validate(doc, payload, ctx);
    if (reason !== null) return { problem: reason };
    const next = op.apply(doc, payload, ctx);
    const broken = resultProblem(op, doc, payload, next, ctx);
    if (broken !== null) return { problem: broken };
    const inverse = op.invert(doc, payload, next);
    // hard rule 3: a change is made only if its undo would be accepted on the new document
    const undo = undoProblem(next, inverse, ctx);
    if (undo !== null) return undoImpossible(undo);
    return { doc: next, inverse };
  } catch (e) {
    return { problem: `${call.type} failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * The refusal of a change whose undo would be refused for `reason`: a clause is joined into one
 * sentence; a reason that is already whole sentences stands as written.
 */
function undoImpossible(reason: string): OperationProblem {
  const r = `${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;
  const problem = /[.!?]$/.test(reason)
    ? `This change couldn't be undone: ${r} Kinetic can't write it back, so fix it in project.json.`
    : `This change couldn't be undone: ${r}, so Kinetic can't write it back. Fix it in project.json.`;
  return { kind: "undo-impossible", problem };
}

/**
 * Runs several operations as one change: each on the document the one before it made. All or
 * nothing: if one is refused, the batch is refused with its reason (which call, when there are
 * several) and no document is returned. The undo calls come in reverse order, so running them as
 * a batch gives back the document before. Every call gets the same context, so ids made by one
 * call are never made again by the next.
 */
export function applyBatch(
  doc: ProjectDoc,
  calls: readonly OperationCall[],
  ctx: OperationContext,
): { doc: ProjectDoc; inverse: OperationCall[] } | OperationProblem {
  let current = doc;
  const inverse: OperationCall[] = [];
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i] as OperationCall;
    const r = applyOperation(current, call, ctx);
    if ("problem" in r) {
      if (calls.length === 1) return r;
      return { ...r, problem: `Change ${i + 1} of ${calls.length} (${call.type}): ${r.problem}` };
    }
    current = r.doc;
    inverse.unshift(r.inverse);
  }
  return { doc: current, inverse };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Why an operation was refused, in plain English for the log. `kind: "undo-impossible"`: the
 * change itself is fine, but its undo would be refused (hard rule 3), for example removing a
 * hand-written pref whose value Kinetic can't write back; the reason names it and says to fix it
 * in project.json. Every other refusal has no kind.
 */
export interface OperationProblem {
  problem: string;
  kind?: "undo-impossible";
}

/**
 * Why the document `apply` made breaks a rule, or null: the shared rules first (a locked track's
 * clips stay as they are, and a new or changed asset path is a safe relative one, unless the
 * operation records an `outsideChange`), then the operation's own `check`.
 */
function resultProblem(
  op: Operation<unknown>,
  before: ProjectDoc,
  payload: unknown,
  after: ProjectDoc,
  ctx: OperationContext,
): string | null {
  const shared = op.outsideChange
    ? null
    : (trackLockProblem(before, after) ?? assetPathsProblem(before, after));
  return shared ?? op.check?.(before, payload, after, ctx) ?? null;
}

/**
 * The reason `call` would be refused on `doc`, or null: its shape, `validate`, then `apply` and
 * `check` on the result, as `applyOperation` runs it (the undo's own undo is not checked again).
 */
function undoProblem(doc: ProjectDoc, call: OperationCall, ctx: OperationContext): string | null {
  const op = getOperation(call.type);
  if (!op) return `unknown operation "${call.type}"`;
  const parsed = op.schema.safeParse(call.payload);
  if (!parsed.success) return parsed.error.issues[0]?.message ?? "wrong shape";
  const reason = op.validate(doc, parsed.data, ctx);
  if (reason !== null) return reason;
  try {
    const next = op.apply(doc, parsed.data, ctx);
    return resultProblem(op, doc, parsed.data, next, ctx);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * Edits under one object past this many are replaced by one edit of the whole object: each edit
 * parses and scans the whole file again, so 1000 key edits on a large file would freeze main.
 */
export const MAX_EDITS_PER_OBJECT = 8;

type Edit = { path: string[]; value: unknown };

/**
 * Whether editing `a` key by key gives `b`'s key order: a changed key stays where it is, a removed
 * one goes, a new one is added last. If not, the object is replaced whole.
 */
function keyEditsKeepOrder(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const kept = Object.keys(a).filter((k) => Object.hasOwn(b, k));
  const added = Object.keys(b).filter((k) => !Object.hasOwn(a, k));
  const want = Object.keys(b);
  const got = [...kept, ...added];
  return got.length === want.length && got.every((k, i) => k === want[i]);
}

/**
 * The member edits that turn `a` into `b`: where both are objects, only the keys that differ, all
 * the way down (at most `MAX_EDITS_PER_OBJECT` under one object, else that object whole);
 * anything else is replaced whole. It recurses only where both sides are objects that differ.
 */
function diff(a: Record<string, unknown>, b: Record<string, unknown>, path: string[]): Edit[] {
  const out: Edit[] = [];
  for (const k of Object.keys(a)) {
    if (!Object.hasOwn(b, k)) out.push({ path: [...path, k], value: undefined });
  }
  for (const k of Object.keys(b)) {
    const had = Object.hasOwn(a, k);
    const x = a[k];
    const y = b[k];
    // key order counts: an object the file holds in another order is rewritten in the new one
    if (had && sameDocument(x, y)) continue;
    if (had && isObject(x) && isObject(y)) {
      const inner = keyEditsKeepOrder(x, y) ? diff(x, y, [...path, k]) : undefined;
      if (!inner || inner.length > MAX_EDITS_PER_OBJECT) out.push({ path: [...path, k], value: y });
      else out.push(...inner);
    } else out.push({ path: [...path, k], value: y });
  }
  return out;
}

/**
 * Runs one operation on the text of project.json and writes back only what changed: each member
 * whose value changed (down to the one key inside `prefs`) is rewritten through the minimal JSON
 * edit, every other byte stays as the user wrote it. Refuses text that is not a JSON object or
 * that has a key twice where the edit goes. The result is checked: it must parse to exactly the
 * operation's document, key order included, or nothing is returned but the reason.
 */
export function applyOperationToText(
  text: string,
  call: OperationCall,
  ctx: OperationContext,
): { text: string; inverse: OperationCall } | OperationProblem {
  const src = text.startsWith("﻿") ? text.slice(1) : text;
  let doc: unknown;
  try {
    doc = JSON.parse(src);
  } catch {
    return { problem: "project.json is not valid JSON" };
  }
  if (!isObject(doc)) return { problem: "project.json is not a JSON object" };
  const r = applyOperation(doc, call, ctx);
  if ("problem" in r) return r;

  let edits: Edit[];
  try {
    edits = diff(doc, r.doc, []);
  } catch {
    return { problem: "The change is nested too deep to write" };
  }
  let out = text;
  for (const e of edits) {
    const step = setMemberAt(out, e.path, e.value);
    if ("problem" in step) return step;
    out = step.text;
  }
  // the self-check: the values and the key order must be exactly the operation's document
  let written: unknown;
  try {
    written = JSON.parse(out.startsWith("﻿") ? out.slice(1) : out);
  } catch {
    return { problem: "The edit didn't give valid JSON; nothing was written" };
  }
  if (!sameDocument(written, r.doc))
    return { problem: "The edit didn't give the expected file; nothing was written" };
  return { text: out, inverse: r.inverse };
}
