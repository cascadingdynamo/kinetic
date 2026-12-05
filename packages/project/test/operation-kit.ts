/**
 * The operation test kit (plan redo-better #3): one table of cases per operation runs the same
 * checks for every one, so none can skip its undo test.
 *
 * For each `applies` case: the operation is accepted, the document given is not changed, the
 * case's own `check` passes, the result has no validation error the document didn't have, Undo
 * (the inverse) gives back the document exactly, Redo (the inverse of the undo, as the history
 * runs it) gives back the same result with the same ids, and on the file's text the change and
 * its undo give back the very same bytes, in every layout of `LAYOUTS`, and the change keeps
 * every byte of the values it didn't change. Undo and Redo run with a context that
 * can't make ids (`noNewIds`): every id they need must already be in the inverse, so a redo that
 * re-ran the first call (new ids) can't pass by chance.
 * For each `refuses` case: the operation is refused with a reason matching `problem`, and the
 * reason is a plain refusal (no `kind`).
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, type ComponentRegistry } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  applyOperationToText,
  type Operation,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
  validateProject,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { registry } from "./fixtures.js";
import { untouchedByteProblems } from "./untouched-bytes.js";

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
  return { components, modifiers: BUILTIN_MODIFIERS, newId: (prefix) => `${prefix}_${++n}` };
}

/** A context whose `newId` throws: for Undo and Redo, which must carry every id they need. */
export function noNewIds(components: ComponentRegistry | null = registry): OperationContext {
  return {
    components,
    modifiers: BUILTIN_MODIFIERS,
    newId: () => {
      throw new Error("Undo and Redo must not make new ids");
    },
  };
}

/** The validation errors of a document (code and message), as the app's checks see them. */
function errorsOf(doc: ProjectDoc, components: ComponentRegistry | null): Set<string> {
  const reg: ComponentRegistry = new Map([...(components ?? []), ...BUILTIN_COMPONENTS]);
  return new Set(
    validateProject(doc, reg, BUILTIN_MODIFIERS)
      .problems.filter((x) => x.severity === "error" && x.code !== "unknown-component")
      .map((x) => `${x.code}: ${x.message}`),
  );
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

/**
 * The layouts every change and its undo keep byte for byte: indent 0 (one line), 2, 4 and tabs,
 * CRLF, a BOM, no final newline. Hand-written irregular files (Task 5's odd fixtures) are held to
 * "every untouched byte stays" by the fuzz test (text-fuzz.test.ts): an item an undo puts back
 * there is printed in the file's learned style, which an irregular file doesn't have one of.
 */
const LAYOUTS: [string, (doc: ProjectDoc) => string][] = [
  ["2 spaces, LF", (d) => `${JSON.stringify(d, null, 2)}\n`],
  ["4 spaces, LF", (d) => `${JSON.stringify(d, null, 4)}\n`],
  ["one line", (d) => JSON.stringify(d)],
  ["tabs, CRLF, no final newline", (d) => JSON.stringify(d, null, "\t").replace(/\n/g, "\r\n")],
  ["BOM, 2 spaces, CRLF", (d) => `\uFEFF${JSON.stringify(d, null, 2).replace(/\n/g, "\r\n")}\r\n`],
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
        // main writes only to a file without errors: a case must start from one
        const table = c.components === undefined ? registry : c.components;
        expect([...errorsOf(before, table)], "the case's document has errors").toEqual([]);
        const copy = structuredClone(before);
        const r = accepted(before, call(), ctx());
        expect(sameDocument(before, copy), "the document given was changed").toBe(true);
        expect(sameDocument(r.doc, before), "nothing changed").toBe(false);
        c.check?.(r.doc, before);
        const had = errorsOf(before, table);
        const added = [...errorsOf(r.doc, table)].filter((e) => !had.has(e));
        expect(added, "the result adds validation errors").toEqual([]);
      });

      it(`undo and redo: ${c.name}`, () => {
        const before = c.doc();
        const done = accepted(before, call(), ctx());
        const undone = accepted(done.doc, done.inverse, noNewIds(c.components));
        expect(sameDocument(undone.doc, before), "undo didn't give back the original").toBe(true);
        const redone = accepted(undone.doc, undone.inverse, noNewIds(c.components));
        expect(sameDocument(redone.doc, done.doc), "redo didn't give back the change").toBe(true);
      });

      for (const [layout, write] of LAYOUTS) {
        it(`undo gives back the same bytes (${layout}): ${c.name}`, () => {
          const start = write(c.doc());
          const r = applyOperationToText(start, call(), ctx());
          if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
          expect(r.text).not.toBe(start);
          expect(untouchedByteProblems(start, r.text), "a value it didn't change moved").toEqual(
            [],
          );
          expect(textOf(applyOperationToText(r.text, r.inverse, noNewIds(c.components)))).toBe(
            start,
          );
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
