import type { z } from "zod";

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
 * changes the one it is given, and `invert` (on the document before) gives the call that undoes it.
 */
export interface Operation<P> {
  type: string;
  schema: z.ZodType<P>;
  validate(doc: ProjectDoc, payload: P): string | null;
  apply(doc: ProjectDoc, payload: P): ProjectDoc;
  invert(before: ProjectDoc, payload: P): OperationCall;
}
