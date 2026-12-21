import { say } from "@kinetic/engine";
import { z } from "zod";
import { isWritableJson } from "../plain-json.js";
import { documentResultProblem } from "./rules.js";
import type { Operation, ProjectDoc } from "./types.js";
import { copyOf } from "./values.js";

export interface ReplaceDocumentPayload {
  /** The whole document to put in place. */
  doc: ProjectDoc;
}

/**
 * Internal (outside edits and snapshot restores, spec §4.3 and §11): puts a whole document in
 * place, written through the same minimal diff, so its undo gives back the previous bytes. It may
 * change locked tracks: the file is what the user or their other program made it. It refuses a
 * document with an error the current one doesn't have. The inverse puts the document before back.
 */
export const replaceDocument: Operation<ReplaceDocumentPayload> = {
  type: "replaceDocument",
  internal: true,
  outsideChange: true,
  schema: z.object({
    doc: z.record(z.string(), z.unknown(), { error: "doc must be a JSON object" }),
  }) as z.ZodType<ReplaceDocumentPayload>,

  validate(_doc, p) {
    return isWritableJson(p.doc) ? null : say`The document is not plain JSON`;
  },

  apply(_doc, p) {
    return copyOf(p.doc);
  },

  check(before, _p, after, ctx) {
    return documentResultProblem(before, after, ctx);
  },

  invert(before) {
    return { type: "replaceDocument", payload: { doc: before } };
  },
};
