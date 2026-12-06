/**
 * Where a clip may go on a track (`placement.ts`): the nearest free start, how far an edge may be
 * trimmed, where a clip may be split. The operations' overlap refusals and the Timeline's drags
 * both use these, so the spot a drag shows is the one a refusal names (one rule, not two).
 */
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  type ClipSpan,
  nearestFreeDelta,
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
  it("keeps a key before the clip's start at frame 0 or later (its lead)", () => {
    // a key 5 frames before the start: the clip starts at frame 5 at the earliest
    expect(nearestFreeStart([], 10, 3, 5)).toBe(5);
    expect(nearestFreeStart([], 10, 3, 0)).toBe(3);
    // the gap before c (100–110), from 5: a 10-frame clip fits at 5..90
    expect(nearestFreeStart([c], 10, 0, 5)).toBe(5);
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

describe("nearestFreeDelta", () => {
  it("keeps a delta every moved clip fits at", () => {
    expect(nearestFreeDelta([{ moved: [a], others: [b] }], 10)).toBe(10);
  });
  it("never counts the clips moved together as obstacles", () => {
    // a and b side by side: moved together by 5, neither is in the other's way
    const side = { id: "s", from: 30, end: 60 };
    expect(nearestFreeDelta([{ moved: [a, side], others: [] }], 5)).toBe(5);
  });
  it("moves to the nearest delta that fits every clip, an earlier one winning a tie", () => {
    // a (0–30) by 50 would hit b (60–90): it fits up to 30 or from 90
    expect(nearestFreeDelta([{ moved: [a], others: [b] }], 50)).toBe(30);
    expect(nearestFreeDelta([{ moved: [a], others: [b] }], 70)).toBe(90);
    // a tie: 60 is 30 from both 30 and 90
    expect(nearestFreeDelta([{ moved: [a], others: [b] }], 60)).toBe(30);
  });
  it("holds every track the clips land on to it at once", () => {
    const d = { id: "d", from: 0, end: 10 };
    const wall = { id: "w", from: 25, end: 40 };
    // a fits by up to 30 or from 90; d (another track) must clear w: by up to 15 or from 40
    expect(
      nearestFreeDelta(
        [
          { moved: [a], others: [b] },
          { moved: [d], others: [wall] },
        ],
        30,
      ),
    ).toBe(15);
  });
  it("never moves a clip before frame 0", () => {
    expect(nearestFreeDelta([{ moved: [b], others: [] }], -100)).toBe(-60);
    expect(nearestFreeDelta([{ moved: [b], others: [a] }], -100)).toBe(-30);
  });
  it("never moves a clip's key before frame 0", () => {
    // b (60–90) with a key 10 frames before its start: it moves back by 50 at most
    const led = { ...b, lead: 10 };
    expect(nearestFreeDelta([{ moved: [led], others: [] }], -100)).toBe(-50);
    expect(nearestFreeDelta([{ moved: [led, { ...c, lead: 0 }], others: [] }], -100)).toBe(-50);
  });
  it("gives what nearestFreeStart gives for one clip (property)", () => {
    const r = rng(11);
    for (let i = 0; i < 2000; i++) {
      const others = spansOf(r, 6);
      const from = Math.floor(r() * 200);
      const lead = r() < 0.3 ? Math.floor(r() * 20) : 0;
      const moved = {
        id: "m",
        from: from + lead,
        end: from + lead + 1 + Math.floor(r() * 30),
        lead,
      };
      const wanted = Math.floor(r() * 300) - 50;
      expect(nearestFreeDelta([{ moved: [moved], others }], wanted - moved.from) + moved.from).toBe(
        nearestFreeStart(others, moved.end - moved.from, wanted, lead),
      );
    }
  });
  it("finds the nearest delta a plain search finds, on several tracks at once (property)", () => {
    const r = rng(12);
    for (let i = 0; i < 500; i++) {
      const groups = Array.from({ length: 1 + Math.floor(r() * 3) }, () => {
        const all = spansOf(r, 8);
        const moved = all
          .filter(() => r() < 0.4)
          .map((x) => ({ ...x, lead: r() < 0.3 ? Math.min(x.from, Math.floor(r() * 15)) : 0 }));
        const ids = new Set(moved.map((x) => x.id));
        return { moved, others: all.filter((x) => !ids.has(x.id)) };
      });
      const wanted = Math.floor(r() * 200) - 100;
      const fits = (d: number) =>
        groups.every((g) =>
          g.moved.every(
            (s) =>
              s.from + d >= (s.lead ?? 0) &&
              g.others.every((o) => s.end + d <= o.from || o.end <= s.from + d),
          ),
        );
      let want = Number.NaN;
      for (let k = 0; k <= 2000 && Number.isNaN(want); k++)
        for (const d of [wanted - k, wanted + k])
          if (fits(d)) {
            want = d;
            break;
          }
      expect(nearestFreeDelta(groups, wanted)).toBe(want);
    }
  });
});

/** A seeded generator, so a failure repeats. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Up to `n` spans side by side with random gaps (a valid track). */
function spansOf(r: () => number, n: number): ClipSpan[] {
  const out: ClipSpan[] = [];
  let at = Math.floor(r() * 20);
  for (let i = 0; i < Math.floor(r() * (n + 1)); i++) {
    const from = at;
    const end = from + 1 + Math.floor(r() * 25);
    out.push({ id: `s${i}`, from, end });
    at = end + Math.floor(r() * 3) * Math.floor(r() * 15);
  }
  return out;
}
