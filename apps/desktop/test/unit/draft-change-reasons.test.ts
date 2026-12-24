/** Why a change of a draft can't go in, in the review's words, and the way back (#401). */
import { exampleProject, type HeldBack } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import type { DraftChange, DraftReview } from "../../src/shared/bridge.js";
import { missingFor, reasonFor } from "../../src/ui/drafts/change-reasons.js";

const field = { clip: "title", path: ["props", "text"], current: "Mine", proposed: "Theirs" };
const blocked = (held?: Partial<HeldBack>, needs?: number): DraftChange => ({
  status: "blocked",
  reason: "Clip is locked.",
  ...(held ? { held: { why: "measured", leftOut: [], edited: false, ...held } } : {}),
  ...(needs === undefined ? {} : { needs }),
});
const review = (...changes: DraftChange[]): DraftReview => ({
  revision: "r",
  project: "p",
  components: 0,
  interrupted: false,
  applied: false,
  maybeApplied: false,
  steps: changes.map((change) => ({ call: { type: "setProp", payload: {} }, change })),
  calls: [],
  ids: [],
});
const doc = {
  ...exampleProject(),
  markers: [
    { id: "mk_goal", name: "Goal", frame: 60 },
    { id: "mk_1", frame: 45 },
  ],
};
const gone = { tracks: [{ id: "main", clips: [{ id: "old", name: "Logo" }] }] };
const names = { doc, earlier: [gone] };
const why = (r: DraftReview) => reasonFor(r, r.steps.length - 1, names, (i) => `Change ${i}`);
const at = (path: string[], clip = "title") => ({ clip, path });

describe("why a change can't go in", () => {
  it.each<[string, HeldBack["at"], string]>([
    ["a trim", at(["duration"]), "Length of “Text” changed since the draft was made"],
    ["a move", at(["from"]), "Start of “Text” changed since the draft was made"],
    ["a value", at(["transform", "opacity"]), "Opacity of “Text” changed since the draft was made"],
    ["a removed clip", at([], "old"), "“Logo” was removed since the draft was made"],
    ["a clip brought back", at([]), "Clip “Text” changed since the draft was made"],
    ["an unknown clip", at([], "c_9"), "The project changed since the draft was made"],
    [
      "an unknown track",
      { path: ["tracks", "t_9"] },
      "The project changed since the draft was made",
    ],
    ["a track", { path: ["tracks", "main"] }, "Track “Main” changed since the draft was made"],
    [
      "the order of tracks",
      { path: ["tracks", "#order"] },
      "The project changed since the draft was made",
    ],
    [
      "a marker",
      { path: ["markers", "mk_goal", "frame"] },
      "Marker “Goal” changed since the draft was made",
    ],
    [
      "a marker without a name",
      { path: ["markers", "mk_1"] },
      "Marker at 1.50s changed since the draft was made",
    ],
    [
      "an unknown marker",
      { path: ["markers", "mk_9"] },
      "The project changed since the draft was made",
    ],
    ["the whole project", { path: [] }, "The project changed since the draft was made"],
    ["nothing it can name", undefined, "The project changed since the draft was made"],
  ])("says what was edited: %s", (_, where, words) => {
    expect(why(review(blocked({ edited: true, ...(where ? { at: where } : {}) })))).toBe(words);
  });

  it("names the one change left out, and how to have it", () => {
    const needs = (change: DraftChange) => why(review(change, blocked({ leftOut: [0] })));
    expect(needs({ status: "skipped" })).toBe("Needs “Change 0”, which is off");
    expect(needs({ status: "conflict", field })).toBe("Needs “Change 0” set to Proposed");
    expect(needs(blocked({ edited: true }))).toBe("Needs “Change 0”, which can't go in either");
  });

  it("counts more than one, and trusts what replay proved before what may hold it back", () => {
    const off: DraftChange = { status: "skipped" };
    expect(why(review(off, off, blocked({ leftOut: [0, 1] })))).toBe(
      "Needs 2 changes that are left out",
    );
    expect(why(review(off, off, blocked({ leftOut: [0, 1], edited: true }, 1)))).toBe(
      "Needs “Change 1”, which is off",
    );
  });

  it("says both causes in one sentence", () => {
    const off: DraftChange = { status: "skipped" };
    const held = { at: at(["duration"]), edited: true };
    expect(why(review(off, blocked({ ...held, leftOut: [0] })))).toBe(
      "Length of “Text” changed since the draft was made, and “Change 0” is left out",
    );
    expect(why(review(off, off, blocked({ ...held, leftOut: [0, 1] })))).toBe(
      "Length of “Text” changed since the draft was made, and 2 changes are left out",
    );
  });

  it("without a cause: the operation's words, the lock, or only that it is different", () => {
    expect(why(review(blocked({ why: "refused" })))).toBe("Clip is locked");
    expect(why(review(blocked({ why: "unknown" })))).toBe("What it depends on is different now");
    const lock = review(blocked());
    lock.steps[0] = {
      change: blocked(),
      call: { type: "setTrackMeta", payload: { locked: false } },
    };
    expect(why(lock)).toBe("A draft can't turn off “Lock Track”");
  });
});

describe("the changes to turn on for one that is held back", () => {
  const off: DraftChange = { status: "skipped" };
  const last = (r: DraftReview) => missingFor(r, r.steps.length - 1);
  it("are the ones left out, also behind another held back one", () => {
    expect(last(review(off, { status: "conflict", field }, blocked({ leftOut: [0, 1] })))).toEqual([
      0, 1,
    ]);
    expect(last(review(off, blocked({ leftOut: [0] }), blocked({ leftOut: [1] })))).toEqual([0]);
    expect(last(review(off, off, blocked({ leftOut: [0, 1] }, 1)))).toEqual([1]);
  });
  it("are none when turning them on isn't enough", () => {
    expect(last(review(off, blocked({ leftOut: [0], edited: true })))).toEqual([]);
    expect(last(review(off, blocked({ edited: true }), blocked({ leftOut: [0, 1] })))).toEqual([]);
    expect(last(review(blocked()))).toEqual([]);
    expect(last(review(off))).toEqual([]);
  });
});
