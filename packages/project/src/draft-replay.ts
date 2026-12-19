/** Rebuild a selection from the latest project. Only the final batch produces its inverse. */
import { type Sentence, say } from "@kinetic/engine";
import { assetUses } from "./asset-uses.js";
import {
  changedSince,
  clashOf,
  followMoves,
  unfollowed,
  type Value,
  valueAt,
  withFrameRate,
} from "./conflicts.js";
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
} from "./operations/index.js";
import { isReason } from "./operations/refusal.js";
import { sameDocument } from "./operations/self-check.js";
import { locateValue, valueDef } from "./operations/values.js";
import {
  clashesWith,
  FPS,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoReach,
} from "./touched.js";

type Field = Value & { current: unknown; proposed: unknown };
interface DraftStep {
  call: OperationCall;
  ids?: readonly string[];
  /** A conflict is selectable only for the exact comparison the creator saw. */
  choice?: "skip" | Field;
}
type Omitted =
  | { status: "unchanged" | "skipped" }
  | { status: "blocked"; reason: string }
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

// On different inputs, only a single clip value has a known review boundary so far.
// The inverse names the whole value, including keys the forward edit didn't write.
function review(
  changed: Touched[],
  omitted: Touched[],
  before: ProjectDoc,
  after: ProjectDoc,
  inverse: OperationCall[],
  ctx: OperationContext,
): Omitted | null {
  if (!changed.length && !omitted.length) return null;
  const reach = undoReach(inverse);
  const field = reach[0];
  const writes = touchedValues(before, after);
  if (
    reach.length !== 1 ||
    !field ||
    !("clip" in field) ||
    !writes.every((v) => touchesOverlap([v], reach))
  )
    return { status: "blocked", reason: "The operation needs its original inputs." };
  // An id can still validate after its asset was replaced. Both sides of the
  // comparison depend on the referenced assets, including keys and nested values.
  const target = locateValue(after, field.clip, field.path);
  if (isReason(target)) return { status: "blocked", reason: "The target is not a clip value." };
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
    return { status: "blocked", reason: "A referenced asset changed or was omitted." };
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
      return { status: "blocked", reason: "The clip timing changed." };
  }
  const conflicts = clashOf(changed, planned);
  if (!conflicts.length) return null;
  if (
    !sameDocument(conflicts, reach) ||
    typeof current === "object" ||
    typeof proposed === "object"
  )
    return { status: "blocked", reason: "The target changed." };
  return { status: "conflict", field: { ...field, current, proposed } };
}

function plan(
  { call, ids = [], choice }: DraftStep,
  changed: Touched[],
  omitted: Touched[],
  candidate: ProjectDoc,
  ctx: OperationContext,
): Omitted | (Selected & { call: OperationCall; doc: ProjectDoc }) {
  const next = followMoves([call], changed)?.calls[0];
  if (!next) return { status: "blocked", reason: "The timing changed." };
  const trial = run(candidate, [next], ids, ctx);
  if ("problem" in trial) return { status: "blocked", reason: trial.problem };
  if (sameDocument(candidate, trial.doc)) return { status: "unchanged" };
  const change = review(changed, omitted, candidate, trial.doc, trial.inverse, ctx);
  if (change) {
    if (change.status === "conflict" && sameDocument(choice, change.field))
      return { status: "selected", field: change.field, call: next, doc: trial.doc };
    return change;
  }
  if (choice) return { status: "blocked", reason: "The reviewed comparison changed." };
  return { status: "selected", call: next, doc: trial.doc };
}

/**
 * Advance the original draft through every call and the candidate through selected calls
 * only. A missing prerequisite stays missing even if an unrelated object now has its id.
 * Invalid drafts fail as a whole. A changed project can block individual selections.
 */
export function replayDraft(
  base: ProjectDoc,
  current: ProjectDoc,
  steps: readonly DraftStep[],
  ctx: OperationContext,
  observed: readonly Touched[] = [],
) {
  const allowed = new Set(publicOperationTypes());
  // The live diff already counts moves. Extra observations can invalidate a
  // target (removed and recreated, for example), never shift a key twice.
  const net = observed.length ? changedSince(base, current) : [];
  const intervening = unfollowed(observed.filter((t) => !net.some((v) => sameDocument(t, v))));
  const calls: OperationCall[] = [];
  const ids: string[] = [];
  const changes: Change[] = [];
  const invalid = (failure: OperationProblem): OperationProblem =>
    steps.length === 1
      ? failure
      : { ...failure, at: { index: changes.length, reason: failure.problem } };
  const omitted: Touched[] = [];
  let original = base;
  let candidate = current;
  for (const step of steps) {
    if (!allowed.has(step.call.type))
      return invalid(problem(say`A draft needs public operations.`));
    if (prefCallOf(step.call))
      return invalid(problem(say`Project preferences cannot join a draft.`));
    const staged = run(original, [step.call], step.ids ?? [], ctx);
    if ("problem" in staged) return invalid(staged);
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
    else if (unlocks) change = { status: "blocked", reason: "A draft cannot unlock a track." };
    else if (touchesOverlap(omitted, writes))
      change = { status: "blocked", reason: "A required change was omitted." };
    else
      change = plan(step, changedSince(original, candidate, intervening), omitted, candidate, ctx);
    if (change.status === "selected") {
      const { call, doc, ...selected } = change;
      calls.push(call);
      ids.push(...(step.ids ?? []));
      candidate = doc;
      // The two views now agree, but this approval covered only the reviewed
      // proposal. Ask again before a later call overwrites that same value.
      if (selected.field) intervening.push(...undoReach(staged.inverse));
      changes.push(selected);
    } else {
      omitted.push(...writes);
      changes.push(change);
    }
    original = staged.doc;
  }
  if (sameDocument(current, candidate))
    return { doc: current, calls: [], ids: [], changes, inverse: [] };
  const batch = run(current, calls, ids, ctx);
  if ("problem" in batch) return batch;
  if (!sameDocument(batch.doc, candidate)) return problem(say`The selected draft result changed.`);
  return { ...batch, calls, ids, changes };
}
