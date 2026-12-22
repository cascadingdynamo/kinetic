/** Record a proposal and rebuild a selection from the latest project. */
import { type Sentence, say } from "@kinetic/engine";
import {
  changedSince,
  followMoves,
  membersIfNew,
  staleCalls,
  unfollowed,
  type Value,
  valueAt,
} from "./conflicts.js";
import {
  type Dependence,
  dependence,
  type HeldBack,
  onlyOne,
  type Ran,
} from "./draft-independence.js";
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
import { locateValue } from "./operations/values.js";
import { mentions } from "./shift.js";
import {
  clashing,
  FPS,
  isShiftMarker,
  mergeTouched,
  type Touched,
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
  /** `held`: what holds it back; none for an unlock, or a choice made for another comparison. */
  | { status: "blocked"; reason: Sentence; held?: HeldBack }
  | { status: "conflict"; field: Field };
type Selected = { status: "selected"; field?: Field };
type Change = Omitted | Selected;
/** A step before the draft's index and doer of what holds it back are known. */
type Judged = Exclude<Omitted, { status: "blocked" }> | Blocked;
type Blocked = { status: "blocked"; reason: Sentence; held?: Dependence };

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

/** `call` was decided from a start or length that is another now: the rate first, which moves them. */
function timingChanged(call: OperationCall, changed: readonly Touched[]): Blocked {
  const stale = staleCalls([call], changed);
  const at = stale.find((t) => touchesOverlap([t], [FPS])) ?? stale[0];
  return {
    status: "blocked",
    reason: say`The timing changed.`,
    held: at ? { why: "measured", at } : { why: "unknown" },
  };
}

/** Which of `differs` made the operation refuse a call the draft's own project took: where the clip
    in the way, or the moved one, is now; the lock; or a whole item the call names. None when that
    can't be told. */
function refusedFor(
  { refusal }: OperationProblem,
  { payload }: OperationCall,
  differs: readonly Touched[],
): Dependence {
  const values = differs.filter((t): t is Value => !("file" in t) && !isShiftMarker(t));
  const { overlap, track } = refusal ?? {};
  const placed = (clip: string) =>
    values.find(
      (t) => t.clip === clip && ["", "duration", "from", "#place"].includes(t.path[0] ?? ""),
    );
  const at =
    (overlap && (placed(overlap.other) ?? placed(overlap.moved))) ??
    values.find((t) => track !== undefined && sameDocument(t.path, ["tracks", track, "locked"])) ??
    values.find((t) => {
      const item = t.clip === undefined ? t.path.length === 2 && t.path[1] : !t.path[0] && t.clip;
      return !overlap && typeof item === "string" && mentions(payload, item);
    }) ??
    onlyOne(values);
  return { why: "refused", ...(at ? { at } : {}) };
}

/** `held` with who changed the value at `at`: `out`, the changes of the draft that are out with what
    they wrote, or the creator (`since`). A start that changed with the length is a trim. */
function withCause(
  held: Dependence,
  out: readonly { index: number; writes: readonly Touched[] }[],
  since: readonly Touched[],
): HeldBack {
  const { at } = held;
  const by = at ? out.filter((o) => touchesOverlap([at], o.writes)) : [];
  const edited = at !== undefined && ("file" in at || touchesOverlap([at], since));
  // it can't be told: all that differs
  if (!edited && !by.length)
    return { ...held, leftOut: out.map((o) => o.index), edited: since.length > 0 };
  const cause = { leftOut: by.map((o) => o.index), edited };
  if (at && "clip" in at && sameDocument(at.path, ["from"])) {
    const cut = { ...at, path: ["duration"] };
    const both = [...by.map((o) => o.writes), ...(edited ? [since] : [])];
    if (both.every((w) => w.some((t) => sameDocument(t, cut))))
      return { ...held, at: cut, ...cause };
  }
  return { ...held, ...cause };
}

/** Why a change is held back, in words. */
function heldBack(why: Dependence): Sentence {
  const at = why.at && "path" in why.at ? why.at : undefined;
  if (at?.clip === undefined && at?.path[0] === "assets")
    return say`A referenced asset changed or was omitted.`;
  if (why.why === "written") return say`The target changed.`;
  return say`It depends on something that is different now.`;
}

// Every change goes in only where it is independent of what differs (draft-independence.ts). When
// all that differs is the very value it sets on a clip, the creator is offered both. Its inverse
// names the whole value, including keys the forward edit didn't write.
function review(
  call: OperationCall,
  changed: Touched[],
  omitted: Touched[],
  made: Ran,
  now: Ran,
  ctx: OperationContext,
): Judged | null {
  const held = dependence(call, changed, omitted, made, now, ctx);
  if (!held) return null;
  const blocked = { status: "blocked" as const, reason: heldBack(held), held };
  const reach = undoReach(now.inverse);
  const [field] = reach;
  if (held.why !== "written" || reach.length !== 1 || !field || !("clip" in field)) return blocked;
  const target = locateValue(now.after, field.clip, field.path);
  if (isReason(target)) return blocked;
  const current = valueAt(now.before, field);
  const proposed = target.value;
  if (typeof current === "object" || typeof proposed === "object") return blocked;
  const still = dependence(call, changed, omitted, made, now, ctx, field);
  if (still) return { status: "blocked", reason: heldBack(still), held: still };
  return { status: "conflict", field: { ...field, current, proposed } };
}

function plan(
  { call, ids = [], choice }: DraftStep,
  changed: Touched[],
  omitted: Touched[],
  made: Ran,
  candidate: ProjectDoc,
  ctx: OperationContext,
): Judged | (Selected & { call: OperationCall; doc: ProjectDoc }) {
  const next = followMoves([call], changed)?.calls[0];
  if (!next) return timingChanged(call, changed);
  const trial = run(candidate, [next], ids, ctx);
  if ("problem" in trial)
    return {
      status: "blocked",
      reason: trial.problem,
      held: refusedFor(trial, call, [...changed, ...omitted]),
    };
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
  // each value once, however many changes that are out wrote it
  const omitted = new Map<string, Touched>();
  const out: { index: number; writes: Touched[] }[] = [];
  let since: Touched[] | undefined;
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
    const writes = changedSince(original, staged.doc);
    const unlocks = writes.some(
      (t) =>
        "path" in t &&
        t.path[0] === "tracks" &&
        t.path[2] === "locked" &&
        valueAt(original, t) === true,
    );
    const needed = [...omitted.values()].find((t) => touchesOverlap([t], writes));
    let change: ReturnType<typeof plan>;
    if (step.choice === "skip") change = { status: "skipped" };
    else if (!writes.length) change = { status: "unchanged" };
    else if (unlocks) change = { status: "blocked", reason: say`A draft cannot unlock a track.` };
    else if (needed)
      change = {
        status: "blocked",
        reason: say`A required change was omitted.`,
        held: { why: "written", at: needed },
      };
    // A move back to the original frame still invalidates a placement (#393).
    else if (hasMoves && staleCalls([step.call], seen).length)
      change = timingChanged(step.call, seen);
    else {
      // a container the draft made and the candidate lacks (a clip's first transform value) differs
      // by its members, as one made since does
      const changed = draftObservations(original, candidate, intervening).flatMap((t) =>
        "file" in t ? [t] : membersIfNew(candidate, original, t),
      );
      change = plan(
        step,
        changed,
        [...omitted.values()],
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
      let held: HeldBack | undefined;
      if (change.status === "blocked" && change.held) {
        since ??= draftObservations(base, current, observed);
        held = withCause(change.held, out, since);
      }
      for (const t of writes) omitted.set(JSON.stringify(t), t);
      // one the project has already isn't missing
      if (change.status !== "unchanged") out.push({ index, writes });
      changes.push(held ? { ...(change as Blocked), held } : (change as Change));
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
