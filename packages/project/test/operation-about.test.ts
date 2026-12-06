/**
 * The agent-tool checklist (issue #210) enforced on every public operation: it is described
 * (summary, every payload member with its unit, an example, its refusals), the example is
 * accepted on the example project, and each documented refusal is refused there with a plain
 * reason. The generated operations doc is made from these, so it can't drift.
 */
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  aboutProblems,
  applyBatch,
  applyOperation,
  createOperationContext,
  exampleProject,
  getOperation,
  type Operation,
  operationTypes,
  publicOperationTypes,
  registerOperation,
  runAbout,
  validateProject,
} from "../src/index.js";

const ops = () => publicOperationTypes().map((t) => getOperation(t) as Operation<unknown>);

describe("the example project", () => {
  it("has no validation problems", () => {
    expect(
      validateProject(exampleProject(), BUILTIN_COMPONENTS, BUILTIN_MODIFIERS).problems,
    ).toEqual([]);
  });
});

describe("every public operation's about", () => {
  it("covers every public operation, and no internal one is public", () => {
    expect(ops().length).toBeGreaterThan(20);
    for (const t of operationTypes()) {
      const op = getOperation(t) as Operation<unknown>;
      expect(publicOperationTypes().includes(t), t).toBe(op.internal !== true);
    }
  });

  for (const type of publicOperationTypes()) {
    describe(type, () => {
      const op = getOperation(type) as Operation<unknown>;
      it("is fully described", () => {
        expect(aboutProblems(op)).toEqual([]);
      });
      it("its example is accepted on the example project", () => {
        expect(runAbout(op).example).toEqual({ ok: true });
      });
      it("each documented refusal is refused there, with a plain reason", () => {
        for (const r of runAbout(op).refusals) {
          expect(r.reason, r.when).not.toBeNull();
          expect(r.reason?.trim(), r.when).not.toBe("");
          expect(r.reason, r.when).not.toMatch(/\n\s+at /); // no stack trace
        }
      });
    });
  }
});

describe("registerOperation enforces the about", () => {
  const base = {
    schema: z.object({ n: z.number() }) as z.ZodType<{ n: number }>,
    validate: () => null,
    apply: (d: Record<string, unknown>) => d,
    invert: () => ({ type: "x", payload: {} }),
  };

  it("refuses a public operation with no about, naming what is missing", () => {
    expect(() => registerOperation({ ...base, type: "testNoAbout" })).toThrow(/no about/);
  });

  it("refuses an undescribed member, a number without its unit, a bad example and no refusals", () => {
    const probs = aboutProblems({
      ...base,
      type: "testBadAbout",
      about: {
        summary: "Does a thing.",
        fields: { n: "How many." },
        example: { n: "one" } as unknown as { n: number },
        refusals: [],
      },
    } as Operation<unknown>);
    expect(probs).toEqual([
      'Operation "testBadAbout": the description of "n" doesn\'t name its unit (frames, pixels or a place in a list)',
      'Operation "testBadAbout": the example doesn\'t match the payload schema',
      'Operation "testBadAbout": no refusals: show at least one payload it refuses and when',
    ]);
  });

  it("accepts an internal operation without an about", () => {
    expect(() =>
      registerOperation({ ...base, type: "testInternalNoAbout", internal: true }),
    ).not.toThrow();
  });
});

describe("refusals say where", () => {
  const ctx = () => createOperationContext(BUILTIN_COMPONENTS);

  it("a payload of the wrong shape names the member", () => {
    const r = applyOperation(
      exampleProject(),
      { type: "moveClip", payload: { clip: "box", from: "soon" } },
      ctx(),
    );
    expect(r).toMatchObject({
      problem: "Bad moveClip payload: from must be a whole number of frames (0 or more)",
    });
  });

  it("a batch's refusal carries the index of the call and its own reason", () => {
    const r = applyBatch(
      exampleProject(),
      [
        { type: "moveClip", payload: { clip: "box", from: 150 } },
        { type: "removeClip", payload: { clip: "nope" } },
      ],
      ctx(),
    );
    expect(r).toMatchObject({
      problem: expect.stringMatching(/^Change 2 of 2 \(removeClip\): There is no clip "nope"\. /),
      at: { index: 1, reason: expect.stringMatching(/^There is no clip "nope"\. Clips on /) },
    });
  });
});
