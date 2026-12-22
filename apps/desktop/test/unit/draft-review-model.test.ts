import { describe, expect, it } from "vitest";
import type { DraftReview } from "../../src/shared/bridge.js";
import {
  carried,
  choose,
  countsOf,
  draftTimes,
  madeOf,
  namedCalls,
  onlyTurned,
  rowsOf,
  withoutAdded,
} from "../../src/ui/drafts/review-model.js";

const field = { clip: "title", path: ["props", "text"], current: "Mine", proposed: "Theirs" };
const call = { type: "setProp", payload: {} };
const review = (...changes: DraftReview["steps"][number]["change"][]): DraftReview => ({
  revision: "r",
  project: "p",
  components: 0,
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

describe("a change that can't go in alone", () => {
  it("names the change replay says keeps it out, not the nearest one that is off", () => {
    const blocked = { status: "blocked" as const, reason: "inputs" };
    const off = [{ status: "skipped" as const }, { status: "conflict" as const, field }];
    expect(rowsOf(review(...off, { ...blocked, needs: 0 }))[2]).toMatchObject({ needs: 0 });
    expect(rowsOf(review(...off, blocked))[2]?.needs).toBeUndefined();
  });
});

describe("the call a row names", () => {
  const move = (from: number) => ({ type: "moveClip", payload: { clip: "title", from } });
  const rate = { type: "updateSettings", payload: { fps: 60 } };
  const names = { settings: { fps: 24 } };
  it("is the one that is written, at the rate the written calls before it leave", () => {
    const r = {
      ...review({ status: "selected" }, { status: "skipped" }, { status: "selected" }),
      calls: [rate, move(90)],
    };
    const steps = r.steps.map((s, i) => ({ ...s, call: i === 0 ? rate : move(10), names }));
    expect(namedCalls({ ...r, steps }, { settings: { fps: 30 } })).toEqual([
      { call: rate, fps: 30 },
      // left out: as proposed, at the rate the draft had
      { call: move(10), fps: 24 },
      { call: move(90), fps: 60 },
    ]);
  });
});

describe("the project's names beside what a draft adds", () => {
  it("leaves out only the ids the draft gives to its own", () => {
    const m = [{ id: "m", type: "Blur" }];
    const clips = ["mine", "same"].map((id) => ({ id, modifiers: m }));
    const doc = { tracks: [{ id: "t", clips }], assets: [{ id: "a" }, { id: "b" }] };
    const adds = (type: string, payload: object) => ({
      call: { type, payload },
      change: { status: "skipped" as const },
    });
    const ids = (d: unknown) => JSON.parse(JSON.stringify(d));
    expect(withoutAdded(doc, [adds("removeClip", { clip: "same" })])).toBe(doc);
    expect(
      ids(
        withoutAdded(doc, [
          adds("addTrack", { track: { id: "t", clips: [{ id: "same" }] } }),
          adds("addAsset", { asset: { id: "a" } }),
          adds("addModifier", { clip: "mine", modifier: { id: "m" } }),
        ]),
      ),
    ).toEqual({
      tracks: [{ clips: [{ id: "mine", modifiers: [{ type: "Blur" }] }, { modifiers: m }] }],
      assets: [{}, { id: "b" }],
    });
  });
});

describe("what a choice shows", () => {
  const at = { clip: "title", path: ["duration"] };
  const held = (leftOut: number[]) => ({ why: "measured" as const, at, leftOut, edited: true });
  const blocked = (leftOut: number[]) => ({
    status: "blocked" as const,
    reason: "inputs",
    held: held(leftOut),
  });
  const seen = review({ status: "selected" }, blocked([]));
  const look = { review: seen, choices: [], wanted: [], changed: 0, made: madeOf(seen) };

  it("is no change but the creator's own when a blocked row only gets another reason", () => {
    const now = review({ status: "skipped" }, blocked([0]));
    expect(onlyTurned(look, now, ["skip"])).toBe(true);
  });
  it("is another change when a row they didn't turn goes in or out", () => {
    const now = review({ status: "skipped" }, { status: "selected" });
    expect(onlyTurned(look, { ...now, calls: [call] }, ["skip"])).toBe(false);
  });
});

describe("the time in the list of drafts", () => {
  const at = (day: number, h: number, m: number, s = 0) =>
    new Date(2026, 11, day, h, m, s).getTime();
  const now = at(21, 18, 0);
  const times = (...saved: number[]) =>
    draftTimes(
      saved.map((s, i) => ({ agent: "A", id: `d${i}`, saved: s })),
      now,
    );
  it("is the time of day, with the date when it isn't today", () => {
    expect(times(at(21, 14, 32), at(20, 9, 5))).toEqual(["2:32 PM", "Dec 20, 9:05 AM"]);
  });
  it("has the seconds only when two drafts of one agent would read the same", () => {
    expect(times(at(21, 14, 32, 5), at(21, 14, 32, 40), at(21, 14, 33))).toEqual([
      "2:32:05 PM",
      "2:32:40 PM",
      "2:33 PM",
    ]);
    const two = ["A", "B"].map((agent) => ({ agent, id: "d", saved: at(21, 14, 32) }));
    expect(draftTimes(two, now)).toEqual(["2:32 PM", "2:32 PM"]);
  });
  it("has a number when even the second is the same, which stays with its draft", () => {
    const said = new Map<string, string>();
    const saved = at(21, 14, 32, 5);
    const [a, b, c] = ["a", "b", "c"].map((id) => ({ agent: "A", id, saved })) as [
      { agent: string; id: string; saved: number },
      { agent: string; id: string; saved: number },
      { agent: string; id: string; saved: number },
    ];
    const time = "2:32:05 PM";
    expect(draftTimes([b, c], now, said)).toEqual([time, `${time} (2)`]);
    expect(draftTimes([c, a, b], now, said)).toEqual([`${time} (2)`, `${time} (3)`, time]);
    // written again in the same minute it is no second draft
    const again = { ...a, saved: at(21, 14, 32, 9) };
    expect(draftTimes([a], now, said)).toEqual(["2:32 PM"]);
    expect(draftTimes([again], now, said)).toEqual(["2:32 PM"]);
  });
});

describe("choices for another version of the draft or project", () => {
  const seen = review({ status: "skipped" }, { status: "conflict", field });
  it("hold for the same call, and Proposed only for the comparison it was taken in", () => {
    const choices = ["skip" as const, field];
    expect(
      carried(seen, review({ status: "skipped" }, { status: "selected", field }), choices),
    ).toBe(choices);
    const other = review({ status: "skipped" }, { status: "conflict", field });
    expect(carried(seen, other, choices)).toEqual(["skip", null]);
    const replaced = {
      ...other,
      steps: other.steps.map((s) => ({ ...s, call: { ...call, type: "x" } })),
    };
    expect(carried(seen, replaced, choices)).toEqual([null, null]);
  });
});
