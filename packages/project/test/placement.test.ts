/**
 * Where a clip may go on a track (`placement.ts`): the nearest free start, how far an edge may be
 * trimmed, where a clip may be split. The operations' overlap refusals and the Timeline's drags
 * both use these, so the spot a drag shows is the one a refusal names (one rule, not two).
 */
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  nearestFreeStart,
  type ProjectDoc,
  splitRange,
  trimRoom,
} from "../src/index.js";
import { clip, minimal } from "./fixtures.js";
import { testContext } from "./operation-kit.js";

const a = { id: "a", from: 0, end: 30 };
const b = { id: "b", from: 60, end: 90 };
const c = { id: "c", from: 100, end: 110 };

describe("nearestFreeStart", () => {
  it("keeps a start that fits", () => {
    expect(nearestFreeStart([a, b], 20, 35)).toBe(35);
  });
  it("moves to the nearest start that fits, an earlier one winning a tie", () => {
    expect(nearestFreeStart([a, b], 20, 50)).toBe(40);
    expect(nearestFreeStart([a, b], 30, 50)).toBe(30);
    expect(nearestFreeStart([a, b], 31, 50)).toBe(90);
  });
  it("never goes before frame 0", () => {
    expect(nearestFreeStart([], 10, -5)).toBe(0);
  });
});

describe("trimRoom", () => {
  it("lets a start go from the previous clip's end (or 0) to one frame before the end", () => {
    expect(trimRoom([a], "start", 90)).toEqual({ lo: 30, hi: 89 });
    expect(trimRoom([], "start", 30)).toEqual({ lo: 0, hi: 29 });
  });
  it("lets an end go from one frame after the start to the next clip's start (or on)", () => {
    expect(trimRoom([b], "end", 0)).toEqual({ lo: 1, hi: 60 });
    expect(trimRoom([a], "end", 60)).toEqual({ lo: 61, hi: Number.POSITIVE_INFINITY });
  });
});

describe("splitRange", () => {
  it("is the frames inside the clip after its first", () => {
    expect(splitRange({ from: 10, end: 40 })).toEqual({ lo: 11, hi: 39 });
  });
  it("is null for a clip 1 frame long", () => {
    expect(splitRange({ from: 10, end: 11 })).toBeNull();
  });
});

function doc(): ProjectDoc {
  const d = minimal();
  d.tracks = [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [clip("a", 0, 30), clip("b", 60, 30), clip("c", 100, 10)],
    },
  ];
  return d;
}

describe("the operations refuse with the same rule", () => {
  const ctx = testContext();
  const refusedNow = (r: object) => "refusal" in r;
  const refusal = (type: string, payload: Record<string, unknown>) => {
    const r = applyOperation(doc(), { type, payload }, ctx);
    if (!("refusal" in r)) throw new Error("not refused");
    return r.refusal;
  };
  it("moveClip's suggestion is nearestFreeStart", () => {
    const r = refusal("moveClip", { clip: "c", from: 55 });
    expect(r.accepted).toBe(nearestFreeStart([a, b], 10, 55));
  });
  it("trimClip's suggestion is the edge of trimRoom", () => {
    expect(refusal("trimClip", { clip: "a", edge: "end", frame: 70 }).accepted).toBe(
      trimRoom([b, c], "end", 0).hi,
    );
    expect(refusal("trimClip", { clip: "b", edge: "start", frame: 10 }).accepted).toBe(
      trimRoom([a, c], "start", 90).lo,
    );
  });
  it("splitClip refuses outside splitRange", () => {
    const r = splitRange({ from: 60, end: 90 });
    expect(
      refusedNow(applyOperation(doc(), { type: "splitClip", payload: { clip: "b", at: 60 } }, ctx)),
    ).toBe(true);
    expect(
      refusedNow(
        applyOperation(doc(), { type: "splitClip", payload: { clip: "b", at: r?.lo } }, ctx),
      ),
    ).toBe(false);
    expect(
      refusedNow(
        applyOperation(doc(), { type: "splitClip", payload: { clip: "b", at: r?.hi } }, ctx),
      ),
    ).toBe(false);
  });
});
