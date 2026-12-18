import { BUILTIN_COMPONENTS, quoted } from "@kinetic/engine";
import { createOperationContext, type OperationContext } from "./context.js";
import { exampleProject } from "./example-project.js";
import { applyOperation } from "./index.js";
import type { Refusal } from "./refusal.js";
import type { Operation } from "./types.js";

/** What `about` gives when run (`runAbout`): whether the example was accepted, and each refusal
    with the reason the operation gave (null: it was accepted, which a guard fails). */
export interface AboutRun {
  example: { ok: true } | { ok: false; reason: string };
  refusals: {
    when: string;
    payload: unknown;
    /** The project it ran on, when the refusal changed the example's (`OperationRefusal.doc`). */
    doc?: Record<string, unknown>;
    reason: string | null;
    kind?: string;
    /** The refusal as agents get it (null reason: none). */
    refusal?: Refusal;
  }[];
}

/**
 * Runs `op`'s example and documented refusals, each on a fresh `exampleProject()` (as a refusal's
 * `doc` changes it, when it has one), with the
 * built-in components as the component table and ids made in order. The generated operations doc prints these reasons,
 * so the doc says what the operation really says.
 */
export function runAbout(op: Operation<unknown>): AboutRun {
  const a = op.about;
  if (!a) throw new Error(`Operation ${quoted(op.type)} has no about`);
  // ids made up in order (c_new1, …), so a reason that names a new clip reads the same each run
  const ctx = (): OperationContext => {
    let n = 0;
    return { ...createOperationContext(BUILTIN_COMPONENTS), newId: (p) => `${p}_new${++n}` };
  };
  const ex = applyOperation(exampleProject(), { type: op.type, payload: a.example }, ctx());
  return {
    example: "problem" in ex ? { ok: false, reason: ex.problem } : { ok: true },
    refusals: a.refusals.map((r) => {
      const doc = r.doc ? r.doc(exampleProject()) : exampleProject();
      const got = applyOperation(doc, { type: op.type, payload: r.payload }, ctx());
      return {
        when: r.when,
        payload: r.payload,
        ...(r.doc ? { doc } : {}),
        reason: "problem" in got ? got.problem : null,
        ...("problem" in got && got.kind ? { kind: got.kind } : {}),
        ...("problem" in got ? { refusal: got.refusal } : {}),
      };
    }),
  };
}
