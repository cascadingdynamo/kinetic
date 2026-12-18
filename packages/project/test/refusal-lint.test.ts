/**
 * The refusal lint (Task 47) over every public operation's documented refusals, as `runAbout`
 * really gives them on the example project. Two tiers (owner):
 *
 * - HARD, no exceptions: no stack trace, and every refusal has a code.
 * - DEFAULTS, exceptions allowed with a written reason on the documented refusal
 *   (`exceptions: { <rule>: "<why>" }`), counted here so the list can only shrink: at most ~200
 *   characters, names the thing or field it is about, and says what would work.
 */
import { type Sentence, say } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  baseOlderRefusal,
  baseUnknownRefusal,
  changedSince,
  conflictRefusal,
  exampleProject,
  getOperation,
  type Operation,
  publicOperationTypes,
  REFUSAL_RULES,
  refusalLint,
  runAbout,
} from "../src/index.js";

/** Documented exceptions to the default rules, across every operation. Lower it when one goes;
    a new one needs its written reason and this number raised in the same change. */
const EXCEPTIONS_BUDGET = 1;

const ops = () => publicOperationTypes().map((t) => getOperation(t) as Operation<unknown>);

describe("refusalLint", () => {
  it("flags a stack, a missing code, a long message, no name and no fix", () => {
    expect(
      refusalLint(
        { code: "", message: `x failed: boom\n    at f (a.js:1:2)${"y".repeat(200)}` as Sentence },
        ["clip"],
      ),
    ).toEqual({
      hard: ["it has no code", "it shows a stack trace"],
      defaults: ["length", "names", "fix"],
    });
  });

  it("passes a refusal that names its field and what would work", () => {
    expect(
      refusalLint(
        {
          code: "clip.notFound",
          message: say`There is no clip "titel". Clips on track Main: title, box.`,
          field: "clip",
          accepted: ["title", "box"],
        },
        ["clip"],
      ),
    ).toEqual({ hard: [], defaults: [] });
  });
});

describe("refusalLint: a field", () => {
  it("must be a member of the payload (its first part)", () => {
    const r = { code: "clip.overlap", message: say`Clip "a" would overlap. Use frame 9.` };
    expect(refusalLint({ ...r, field: "put.0.clip.from" }, ["remove", "put"]).hard).toEqual([]);
    expect(refusalLint({ ...r, field: "from" }, ["clip", "edge", "frame"]).hard).toEqual([
      'its field "from" is not a member of the payload',
    ]);
  });
});

describe("the conflict refusal passes the lint", () => {
  it("conflict.baseUnknown", () => {
    const r = baseUnknownRefusal("fedcba9876543210");
    expect(r.code).toBe("conflict.baseUnknown");
    // the current one would pass as a base without a read
    expect(r).not.toHaveProperty("revision");
    expect(refusalLint(r, []), r.message).toEqual({ hard: [], defaults: [] });
  });

  it("conflict.baseUnknown for a request, its id cut", () => {
    const r = baseUnknownRefusal("", "r".repeat(64));
    expect(r.code).toBe("conflict.baseUnknown");
    expect(r.message).not.toContain("r".repeat(21));
    expect(refusalLint(r, []), r.message).toEqual({ hard: [], defaults: [] });
  });

  it("conflict.baseUnknown for a read older than the request's last step", () => {
    const r = baseOlderRefusal("r".repeat(64));
    expect(r.code).toBe("conflict.baseUnknown");
    expect(r.message).not.toContain("r".repeat(21));
    expect(refusalLint(r, []), r.message).toEqual({ hard: [], defaults: [] });
  });

  it("conflict.changedSince, one value and several, a gone clip", () => {
    const base = exampleProject();
    const now = structuredClone(base) as { tracks: { clips: { props: object }[] }[] };
    const title = now.tracks[1]?.clips[0] as { props: Record<string, unknown> };
    title.props.text = "x".repeat(300);
    const gone = { ...base, tracks: [] };
    const planned = [{ clip: "title", path: [] }];
    for (const doc of [now, gone]) {
      const r = conflictRefusal(changedSince(base, doc), planned, doc);
      expect(r?.code).toBe("conflict.changedSince");
      expect(r).not.toHaveProperty("revision");
      if (r) expect(refusalLint(r, []), r.message).toEqual({ hard: [], defaults: [] });
    }
  });
});

describe("every documented refusal passes the lint", () => {
  let used = 0;
  for (const op of ops()) {
    const fields = Object.keys(op.about?.fields ?? {});
    for (const [i, r] of runAbout(op).refusals.entries()) {
      const documented = op.about?.refusals[i];
      it(`${op.type}: ${r.when}`, () => {
        expect(r.refusal, "refused").toBeDefined();
        if (!r.refusal) return;
        const lint = refusalLint(r.refusal, fields);
        expect(lint.hard).toEqual([]);
        const excused = documented?.exceptions ?? {};
        for (const [rule, why] of Object.entries(excused)) {
          expect(REFUSAL_RULES, rule).toContain(rule);
          expect(why.trim(), `${rule} needs a written reason`).not.toBe("");
        }
        expect(
          lint.defaults.filter((rule) => !(rule in excused)),
          r.refusal.message,
        ).toEqual([]);
      });
      used += Object.keys(documented?.exceptions ?? {}).length;
    }
  }

  it("keeps the exceptions within their budget", () => {
    expect(used).toBeLessThanOrEqual(EXCEPTIONS_BUDGET);
    // the budget only shrinks: lower it when an exception goes
    expect(used).toBe(EXCEPTIONS_BUDGET);
  });
});
