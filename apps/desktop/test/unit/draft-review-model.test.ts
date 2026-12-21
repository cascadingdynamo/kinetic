import { describe, expect, it } from "vitest";
import type { DraftReview } from "../../src/shared/bridge.js";
import {
  acceptable,
  choose,
  countsOf,
  failedReview,
  rowsOf,
} from "../../src/ui/drafts/review-model.js";

const field = { clip: "title", path: ["props", "text"], current: "Mine", proposed: "Theirs" };
const call = { type: "setProp", payload: {} };
const review = (...changes: DraftReview["steps"][number]["change"][]): DraftReview => ({
  revision: "r",
  project: "p",
  interrupted: false,
  applied: false,
  maybeApplied: false,
  steps: changes.map((change) => ({ call, change })),
  calls: [],
  ids: [],
});

describe("the draft review's rows", () => {
  const r = review(
    { status: "selected" },
    { status: "conflict", field },
    { status: "blocked", reason: "The timing changed." },
    { status: "unchanged" },
  );

  it("takes clean changes, keeps your value where both changed, and offers no blocked one", () => {
    expect(rowsOf(r).map((row) => [row.kind, row.on])).toEqual([
      ["take", true],
      ["both", false],
      ["blocked", false],
      ["unchanged", false],
    ]);
    expect(countsOf(rowsOf(r))).toEqual({ kept: 1, dropped: 2, both: 1 });
  });

  it("skips a change, and takes the agent's value only as review showed it", () => {
    expect(choose(r, [], 0, false)).toEqual(["skip", null, null, null]);
    expect(choose(r, ["skip"], 0, true)).toEqual([null, null, null, null]);
    expect(choose(r, [], 1, true)).toEqual([null, field, null, null]);
    const taken = review({ status: "selected", field });
    expect(rowsOf(taken)[0]).toMatchObject({ kind: "both", on: true });
    expect(choose(taken, [field], 0, false)).toEqual([null]);
  });
});

describe("accept", () => {
  it("waits for the review of the choices on screen, and for something to write", () => {
    const choices = ["skip" as const];
    const r = { ...review({ status: "skipped" }), calls: [call] };
    expect(acceptable(r, choices, choices)).toBe(true);
    // a choice made since: the review on screen is of the choices before it
    expect(acceptable(r, [], choices)).toBe(false);
    expect(acceptable(null, choices, choices)).toBe(false);
    expect(acceptable({ ...r, calls: [] }, choices, choices)).toBe(false);
  });
});

describe("a review that failed", () => {
  it("lists the drafts again when the draft changed or went, else goes back to the last choices", () => {
    expect(failedReview("draft.changed", null)).toBe("relist");
    expect(failedReview("draft.missing", [])).toBe("relist");
    const last = ["skip" as const];
    expect(failedReview("draft.invalid", last)).toBe(last);
    // the first review failed: no choices to go back to, Discard stays
    expect(failedReview("draft.invalid", null)).toEqual([]);
  });
});

describe("a change that can't go in alone", () => {
  it("names the change turned off before it that it needs, when only the choice blocked it", () => {
    const r = review({ status: "skipped" }, { status: "blocked", reason: "inputs" });
    // in the review with no choices both went in
    expect(rowsOf(r, ["selected", "selected"])[1]).toMatchObject({ kind: "blocked", needs: 0 });
    // blocked with no choices too: the project's own reason, not the choice
    expect(rowsOf(r, ["selected", "blocked"])[1]?.needs).toBeUndefined();
    expect(rowsOf(r)[1]?.needs).toBeUndefined();
  });
});
