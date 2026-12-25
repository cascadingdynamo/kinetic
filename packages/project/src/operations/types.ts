import type { z } from "zod";
import type { OperationContext } from "./context.js";
import type { Reason, RefusalRule } from "./refusal.js";

/** A parsed `project.json`: whatever the file holds, unknown members included. */
export type ProjectDoc = Record<string, unknown>;

/** An operation to run, as it travels (history, IPC, an agent): its type and its payload. */
export interface OperationCall {
  type: string;
  payload: unknown;
}

/**
 * One kind of edit (CLAUDE.md, "Edit operation"): `schema` checks the payload's shape, `validate`
 * checks it against the document (a reason, or null: a plain string or a `Refusal`, refusal.ts), `apply` returns a new document and never
 * changes the one it is given, and `invert` gives the call that undoes it, from the document
 * before and the one `apply` made (so ids `apply` took from `ctx.newId` are known to the undo).
 * Running the inverse must give back the document before exactly, and the inverse of that undo
 * must give back the change exactly, ids included (Redo runs it).
 *
 * `check` (optional): why the document `apply` made breaks a rule, or null. It runs once, on the
 * very document that is kept (with the ids `apply` took), so `validate` checks only what it can
 * see before the change and never runs `apply` itself.
 *
 * `internal`: only the app itself may run it (an undo, an outside edit); never offered to agents
 * or extensions (`publicOperationTypes` leaves it out).
 *
 * Every result is also held to the shared rules (`rules.ts`) before `check`: a locked track's
 * clips stay as they are, and a new or changed asset path is relative to the project folder.
 * `outsideChange`: only for a change the user made outside Kinetic (an outside edit, a snapshot
 * restore), which those rules can't stop: the file is already what the user made it.
 *
 * `about`: how an agent or a person learns the operation (issue #210). Every public operation has
 * one (`registerOperation` refuses one without it); the generated operations doc and the CLI's
 * refusals are made from it, and a guard runs its example and refusals on `exampleProject()`.
 */
export interface Operation<P> {
  type: string;
  schema: z.ZodType<P>;
  internal?: boolean;
  about?: OperationAbout<P>;
  outsideChange?: boolean;
  /** Only for an internal undo that puts assets, or their paths, back exactly as the file held them
      (restoreAsset, restoreMembers, and restoreValues and restoreTiming for an agent's save, #206):
      the asset path rule doesn't apply. A public one is refused. */
  putsBackAssets?: boolean;
  /** Only for a frame rate change and its undo (updateSettings, restoreTiming): when the frame
      rate changes, the track lock rule doesn't apply. The rescale keeps every clip at the same
      time in seconds, so a locked track's content shows the same (controller, 2026-12-06). Its
      clips change only by that rescale: the operation changes nothing else in a clip. */
  rescalesTiming?: boolean;
  validate(doc: ProjectDoc, payload: P, ctx: OperationContext): Reason;
  apply(doc: ProjectDoc, payload: P, ctx: OperationContext): ProjectDoc;
  check?(before: ProjectDoc, payload: P, after: ProjectDoc, ctx: OperationContext): Reason;
  invert(before: ProjectDoc, payload: P, after: ProjectDoc): OperationCall;
}

/**
 * The single description of a public operation (issue #210, "descriptions as for a new hire").
 *
 * - `summary`: what it does and what its undo does, in a sentence or two.
 * - `whenToUse`: when to pick it, naming the sibling operation to use otherwise where one exists
 *   (setProp vs setKeyframe, moveClip vs trimClip).
 * - `verify`: how to check the result (`VerifyKind`), with a sentence: what `ChangeResult.verify`
 *   starts from.
 * - `fields`: every payload member but the undo-only ones (`UndoOnlyField`), described; a number names its unit from a fixed list
 *   (`UNIT_WORDS`: frames, pixels, degrees, fraction 0–1, percent, place, frames per second, multiplier, count);
 *   time is never in seconds. The type makes a missing member a compile error; a guard also checks the members
 *   against the schema.
 * - `example`: a payload accepted on `exampleProject()` (a guard runs it).
 * - `refusals`: at least one payload refused on `exampleProject()`, with when that happens; the
 *   doc prints the reason the operation really gives, so it can't drift.
 */
/**
 * Payload members only undo calls use (their schemas carry `UNDO_ONLY`, neighbours.ts): agents
 * don't learn them (`payloadFields` leaves them out), so `about` doesn't describe them. The about
 * guard keeps this list and the marks in step.
 */
export type UndoOnlyField =
  | "after"
  | "before"
  | "repairIndex"
  | "keepList"
  | "places"
  | "listIndex";

export interface OperationAbout<P> {
  summary: string;
  whenToUse: string;
  verify: { kind: VerifyKind; why: string };
  fields: { [K in keyof Required<P> as K extends UndoOnlyField ? never : K]: string };
  example: P;
  refusals: readonly OperationRefusal[];
}

export interface OperationRefusal {
  /** When the operation is refused, as a clause ("the clip would overlap another"). */
  when: string;
  payload: unknown;
  /**
   * The example project as this refusal needs it, when it can't show it as it is (a track of a
   * kind Kinetic doesn't know, which a valid project never holds; a key before a clip's start).
   * Its result is the project the refusal, its reason in the generated doc and the retry guard
   * run on. Say what it changed in `when`.
   */
  doc?: (example: ProjectDoc) => ProjectDoc;
  /** Default refusal rules this refusal is excused from (`refusalLint`), each with its written
      reason; counted by the lint's test, so the list only shrinks. */
  exceptions?: Partial<Record<RefusalRule, string>>;
}

/**
 * How to check an operation's result (Task 47): `none` (a name, a label, a setting that draws
 * nothing), `frames` (render the frames it touched: `ChangeResult.verify` names the ranges),
 * `project` (render across the project: size, frame rate, background), `read` (read the project
 * back: an asset added, nothing drawn yet).
 */
export type VerifyKind = "none" | "frames" | "project" | "read";

export const VERIFY_KINDS: readonly VerifyKind[] = ["none", "frames", "project", "read"];
