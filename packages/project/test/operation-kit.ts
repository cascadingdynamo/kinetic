/**
 * The operation test kit (plan redo-better #3): one table of cases per operation runs the same
 * checks for every one, so none can skip its undo test.
 *
 * For each `applies` case: the operation is accepted, the document given is not changed, the
 * case's own `check` passes, Undo (the inverse) gives back the document exactly, Redo (the
 * inverse of the undo, as the history runs it) gives back the same result with the same ids, and
 * on the file's text the change and its undo give back the very same bytes, in two layouts.
 * For each `refuses` case: the operation is refused with a reason matching `problem`, and the
 * reason is a plain refusal (no `kind`).
 */
import type { ComponentRegistry } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  applyOperationToText,
  type Operation,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { registry } from "./fixtures.js";

export interface Case {
  name: string;
  doc: () => ProjectDoc;
  payload: unknown;
  /** The component table the operation sees. Default: the fixtures' registry (Box). */
  components?: ComponentRegistry | null;
  /** Extra checks on an accepted change. */
  check?: (after: ProjectDoc, before: ProjectDoc) => void;
  /** For `refuses`: what the reason must say. */
  problem?: RegExp;
}

/** A context with predictable ids: `c_1`, `k_2`, ... (one counter for every prefix). */
export function testContext(components: ComponentRegistry | null = registry): OperationContext {
  let n = 0;
  return { components, newId: (prefix) => `${prefix}_${++n}` };
}

function accepted(doc: ProjectDoc, call: OperationCall, ctx: OperationContext) {
  const r = applyOperation(doc, call, ctx);
  if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
  return r;
}

function textOf(r: { text: string } | { problem: string }): string {
  if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
  return r.text;
}

/** Two layouts the whole-array writer keeps byte for byte (Task 17 adds the odd ones). */
const LAYOUTS: [string, (doc: ProjectDoc) => string][] = [
  ["2 spaces, LF", (d) => `${JSON.stringify(d, null, 2)}\n`],
  ["tabs, CRLF, no final newline", (d) => JSON.stringify(d, null, "\t").replace(/\n/g, "\r\n")],
];

export function describeOperation(
  // biome-ignore lint/suspicious/noExplicitAny: any operation's payload type
  op: Operation<any>,
  cases: { applies: Case[]; refuses: Case[] },
): void {
  describe(`operation ${op.type}`, () => {
    it("has at least one accepted and one refused case", () => {
      expect(cases.applies.length).toBeGreaterThan(0);
      expect(cases.refuses.length).toBeGreaterThan(0);
    });

    for (const c of cases.applies) {
      const call = (): OperationCall => ({ type: op.type, payload: c.payload });
      const ctx = (): OperationContext => testContext(c.components);

      it(`applies: ${c.name}`, () => {
        const before = c.doc();
        const copy = structuredClone(before);
        const r = accepted(before, call(), ctx());
        expect(sameDocument(before, copy), "the document given was changed").toBe(true);
        expect(sameDocument(r.doc, before), "nothing changed").toBe(false);
        c.check?.(r.doc, before);
      });

      it(`undo and redo: ${c.name}`, () => {
        const before = c.doc();
        const done = accepted(before, call(), ctx());
        const undone = accepted(done.doc, done.inverse, ctx());
        expect(sameDocument(undone.doc, before), "undo didn't give back the original").toBe(true);
        const redone = accepted(undone.doc, undone.inverse, ctx());
        expect(sameDocument(redone.doc, done.doc), "redo didn't give back the change").toBe(true);
      });

      for (const [layout, write] of LAYOUTS) {
        it(`undo gives back the same bytes (${layout}): ${c.name}`, () => {
          const start = write(c.doc());
          const r = applyOperationToText(start, call(), ctx());
          if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
          expect(r.text).not.toBe(start);
          expect(textOf(applyOperationToText(r.text, r.inverse, ctx()))).toBe(start);
        });
      }
    }

    for (const c of cases.refuses) {
      it(`refuses: ${c.name}`, () => {
        const doc = c.doc();
        const copy = structuredClone(doc);
        const r = applyOperation(
          doc,
          { type: op.type, payload: c.payload },
          testContext(c.components),
        );
        if (!("problem" in r)) throw new Error("expected a refusal");
        expect(r.problem).toMatch(c.problem ?? /./);
        expect(r.kind).toBeUndefined();
        expect(sameDocument(doc, copy)).toBe(true);
      });
    }
  });
}
