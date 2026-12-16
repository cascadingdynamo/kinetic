/**
 * The agent-tool checklist (issue #210) enforced on every public operation: it is described
 * (summary, every payload member with its unit, an example, its refusals), the example is
 * accepted on the example project, and each documented refusal is refused there with a plain
 * reason. The generated operations doc is made from these, so it can't drift.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  UNIT_WORDS as ENGINE_UNIT_WORDS,
} from "@kinetic/engine";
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
  UNIT_WORDS,
  validateProject,
} from "../src/index.js";

/** The context `runAbout` runs in: the built-in components, ids made in order. */
function aboutContext() {
  let n = 0;
  return { ...createOperationContext(BUILTIN_COMPONENTS), newId: (p: string) => `${p}_new${++n}` };
}

/** `v` with the member at `path` (a refusal's dotted `field`) set to `value`. */
function withAt(v: unknown, path: readonly string[], value: unknown): unknown {
  const copy = structuredClone(v) as Record<string, unknown>;
  let at: Record<string, unknown> = copy;
  for (const key of path.slice(0, -1)) at = at[key] as Record<string, unknown>;
  at[path.at(-1) as string] = value;
  return copy;
}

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
      it("a refusal's one accepted value is accepted when the call is retried with it", () => {
        // "accepted is what would work" (ax.md): an agent that follows it is never refused again
        for (const r of runAbout(op).refusals) {
          const fix = r.refusal;
          if (!fix?.field || (typeof fix.accepted !== "number" && typeof fix.accepted !== "string"))
            continue;
          const payload = withAt(r.payload, fix.field.split("."), fix.accepted);
          const doc = structuredClone(r.doc ?? exampleProject());
          const got = applyOperation(doc, { type, payload }, aboutContext());
          expect("problem" in got ? got.problem : null, `${r.when}, retried`).toBeNull();
        }
      });
      it("a refusal's accepted range clears that refusal at both of its ends", () => {
        // a range ({ lo, hi }) is the values that fix this field's problem: either end may still
        // meet another rule (a track there that is locked), but never the same refusal again
        for (const r of runAbout(op).refusals) {
          const fix = r.refusal;
          const range = fix?.accepted as { lo?: unknown; hi?: unknown } | undefined;
          if (!fix?.field || typeof range?.lo !== "number" || typeof range.hi !== "number")
            continue;
          for (const end of [range.lo, range.hi]) {
            const payload = withAt(r.payload, fix.field.split("."), end);
            const doc = structuredClone(r.doc ?? exampleProject());
            const got = applyOperation(doc, { type, payload }, aboutContext());
            const again = "problem" in got ? got.refusal?.code : undefined;
            expect(again, `${r.when}, retried with ${fix.field} ${end}`).not.toBe(fix.code);
          }
        }
      });
    });
  }

  it("documents the refusals only a changed example shows, each on its own project", () => {
    // a refusal's doc (OperationRefusal.doc) reaches what the plain example can't hold
    const codes = (t: string) =>
      runAbout(getOperation(t) as Operation<unknown>).refusals.map((r) => r.refusal?.code);
    expect(codes("moveClips")).toContain("moveClips.unreadableTrack");
    // the change is the refusal's own: the plain example is untouched
    expect(JSON.stringify(exampleProject())).not.toContain("notes");
  });

  it("documents a refusal with an accepted range, so the range guard reaches one", () => {
    const shapes = publicOperationTypes().flatMap((t) =>
      runAbout(getOperation(t) as Operation<unknown>).refusals.map((r) => r.refusal?.accepted),
    );
    expect(shapes.some((a) => typeof (a as { lo?: unknown } | undefined)?.lo === "number")).toBe(
      true,
    );
  });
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
        whenToUse: "To do the thing.",
        verify: { kind: "none", why: "Nothing is drawn differently." },
        fields: { n: "How many." },
        example: { n: "one" } as unknown as { n: number },
        refusals: [],
      },
    } as Operation<unknown>);
    expect(probs).toEqual([
      'Operation "testBadAbout": the description of "n" doesn\'t name its unit (one of: frames, pixels, degrees, fraction 0–1, percent, place, frames per second, multiplier, count)',
      'Operation "testBadAbout": the example doesn\'t match the payload schema',
      'Operation "testBadAbout": no refusals: show at least one payload it refuses and when',
    ]);
  });

  const about = (o: object) =>
    aboutProblems({
      ...base,
      type: "testAbout",
      about: {
        summary: "Does a thing.",
        whenToUse: "To do the thing. For the other thing use otherThing.",
        verify: { kind: "frames", why: "Render the frames it touched." },
        fields: { n: "How many frames." },
        example: { n: 1 },
        refusals: [{ when: "never", payload: { n: "x" } }],
        ...o,
      },
    } as Operation<unknown>);

  it("refuses an about without whenToUse or verify (Task 47)", () => {
    expect(about({})).toEqual([]);
    expect(about({ whenToUse: " " })).toEqual([
      'Operation "testAbout": whenToUse is empty: say when to use it, and name the sibling operation to use otherwise',
    ]);
    expect(about({ verify: undefined })).toEqual([
      'Operation "testAbout": no verify: say how to check its result ({ kind: none | frames | project | read, why })',
    ]);
    expect(about({ verify: { kind: "look", why: "x" } })).toEqual([
      'Operation "testAbout": verify.kind "look" is not one of none, frames, project, read',
    ]);
    expect(about({ verify: { kind: "none", why: "" } })).toEqual([
      'Operation "testAbout": verify.why is empty: say in a sentence how to check the result',
    ]);
  });

  it("uses the engine's unit words (one list for operations and props)", () => {
    expect(UNIT_WORDS).toBe(ENGINE_UNIT_WORDS);
  });

  it("takes the fixed unit words and refuses seconds for time", () => {
    for (const unit of ["degrees", "a fraction 0–1", "percent", "frames per second"])
      expect(about({ fields: { n: `How much, in ${unit}.` } }), unit).toEqual([]);
    expect(about({ fields: { n: "How long, in seconds." } })).toEqual([
      'Operation "testAbout": the description of "n" measures time in seconds: Kinetic\'s time is whole frames',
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
