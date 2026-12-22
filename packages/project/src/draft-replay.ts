/** Record a proposal and rebuild a selection from the latest project. */
import { type Sentence, say } from "@kinetic/engine";
import { assetUses } from "./asset-uses.js";
import {
  changedSince,
  clashOf,
  followMoves,
  staleCalls,
  unfollowed,
  type Value,
  valueAt,
  withFrameRate,
} from "./conflicts.js";
import { dependence, type Ran } from "./draft-independence.js";
import {
  applyBatch,
  type OperationCall,
  type OperationContext,
  type OperationProblem,
  type ProjectDoc,
  prefCallOf,
  publicOperationTypes,
  recordingContext,
  seededContext,
  unknownMember,
} from "./operations/index.js";
import { isReason } from "./operations/refusal.js";
import { sameDocument } from "./operations/self-check.js";
import { locateValue, valueDef } from "./operations/values.js";
import {
  clashesWith,
  clashing,
  FPS,
  isShiftMarker,
  mergeTouched,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoReach,
} from "./touched.js";

type Field = Value & { current: unknown; proposed: unknown };
interface RecordedStep {
  call: OperationCall;
  ids?: readonly string[];
}
interface DraftStep extends RecordedStep {
  /** A conflict is selectable only for the exact comparison the creator saw. */
  choice?: "skip" | Field;
}
type Omitted =
  | { status: "unchanged" | "skipped" }
  | { status: "blocked"; reason: Sentence }
  | { status: "conflict"; field: Field };
type Selected = { status: "selected"; field?: Field };
type Change = Omitted | Selected;

function problem(message: Sentence): OperationProblem {
  return { problem: message, refusal: { code: "arguments.badValue", message } };
}

// The ordinary seed queue can fall back to a fresh id. A draft must keep its
// recorded identities, including the ones a later call refers to.
function run(
  doc: ProjectDoc,
  calls: OperationCall[],
  ids: readonly string[],
  ctx: OperationContext,
) {
  const pinned = recordingContext(
    seededContext(
      {
        ...ctx,
        newId() {
          throw new Error("A recorded draft id is missing or already in use.");
        },
      },
      ids,
    ),
  );
  const result = applyBatch(doc, calls, pinned.ctx);
  if ("problem" in result) return result;
  return sameDocument(pinned.ids, ids) ? result : problem(say`The draft used different ids.`);
}

// A single clip value can be compared, and offered where the creator changed it too. Its inverse
// names the whole value, including keys the forward edit didn't write. Any other change goes in
// only where it is independent of what differs (draft-independence.ts).
function review(
  call: OperationCall,
  changed: Touched[],
  omitted: Touched[],
  made: Ran,
  now: Ran,
  ctx: OperationContext,
): Omitted | null {
  if (!changed.length && !omitted.length) return null;
  const { before, after } = now;
  const reach = undoReach(now.inverse);
  const field = reach[0];
  const target =
    reach.length === 1 &&
    field &&
    "clip" in field &&
    touchedValues(before, after).every((v) => touchesOverlap([v], reach))
      ? locateValue(after, field.clip, field.path)
      : null;
  if (!target || isReason(target) || !field || !("clip" in field))
    return dependence(call, [...changed, ...omitted], made, now, ctx)
      ? { status: "blocked", reason: say`It depends on something that is different now.` }
      : null;
  // An id can still validate after its asset was replaced. Both sides of the
  // comparison depend on the referenced assets, including keys and nested values.
  const definition = valueDef(after, target, ctx);
  if (typeof definition === "string") return { status: "blocked", reason: definition };
  const current = valueAt(before, field);
  const proposed = target.value;
  const references = [current, proposed]
    .flatMap((value) =>
      assetUses(definition.def, value === undefined ? definition.fallback : value, []),
    )
    .map(({ id }) => ({ path: ["assets", id] }));
  if (touchesOverlap(changed, references) || touchesOverlap(omitted, references))
    return { status: "blocked", reason: say`A referenced asset changed or was omitted.` };
  const planned = withFrameRate(reach, [before, after], ctx);
  // Only a whole move can carry keys across changed clip timing. A trim, even
  // combined with a move, must not leave a key on a different content frame.
  if (touchesOverlap(planned, [FPS])) {
    const timing = changed.filter(
      (t) =>
        "clip" in t &&
        t.clip === field.clip &&
        touchesOverlap(withFrameRate([t], [before, after], ctx), [FPS]),
    );
    if (clashesWith(timing, changed) || touchesOverlap(timing, omitted))
      return { status: "blocked", reason: say`The clip timing changed.` };
  }
  const conflicts = clashOf(changed, planned);
  if (!conflicts.length) return null;
  if (
    !sameDocument(conflicts, reach) ||
    typeof current === "object" ||
    typeof proposed === "object"
  )
    return { status: "blocked", reason: say`The target changed.` };
  return { status: "conflict", field: { ...field, current, proposed } };
}

function plan(
  { call, ids = [], choice }: DraftStep,
  changed: Touched[],
  omitted: Touched[],
  made: Ran,
  candidate: ProjectDoc,
  ctx: OperationContext,
): Omitted | (Selected & { call: OperationCall; doc: ProjectDoc }) {
  const next = followMoves([call], changed)?.calls[0];
  if (!next) return { status: "blocked", reason: say`The timing changed.` };
  const trial = run(candidate, [next], ids, ctx);
  if ("problem" in trial) return { status: "blocked", reason: trial.problem };
  if (sameDocument(candidate, trial.doc)) return { status: "unchanged" };
  const change = review(
    call,
    changed,
    omitted,
    made,
    { before: candidate, after: trial.doc, inverse: trial.inverse },
    ctx,
  );
  if (change) {
    if (change.status === "conflict" && sameDocument(choice, change.field))
      return { status: "selected", field: change.field, call: next, doc: trial.doc };
    return change;
  }
  if (choice) return { status: "blocked", reason: say`The reviewed comparison changed.` };
  return { status: "selected", call: next, doc: trial.doc };
}

/**
 * Supply the exact draft view the author saw, including any prior steps.
 * Append only the returned steps. An empty result needs no draft write.
 */
export function stageDraft(
  view: ProjectDoc,
  calls: readonly OperationCall[],
  ctx: OperationContext,
) {
  const added: RecordedStep[] = [];
  const steps = calls.map((call) => ({ call }));
  const result = replay(view, view, steps, ctx, [], added);
  if ("problem" in result) return result;
  return { doc: result.doc, steps: result.calls.length ? added : [] };
}

// Only the live diff moves keys. One marker per clip identifies the values
// carried by a move even when successive observations add up to zero.
function oneMovePerClip(observed: readonly Touched[]) {
  const moved = new Set<string>();
  return observed.filter((t) => {
    if (!isShiftMarker(t) || !("clip" in t)) return true;
    if (moved.has(t.clip)) return false;
    moved.add(t.clip);
    return true;
  });
}

/** Keep each edit separate until its move markers have been checked against hand edits. */
export function draftObservations(
  base: ProjectDoc,
  current: ProjectDoc,
  previous: readonly Touched[],
  edits: readonly (readonly Touched[])[] = [],
) {
  const live = changedSince(base, current);
  if (!previous.length && !edits.length) return live;
  let seen = oneMovePerClip(previous);
  for (const edit of [...edits, live]) {
    // Dropping a move marker leaves its start and key frames as individual conflicts.
    const fields = oneMovePerClip(mergeTouched(seen, edit));
    // Use an empty diff to deduplicate and cap the retained fields without counting a move twice.
    seen = changedSince(base, base, fields);
  }
  return seen;
}

/** Invalid drafts fail as a whole. A changed project can block individual selections. */
export function replayDraft(
  base: ProjectDoc,
  current: ProjectDoc,
  steps: readonly DraftStep[],
  ctx: OperationContext,
  observed: readonly Touched[] = [],
) {
  return replay(base, current, steps, ctx, observed);
}

/**
 * Advance the original draft through every call and the candidate through selected calls
 * only. A missing prerequisite stays missing even if an unrelated object now has its id.
 * Only a new batch can generate ids. Its entire proposal must survive pinned replay.
 */
function replay(
  base: ProjectDoc,
  current: ProjectDoc,
  steps: readonly DraftStep[],
  ctx: OperationContext,
  observed: readonly Touched[],
  added?: RecordedStep[],
) {
  const allowed = new Set(publicOperationTypes());
  const seen = oneMovePerClip(observed);
  const hasMoves = seen.some(isShiftMarker);
  const intervening = hasMoves ? unfollowed(clashing(seen, seen)) : seen;
  const calls: OperationCall[] = [];
  const ids: string[] = [];
  const changes: Change[] = [];
  const omitted: Touched[] = [];
  let original = base;
  let candidate = current;
  for (const [index, input] of steps.entries()) {
    const invalid = (failure: OperationProblem): OperationProblem =>
      steps.length === 1 ? failure : { ...failure, at: { index, reason: failure.problem } };
    if (!allowed.has(input.call.type))
      return invalid(problem(say`A draft needs public operations.`));
    if (prefCallOf(input.call))
      return invalid(problem(say`Project preferences cannot join a draft.`));
    if (Object.keys(input.call).some((k) => k !== "type" && k !== "payload"))
      return invalid(problem(say`A draft operation takes only type and payload.`));
    const refusal = unknownMember(input.call);
    if (refusal) return invalid({ problem: refusal.message, refusal });
    const recording = added && recordingContext(ctx);
    const staged = recording
      ? applyBatch(original, [input.call], recording.ctx)
      : run(original, [input.call], input.ids ?? [], ctx);
    if ("problem" in staged) return invalid(staged);
    const step = recording?.ids.length ? { call: input.call, ids: recording.ids } : input;
    const writes = touchedValues(original, staged.doc);
    const unlocks = writes.some(
      (t) =>
        "path" in t &&
        t.path[0] === "tracks" &&
        t.path[2] === "locked" &&
        valueAt(original, t) === true,
    );
    let change: ReturnType<typeof plan>;
    if (step.choice === "skip") change = { status: "skipped" };
    else if (!writes.length) change = { status: "unchanged" };
    else if (unlocks) change = { status: "blocked", reason: say`A draft cannot unlock a track.` };
    else if (touchesOverlap(omitted, writes))
      change = { status: "blocked", reason: say`A required change was omitted.` };
    // A move back to the original frame still invalidates a placement (#393).
    else if (hasMoves && staleCalls([step.call], seen).length)
      change = { status: "blocked", reason: say`The timing changed.` };
    else {
      const changed = draftObservations(original, candidate, intervening);
      change = plan(
        step,
        changed,
        omitted,
        { before: original, after: staged.doc, inverse: staged.inverse },
        candidate,
        ctx,
      );
    }
    if (change.status === "selected") {
      const { call, doc, ...selected } = change;
      added?.push(step);
      calls.push(call);
      ids.push(...(step.ids ?? []));
      candidate = doc;
      // The two views now agree, but this approval covered only the reviewed
      // proposal. Ask again before a later call overwrites that same value.
      if (selected.field) intervening.push(...undoReach(staged.inverse));
      changes.push(selected);
    } else {
      if (added && change.status === "blocked") return invalid(problem(change.reason));
      omitted.push(...writes);
      changes.push(change);
    }
    if (added && !sameDocument(staged.doc, candidate))
      return invalid(problem(say`The proposed draft result changed.`));
    original = staged.doc;
  }
  if (sameDocument(current, candidate))
    return { doc: current, calls: [], ids: [], changes, inverse: [] };
  const batch = run(current, calls, ids, ctx);
  if ("problem" in batch) return batch;
  if (!sameDocument(batch.doc, candidate)) return problem(say`The selected draft result changed.`);
  return { ...batch, calls, ids, changes };
}
