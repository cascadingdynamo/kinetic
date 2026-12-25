import {
  MAX_JSON_DEPTH,
  MAX_PAYLOAD_DEPTH,
  named,
  pathText,
  quoted,
  type Sentence,
  say,
  tooDeepAt,
  tooDeepProblem,
  uncapitalized,
  zodSays,
} from "@kinetic/engine";
import { holdsUnwritableNumber } from "../plain-json.js";
import { problemKey } from "../problem-place.js";
import { writeDocumentChange } from "../text-diff.js";
import {
  changedValues,
  isKeyFrameLeaf,
  type Touched,
  touchedValues,
  touchesCover,
  touchesOverlap,
  undoFootprint,
  undoReach,
} from "../touched.js";
import { checkedProjectLength } from "../validate.js";
import { cachedCheck, withCheckCache } from "./check-cache.js";
import { tracksOf } from "./clips.js";
import type { OperationContext } from "./context.js";
import { placedAsIn } from "./neighbours.js";
import { asRefusal, type Reason, type Refusal, reasonText, schemaRefusal } from "./refusal.js";
import { getOperation } from "./registry.js";
import { reorderTracks } from "./reorder-tracks.js";
import { valueUndoCall } from "./restore-values.js";
import { assetPathsProblem, errorsOf, trackLockProblem } from "./rules.js";
import { firstDifference, sameDocument } from "./self-check.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

export { aboutProblems, type FieldSchema, payloadFields, UNIT_WORDS } from "./about.js";
export { type AddAssetPayload, addAsset } from "./add-asset.js";
export { type AddClipPayload, addClip } from "./add-clip.js";
export { type AddMarkerPayload, addMarker } from "./add-marker.js";
export { type AddModifierPayload, addModifier } from "./add-modifier.js";
export { type AddTrackPayload, addTrack } from "./add-track.js";
export {
  createOperationContext,
  type IdPrefix,
  type OperationContext,
  recordingContext,
  seededContext,
} from "./context.js";
export { exampleProject } from "./example-project.js";
export { type MoveClipPayload, moveClip } from "./move-clip.js";
export { type MoveClipsPayload, moveClips } from "./move-clips.js";
export { type MoveMarkerPayload, moveMarker } from "./move-marker.js";
export { type MoveModifierPayload, moveModifier } from "./move-modifier.js";
export { type MuteCheckPayload, muteCheck } from "./mute-check.js";
export {
  asRefusal,
  type Conflict,
  closest,
  isRefusal,
  MAX_REFUSAL_LENGTH,
  notFound,
  REFUSAL_RULES,
  type Reason,
  type Refusal,
  type RefusalRule,
  reasonText,
  refusalLint,
  schemaRefusal,
} from "./refusal.js";
export {
  getOperation,
  operationTypes,
  publicOperationTypes,
  registerOperation,
} from "./registry.js";
export { type RemoveAssetPayload, removeAsset } from "./remove-asset.js";
export { type RemoveClipPayload, removeClip } from "./remove-clip.js";
export { type RemoveKeyframePayload, removeKeyframe } from "./remove-keyframe.js";
export { type RemoveMarkerPayload, removeMarker } from "./remove-marker.js";
export { type RemoveModifierPayload, removeModifier } from "./remove-modifier.js";
export { type RemoveTrackPayload, removeTrack } from "./remove-track.js";
export { type ReorderTracksPayload, reorderTracks } from "./reorder-tracks.js";
export { type ReplaceClipsPayload, replaceClips } from "./replace-clips.js";
export { type ReplaceDocumentPayload, replaceDocument } from "./replace-document.js";
export { type RestoreAssetPayload, restoreAsset } from "./restore-asset.js";
export { type RestoreMembersPayload, restoreMembers } from "./restore-members.js";
export { type RestorePrefPayload, restorePref } from "./restore-pref.js";
export { type RestoreRemovedPayload, restoreRemoved } from "./restore-removed.js";
export {
  type RestoreTimingPayload,
  restoreTiming,
  restoreTimingCall,
} from "./restore-timing.js";
export { type RestoreValuePayload, restoreValue } from "./restore-value.js";
export { type RestoreValuesPayload, restoreValues, valueUndoCall } from "./restore-values.js";
export { type SetAnimatedPayload, setAnimated } from "./set-animated.js";
export { type SetAssetPathPayload, setAssetPath } from "./set-asset-path.js";
export { type SetAudioClipPayload, setAudioClip } from "./set-audio-clip.js";
export { type SetClipGroupPayload, setClipGroup } from "./set-clip-group.js";
export { type SetClipMetaPayload, setClipMeta } from "./set-clip-meta.js";
export { type SetKeyframePayload, setKeyframe } from "./set-keyframe.js";
export { type SetMarkerNamePayload, setMarkerName } from "./set-marker-name.js";
export { type SetModifierEnabledPayload, setModifierEnabled } from "./set-modifier-enabled.js";
export {
  isSettingId,
  MAX_PREF_BYTES,
  MAX_PREF_DEPTH,
  prefCallOf,
  type SetProjectPrefPayload,
  setProjectPref,
} from "./set-project-pref.js";
export { type SetPropPayload, setProp } from "./set-prop.js";
export { type SetTrackMetaPayload, setTrackMeta } from "./set-track-meta.js";
export { type SplitClipPayload, splitClip } from "./split-clip.js";
export { type TrimClipPayload, trimClip } from "./trim-clip.js";
export {
  type Operation,
  type OperationAbout,
  type OperationCall,
  type OperationRefusal,
  type ProjectDoc,
  VERIFY_KINDS,
  type VerifyKind,
} from "./types.js";

export { unknownMember } from "./unknown-member.js";
export { type UnmuteCheckPayload, unmuteCheck } from "./unmute-check.js";
export { FPS_RANGE, type UpdateSettingsPayload, updateSettings } from "./update-settings.js";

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
  return withCheckCache(() => applyOnce(doc, call, ctx));
}

function applyOnce(
  doc: ProjectDoc,
  call: OperationCall,
  ctx: OperationContext,
): { doc: ProjectDoc; inverse: OperationCall } | OperationProblem {
  try {
    const op = getOperation(call.type);
    if (!op)
      return refused({
        code: "operation.unknown",
        message: say`There is no operation ${quoted(call.type)}`,
      });
    // a payload nested too deep would overflow the walks after it (#263)
    const deep = tooDeepProblem(call.payload, say`The payload`, MAX_PAYLOAD_DEPTH);
    if (deep !== null) return refused({ code: `${call.type}.tooDeep`, message: deep });
    const parsed = op.schema.safeParse(call.payload);
    if (!parsed.success) {
      const r = schemaRefusal(call.type, parsed.error);
      const example = op.about?.example;
      return refused(
        example === undefined ? r : { ...r, accepted: { type: call.type, payload: example } },
      );
    }
    const payload = parsed.data;
    const reason = op.validate(doc, payload, ctx);
    if (reason !== null) return refused(asRefusal(call.type, reason));
    const next = op.apply(doc, payload, ctx);
    const broken = resultProblem(op, doc, payload, next, ctx);
    if (broken !== null) return refused(asRefusal(call.type, broken));
    const inverse = op.invert(doc, payload, next);
    // hard rule 3: a change is made only if its undo gives back the document it started from
    const undo = undoProblem(doc, next, inverse, ctx);
    if (undo !== null) return undoImpossible(call.type, undo);
    return { doc: next, inverse };
  } catch (e) {
    // the message only: a stack never reaches an agent
    return refused({
      code: `${call.type}.failed`,
      message: say`${named(call.type)} failed: ${quoted(e instanceof Error ? e.message : String(e))}`,
    });
  }
}

/** The problem of a refusal: its message as the plain text, and the refusal itself. */
const refused = (refusal: Refusal): OperationProblem => ({ problem: refusal.message, refusal });

/**
 * The refusal of a change whose undo would be refused for `reason`: a clause is joined into one
 * sentence; a reason that is already whole sentences stands as written.
 */
function undoImpossible(type: string, reason: Sentence): OperationProblem {
  const r = uncapitalized(reason);
  const problem = /[.!?]$/.test(reason)
    ? say`This change couldn't be undone: ${r} Kinetic can't write it back, so fix it in project.json.`
    : say`This change couldn't be undone: ${r}, so Kinetic can't write it back. Fix it in project.json.`;
  return {
    kind: "undo-impossible",
    problem,
    refusal: { code: `${type}.undoImpossible`, message: problem },
  };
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
  o: ApplyBatchOptions = {},
): { doc: ProjectDoc; inverse: OperationCall[] } | OperationProblem {
  return withCheckCache(() => {
    // Main writes an exact Undo's kept bytes verbatim. Check those even when the calls succeed.
    if (o.returnsTo !== undefined) {
      const invalid = lengthProblem(o.returnsTo) ?? lengthProblem(doc);
      if (invalid) return textProblem("project.invalidLength", invalid);
    }
    let r = batchOnce(doc, calls, ctx);
    if ("problem" in r) {
      if (o.returnsTo !== undefined) r = givesBack(doc, calls, ctx, o.returnsTo) ?? r;
      else if (o.judgedBy !== undefined) r = bringsBack(doc, calls, ctx, o.judgedBy) ?? r;
    }
    if ("problem" in r) return r;
    const perCall = o.step === "undo" || o.step === "redo";
    for (const [index, step] of r.steps.entries()) {
      // History slices by input count. A no-op needs an empty inverse in its own slot.
      if (perCall && sameDocument(step.before, step.after))
        step.undo = valueUndoCall(step.before, step.after);
      o.inverseOrigins?.set(step.undo, index);
    }
    const inverse = perCall
      ? r.steps.map((s) => s.undo).reverse()
      : netUndo(doc, r.doc, r.steps, ctx);
    return { doc: r.doc, inverse };
  });
}

/** What a batch may know besides its calls. */
export interface ApplyBatchOptions {
  /** Undo and Redo can combine separate History entries whose changes cancel each other. */
  step?: "change" | "undo" | "redo";
  /** A writer checking individual inverses can look up the forward call that made each one.
      A direct inverse of the batch as a whole has no single originating call. */
  inverseOrigins?: Map<OperationCall, number>;
  /**
   * The document an undo (or redo) returns to, when the caller holds it: main, from the bytes it
   * kept of the change being undone (never from the page), and only with the very undo calls it
   * issued with those bytes (`issued.exactFor`): with any other calls the batch could write any
   * document main once held. With a usable timeline length, a batch whose result is exactly
   * this document can give back even its old errors (#259).
   */
  returnsTo?: ProjectDoc;
  /**
   * The document from before the change being undone (or, for a redo, the one it returns to),
   * when the file has moved on since so `returnsTo` can't be given: main's kept bytes of it, and
   * only with the very undo calls it issued with them, as `returnsTo`. A batch its own rules
   * refuse may still add back exactly the errors this document had (by code and stable place,
   * `problemKey`), nothing new; the shared rules (a lock, an asset path, the depth) still hold
   * (review r3 R-I2).
   */
  judgedBy?: ProjectDoc;
}

/**
 * The batch run plainly (each call's shape, then `apply`; no rule judges what it puts back) when
 * its result is exactly `returnsTo`, with its undo calls; else null. Each call's own undo must
 * give back the document before it (hard rule 3), so the redo works the same way.
 */
function givesBack(
  doc: ProjectDoc,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  returnsTo: ProjectDoc,
): { doc: ProjectDoc; steps: Step[] } | null {
  let current = doc;
  const steps: Step[] = [];
  try {
    for (const call of calls) {
      const op = getOperation(call.type);
      const parsed = op?.schema.safeParse(call.payload);
      if (!op || !parsed?.success) return null;
      const next = op.apply(current, parsed.data, ctx);
      const inv = op.invert(current, parsed.data, next);
      if (undoProblem(current, next, inv, ctx) !== null) return null;
      steps.push({ before: current, after: next, undo: inv });
      current = next;
    }
  } catch {
    return null;
  }
  return firstDifference(current, returnsTo) === null ? { doc: current, steps } : null;
}

/**
 * The batch run plainly (each call's shape, `apply`, the shared rules and its own undo check)
 * when every error its result has was in `doc` or in `judgedBy`, by code and stable place, with
 * its undo calls; else null (`ApplyBatchOptions.judgedBy`).
 */
function bringsBack(
  doc: ProjectDoc,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  judgedBy: ProjectDoc,
): { doc: ProjectDoc; steps: Step[] } | null {
  let current = doc;
  const steps: Step[] = [];
  try {
    for (const call of calls) {
      const op = getOperation(call.type);
      const parsed = op?.schema.safeParse(call.payload);
      if (!op || !parsed?.success) return null;
      const next = op.apply(current, parsed.data, ctx);
      if (sharedProblem(op, current, next) !== null) return null;
      const inv = op.invert(current, parsed.data, next);
      if (undoProblem(current, next, inv, ctx) !== null) return null;
      steps.push({ before: current, after: next, undo: inv });
      current = next;
    }
  } catch {
    return null;
  }
  const had = new Set(
    [doc, judgedBy].flatMap((d) => errorsOf(d, ctx).map((p) => problemKey(d, p))),
  );
  const result = current;
  return errorsOf(result, ctx).every((p) => had.has(problemKey(result, p)))
    ? { doc: result, steps }
    : null;
}

function batchOnce(
  doc: ProjectDoc,
  calls: readonly OperationCall[],
  ctx: OperationContext,
): { doc: ProjectDoc; steps: Step[] } | OperationProblem {
  let current = doc;
  const steps: Step[] = [];
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i] as OperationCall;
    const r = applyOperation(current, call, ctx);
    if ("problem" in r) {
      if (calls.length === 1) return r;
      return {
        ...r,
        problem: say`Change ${i + 1} of ${calls.length} (${named(call.type)}): ${r.problem}`,
        at: { index: i, reason: r.problem },
      };
    }
    steps.push({ before: current, after: r.doc, undo: r.inverse });
    current = r.doc;
  }
  return { doc: current, steps };
}

/** One call of a batch: the document before and after it, and its undo. */
interface Step {
  before: ProjectDoc;
  after: ProjectDoc;
  undo: OperationCall;
}

/**
 * A batch's undo calls, the last call's first. They may write only what the whole batch changed
 * from `doc` to `result` (and what `undoReach` names, which the history checks too): a call's undo
 * writes back what that call changed, so a call whose change the batch took back again (one that
 * changed nothing, a reorder and its reverse) would leave an undo that takes back a later change
 * of the same values unseen (#78 P1). Try just the calls that changed only what the batch changed,
 * then all calls that contributed to the result (each first with items put back beside their
 * neighbours in `doc`), then a direct inverse of the net change.
 * Each candidate must give back `doc` exactly. If none works, History checks everything the
 * original inverses restore (`undoReach`).
 */
function netUndo(
  doc: ProjectDoc,
  result: ProjectDoc,
  steps: readonly Step[],
  ctx: OperationContext,
): OperationCall[] {
  const real = steps.filter((s) => !sameDocument(s.before, s.after)).reverse();
  const all = real.map((s) => s.undo);
  if (real.length < 2) return all;
  const net = changedValues(doc, result);
  const within: OperationCall[] = [];
  const kept: OperationCall[] = [];
  for (const s of real) {
    const changed = changedValues(s.before, s.after);
    if (touchesCover(net, changed)) within.push(s.undo);
    else if (!touchesOverlap(net, changed)) continue;
    kept.push(s.undo);
  }
  for (const calls of kept.length === within.length ? [within] : [within, kept]) {
    // first beside the neighbours each item had before the batch, not ones the batch itself
    // moved, so History asks when one of those is taken out since
    const placed = calls.map((c) => placedAsIn(doc, c));
    const moved = placed.some((c, i) => c !== calls[i]);
    if (moved && writesWithin(result, doc, placed, net, ctx)) return placed;
    // each call's undo was checked as it was made: no replay, which doubles a long batch's time
    if (within.length === real.length) return all;
    if (writesWithin(result, doc, calls, net, ctx)) return calls;
  }
  // An item restored in the same batch may leave only a reorder or a name change. A value
  // inverse must not reach a whole list, or depend on timing (a move carries future keys).
  const one = sameDocument(net, [{ path: ["tracks", "#order"] }])
    ? reorderTracks.invert(doc, { order: tracksOf(result).map((t) => t.id) }, result)
    : valueUndoCall(doc, result);
  const back = [one];
  return touchesCover(net, undoFootprint([], back)) && writesWithin(result, doc, back, net, ctx)
    ? back
    : all;
}

/** What `call` wrote absolutely of `wrote`: a move's keys ride its clip, by the move's frames. */
const absolute = (call: OperationCall, wrote: Touched[]): Touched[] =>
  call.type !== "moveClip"
    ? wrote
    : wrote.filter(
        (t) =>
          !(
            "path" in t &&
            t.clip === (call.payload as { clip?: unknown }).clip &&
            isKeyFrameLeaf(t.path)
          ),
      );

/** Whether `calls` take `from` back to `to`, each writing only values in `net` or its own
    `undoReach`. */
function writesWithin(
  from: ProjectDoc,
  to: ProjectDoc,
  calls: readonly OperationCall[],
  net: readonly Touched[],
  ctx: OperationContext,
): boolean {
  // an undo carries every id it needs, and the caller's id source (the page's recording) stays as it was
  const quiet: OperationContext = {
    ...ctx,
    newId: () => {
      throw new Error("An undo makes no ids");
    },
  };
  let d = from;
  try {
    for (const c of calls) {
      const r = applyOperation(d, c, quiet);
      if ("problem" in r) return false;
      if (!touchesCover([...net, ...undoReach([c])], absolute(c, changedValues(d, r.doc))))
        return false;
      d = r.doc;
    }
  } catch {
    return false;
  }
  return firstDifference(d, to) === null;
}

const textProblem = (code: string, message: Sentence): OperationProblem =>
  refused({ code, message });

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Why an operation was refused, in plain English for the log, and as a `Refusal` for agents. `kind: "undo-impossible"`: the
 * change itself is fine, but its undo would be refused (hard rule 3), for example removing a
 * hand-written pref whose value Kinetic can't write back; the reason names it and says to fix it
 * in project.json. Every other refusal has no kind.
 */
export interface OperationProblem {
  /** The refusal's message (in a batch of more than one call, prefixed with which call). */
  problem: Sentence;
  /** The refusal itself (refusal.ts): its code, message, field and what would be accepted. In a
      batch, the refused call's own. */
  refusal: Refusal;
  kind?: "undo-impossible";
  /** In a batch of more than one call: which call was refused (from 0) and its own reason. */
  at?: { index: number; reason: Sentence };
}

/** The frame rate `doc`'s settings hold, if any. */
function fpsOf(doc: ProjectDoc): unknown {
  const s = doc.settings;
  return typeof s === "object" && s !== null && !Array.isArray(s)
    ? (s as { fps?: unknown }).fps
    : undefined;
}

/**
 * Why the document `apply` made breaks a rule, or null: the shared rules first (a locked track's
 * clips stay as they are, and a new or changed asset path is a safe relative one, unless the
 * operation records an `outsideChange`; an internal undo that `putsBackAssets` skips the path
 * rule only; a frame rate change by an operation that `rescalesTiming` skips the lock rule
 * only), then the operation's own `check`.
 */
function resultProblem(
  op: Operation<unknown>,
  before: ProjectDoc,
  payload: unknown,
  after: ProjectDoc,
  ctx: OperationContext,
): Reason {
  return (
    sharedRulesProblem(op, before, after) ??
    op.check?.(before, payload, after, ctx) ??
    depthProblem(after)
  );
}

/** Scoped checks can leave clips out. Both the result and its Undo need the real end. */
function lengthProblem(doc: ProjectDoc): Sentence | null {
  return cachedCheck(doc, "length", () => {
    const length = checkedProjectLength(doc);
    return typeof length === "number" ? null : length;
  });
}

/** The shared rules of `resultProblem`, without the operation's own `check`. */
function sharedRulesProblem(op: Operation<unknown>, before: ProjectDoc, after: ProjectDoc): Reason {
  const invalid = lengthProblem(after) ?? lengthProblem(before);
  if (invalid) return invalid;
  const rateChanged = op.rescalesTiming === true && fpsOf(before) !== fpsOf(after);
  return op.outsideChange
    ? null
    : ((rateChanged ? null : trackLockProblem(before, after)) ??
        (op.putsBackAssets ? null : assetPathsProblem(before, after)));
}

/** What it writes must load again (#263: parseProjectText refuses a file nested deeper). */
const depthProblem = (after: ProjectDoc): Sentence | null =>
  tooDeepAt(after, MAX_JSON_DEPTH) === null
    ? null
    : say`the project would be nested too deep (over ${MAX_JSON_DEPTH} levels)`;

/** Every shared rule and the depth, never the operation's own `check` (`bringsBack`). */
const sharedProblem = (op: Operation<unknown>, before: ProjectDoc, after: ProjectDoc): Reason =>
  sharedRulesProblem(op, before, after) ?? depthProblem(after);

/**
 * Why `call`, the undo of the change from `before` to `after`, couldn't undo it, or null (hard
 * rule 3). The undo is judged against the document it returns to (#259): one whose result is
 * exactly `before` is always allowed, even when `before` was already broken (a hand-written
 * asset, clip or pref the change removed or fixed), since all it brings back is what the file
 * held; nothing in it is new. Any other undo is refused (#261): with the reason its own rules
 * give on `after` (its shape, `validate`, then the shared rules and `check` on its result), else
 * that it wouldn't give the project back as it was. So `invert`'s contract (the undo gives back
 * the document exactly, key order included) is checked on every change, not only in its tests.
 */
function undoProblem(
  before: ProjectDoc,
  after: ProjectDoc,
  call: OperationCall,
  ctx: OperationContext,
): Sentence | null {
  const op = getOperation(call.type);
  if (!op) return say`unknown operation ${quoted(call.type)}`;
  const parsed = op.schema.safeParse(call.payload);
  const issue = parsed.success ? undefined : parsed.error.issues[0];
  if (!parsed.success) return issue ? zodSays(issue) : say`wrong shape`;
  let back: ProjectDoc;
  try {
    back = op.apply(after, parsed.data, ctx);
  } catch (e) {
    return say`${quoted(e instanceof Error ? e.message : String(e))}`;
  }
  const differs = firstDifference(back, before);
  // a value JSON can't write (1e400 reads as Infinity) can't be put back, however exactly
  if (differs === null && !holdsUnwritableNumber(parsed.data)) return null;
  const reason = op.validate(after, parsed.data, ctx);
  if (reason !== null) return reasonText(reason);
  const broken = resultProblem(op, after, parsed.data, back, ctx);
  if (broken !== null) return reasonText(broken);
  const where = differs !== null && differs.length > 0 ? say` (at ${pathText(differs)})` : "";
  return say`it wouldn't give back the project as it was${where}`;
}

/**
 * Runs one operation on the text of project.json and writes back only what changed, through the
 * text diff (`text-diff.ts`): each member whose value changed (down to the one key inside
 * `prefs`), and each item of a list matched by id (added, removed, moved as its own bytes, or
 * edited in place), is rewritten through the minimal JSON edit; every other byte stays as the
 * user wrote it. Refuses text that is not a JSON object or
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
    doc = JSON.parse(src) as unknown;
  } catch {
    return textProblem("project.notJson", say`project.json is not valid JSON`);
  }
  if (!isObject(doc))
    return textProblem("project.notObject", say`project.json is not a JSON object`);
  const deep = tooDeepProblem(doc, say`project.json`, MAX_JSON_DEPTH);
  if (deep !== null) return textProblem("project.tooDeep", deep);
  const r = applyOperation(doc, call, ctx);
  if ("problem" in r) return r;

  const w = writeDocumentChange(text, doc, r.doc);
  if ("problem" in w) return textProblem("project.writeFailed", w.problem);
  return { text: w.text, inverse: r.inverse };
}

/**
 * Runs a batch (`applyBatch`: all or nothing, the undo calls in reverse order) on the text of
 * project.json and writes back only what changed, as `applyOperationToText` does, with the self-
 * check. Also gives the values the batch touched (`touchedValues`): none when it changed nothing,
 * and then the text given comes back as it was; and the documents before and after, for a
 * `ChangeResult` (change-result.ts).
 */
export function applyBatchToText(
  text: string,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  o: ApplyBatchOptions = {},
):
  | {
      text: string;
      inverse: OperationCall[];
      touched: Touched[];
      before: ProjectDoc;
      after: ProjectDoc;
    }
  | OperationProblem {
  const src = text.startsWith("\uFEFF") ? text.slice(1) : text;
  let doc: unknown;
  try {
    doc = JSON.parse(src) as unknown;
  } catch {
    return textProblem("project.notJson", say`project.json is not valid JSON`);
  }
  if (!isObject(doc))
    return textProblem("project.notObject", say`project.json is not a JSON object`);
  const deep = tooDeepProblem(doc, say`project.json`, MAX_JSON_DEPTH);
  if (deep !== null) return textProblem("project.tooDeep", deep);
  const r = applyBatch(doc, calls, ctx, o);
  if ("problem" in r) return r;
  const touched = touchedValues(doc, r.doc);
  const docs = { before: doc, after: r.doc };
  if (touched.length === 0) return { text, inverse: r.inverse, touched, ...docs };
  const w = writeDocumentChange(text, doc, r.doc);
  if ("problem" in w) return textProblem("project.writeFailed", w.problem);
  return { text: w.text, inverse: r.inverse, touched, ...docs };
}
