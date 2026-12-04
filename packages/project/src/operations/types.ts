import type { z } from "zod";
import type { OperationContext } from "./context.js";

/** A parsed `project.json`: whatever the file holds, unknown members included. */
export type ProjectDoc = Record<string, unknown>;

/** An operation to run, as it travels (history, IPC, an agent): its type and its payload. */
export interface OperationCall {
  type: string;
  payload: unknown;
}

/**
 * One kind of edit (CLAUDE.md, "Edit operation"): `schema` checks the payload's shape, `validate`
 * checks it against the document (a reason, or null), `apply` returns a new document and never
 * changes the one it is given, and `invert` gives the call that undoes it, from the document
 * before and the one `apply` made (so ids `apply` took from `ctx.newId` are known to the undo).
 * Running the inverse must give back the document before exactly, and the inverse of that undo
 * must give back the change exactly, ids included (Redo runs it).
 *
 * `internal`: only the app itself may run it (an undo, an outside edit); never offered to agents
 * or extensions.
 */
export interface Operation<P> {
  type: string;
  schema: z.ZodType<P>;
  internal?: boolean;
  validate(doc: ProjectDoc, payload: P, ctx: OperationContext): string | null;
  apply(doc: ProjectDoc, payload: P, ctx: OperationContext): ProjectDoc;
  invert(before: ProjectDoc, payload: P, after: ProjectDoc): OperationCall;
}
