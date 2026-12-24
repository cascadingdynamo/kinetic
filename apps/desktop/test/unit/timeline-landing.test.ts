/**
 * Where a new clip lands with no pointer to say so (`model/landing.ts`): the focused track, else
 * the top visual track (a sound: the first audio track with room), else a new one. A track takes
 * it only when it is the right kind, unlocked, shown and free for the clip's whole length.
 */
import { describe, expect, it } from "vitest";
import { landing, landingTrack, laneRefuses } from "../../src/ui/panels/timeline/model/landing.js";
import { updateTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

type Track = Record<string, unknown>;
const visual = (id: string, clips: Track[] = [], extra: Track = {}): Track => ({
  id,
  name: id,
  kind: "visual",
  clips,
  ...extra,
});
const rect = (id: string, from: number, duration: number): Track => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
});
const model = (tracks: Track[]) => updateTimeline(null, undefined, { ...timelineDoc(), tracks });
const land = (tracks: Track[], o: { focused?: string; kind?: "visual" | "audio" } = {}) =>
  landingTrack(model(tracks), {
    kind: o.kind ?? "visual",
    from: 30,
    length: 60,
    focused: o.focused,
  });

describe("landingTrack", () => {
  it("takes the focused track when it can hold the clip", () => {
    expect(land([visual("low"), visual("top")], { focused: "low" })).toBe("low");
  });

  it("else the top visual track: the last in the document", () => {
    expect(land([visual("low"), visual("top")])).toBe("top");
    expect(land([visual("low"), visual("top")], { focused: "gone" })).toBe("top");
  });

  it.each([
    ["locked", visual("x", [], { locked: true })],
    ["hidden", visual("x", [], { hidden: true })],
    ["taken at its last frame", visual("x", [rect("a", 89, 10)])],
    ["taken at its first frame", visual("x", [rect("a", 0, 31)])],
    ["taken in the middle", visual("x", [rect("a", 40, 5)])],
    ["taken by a clip the Timeline can't read", visual("x", [{ from: 40, duration: 5 }])],
  ])("passes over a track that is %s", (_why, x) => {
    expect(land([x, visual("top")], { focused: "x" })).toBe("top");
    // the top one: a new track over it, never one under it by surprise
    expect(land([visual("low"), x])).toBeNull();
  });

  it("fits between clips that touch it", () => {
    expect(land([visual("x", [rect("a", 0, 30), rect("b", 90, 10)])])).toBe("x");
  });

  it("never puts a drawn clip on an audio track, or a sound on a visual one", () => {
    const sound = { id: "s", name: "s", kind: "audio", clips: [] };
    expect(land([visual("v"), sound], { focused: "s" })).toBe("v");
    expect(land([visual("v"), sound], { focused: "v", kind: "audio" })).toBe("s");
    expect(land([sound])).toBeNull();
  });

  it("gives a sound the first audio track with room", () => {
    const sound = (id: string, clips: Track[]) => ({ id, name: id, kind: "audio", clips });
    const full = sound("full", [{ id: "c", asset: "snd", from: 0, duration: 200 }]);
    expect(land([full, sound("one", []), sound("two", [])], { kind: "audio" })).toBe("one");
  });

  it("needs a new track in a project with none", () => {
    expect(land([])).toBeNull();
  });
});

describe("landing where the pointer asked", () => {
  const at = (tracks: Track[], track: string | null, frame: number) =>
    landing(
      model(tracks),
      { kind: "visual", from: 0, length: 60, focused: "top" },
      { track, frame, fps: 30 },
    );

  it("takes the lane under the pointer, whatever has the focus", () => {
    expect(at([visual("low"), visual("top")], "low", 40)).toEqual({ track: "low", from: 40 });
  });

  it("at the nearest free start: nothing there moves", () => {
    expect(at([visual("a", [rect("r", 50, 100)])], "a", 40)).toEqual({ track: "a", from: 150 });
    expect(at([visual("a", [rect("r", 70, 100)])], "a", 40)).toEqual({ track: "a", from: 10 });
  });

  it("beside a clip the Timeline can't read", () => {
    expect(at([visual("a", [{ from: 50, duration: 100 }])], "a", 40)).toEqual({
      track: "a",
      from: 150,
    });
  });

  it("below the lanes, or on one gone or locked meanwhile: a new track at that frame", () => {
    for (const [tracks, track] of [
      [[visual("a")], null],
      [[visual("a")], "gone"],
      [[visual("a", [], { locked: true })], "a"],
      [[visual("a", [], { kind: "audio" })], "a"],
    ] as const)
      expect(at([...tracks], track, 40)).toEqual({ track: null, from: 40 });
  });

  it("says why a lane can't take it; a hidden one can", () => {
    const why = (extra: Track) => {
      const [lane] = model([visual("a", [], extra)]).tracks;
      return lane && laneRefuses(lane, "visual");
    };
    expect(why({ kind: "audio" })).toBe("kind");
    expect(why({ locked: true })).toBe("locked");
    expect(why({ hidden: true })).toBeUndefined();
  });
});
