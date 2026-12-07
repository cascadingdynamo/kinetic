/**
 * Clip groups on the Timeline (plan Task 37, #11): clips that share a `group` select together,
 * so a drag, a nudge or a track move takes the whole group through the selection's own
 * `moveClips` (Task 28), never beside it. Linking an audio clip to a visual one is a group of
 * two (owner answer 6).
 */
import type { ProjectDoc } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { EMPTY_SELECTION } from "../../src/shared/selection.js";
import { nudgeCall } from "../../src/ui/panels/timeline/model/edits.js";
import { buildTimeline, groupOf } from "../../src/ui/panels/timeline/model/model.js";
import { selectionAfterClick } from "../../src/ui/panels/timeline/model/select.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

type Obj = Record<string, unknown>;

/** The small project with `a` (visual, main) and `s` (audio, sound) linked, and `c` and `d` in
    another group. */
function grouped(): ProjectDoc {
  const doc = timelineDoc() as unknown as { tracks: { clips: Obj[] }[] };
  const set = (id: string, group: string) => {
    for (const t of doc.tracks) for (const c of t.clips) if (c.id === id) c.group = group;
  };
  set("a", "link");
  set("s", "link");
  set("c", "pair");
  set("d", "pair");
  return doc as unknown as ProjectDoc;
}

const plain = { shift: false, ctrl: false };
const clipHit = (clip: string, track: string) => ({ kind: "clip", clip, track, frame: 0 }) as const;

describe("clip groups on the Timeline", () => {
  const m = buildTimeline(grouped());
  const widen = (id: string) => groupOf(m, id);

  it("the model reads each clip's group", () => {
    expect(m.clips.get("a")?.group).toBe("link");
    expect(m.clips.get("b")?.group).toBeUndefined();
  });

  it("a clip's group is every clip sharing its id, the clip itself last; alone it is itself", () => {
    expect(groupOf(m, "a")).toEqual(["s", "a"]);
    expect(groupOf(m, "s")).toEqual(["a", "s"]);
    expect(groupOf(m, "b")).toEqual(["b"]);
    expect(groupOf(m, "nope")).toEqual(["nope"]);
  });

  it("a click on a grouped clip selects its group, the clicked clip primary", () => {
    const s = selectionAfterClick(EMPTY_SELECTION, clipHit("a", "main"), plain, widen);
    expect(s.clips).toEqual(["s", "a"]);
  });

  it("a plain click on a clip whose group is the whole selection narrows to that clip", () => {
    const group = selectionAfterClick(EMPTY_SELECTION, clipHit("a", "main"), plain, widen);
    const one = selectionAfterClick(group, clipHit("a", "main"), plain, widen);
    expect(one.clips).toEqual(["a"]);
    // the other member too, and an edge's click the same
    const edge = { kind: "edge", clip: "s", track: "sound", edge: "start" } as const;
    expect(selectionAfterClick(group, edge, plain, widen).clips).toEqual(["s"]);
    // a click on the lone clip goes back out to its group
    expect(selectionAfterClick(one, clipHit("a", "main"), plain, widen).clips).toEqual(["s", "a"]);
  });

  it("a click still widens when the selection holds more than the group", () => {
    const b = selectionAfterClick(EMPTY_SELECTION, clipHit("b", "main"), plain, widen);
    const more = selectionAfterClick(b, clipHit("a", "main"), { ...plain, shift: true }, widen);
    expect(selectionAfterClick(more, clipHit("a", "main"), plain, widen).clips).toEqual(["s", "a"]);
  });

  it("Shift adds the whole group; Ctrl takes the whole group out, or puts it in", () => {
    const b = selectionAfterClick(EMPTY_SELECTION, clipHit("b", "main"), plain, widen);
    const both = selectionAfterClick(b, clipHit("c", "main"), { ...plain, shift: true }, widen);
    expect(both.clips).toEqual(["b", "d", "c"]);
    const out = selectionAfterClick(both, clipHit("d", "over"), { ...plain, ctrl: true }, widen);
    expect(out.clips).toEqual(["b"]);
    const back = selectionAfterClick(out, clipHit("d", "over"), { ...plain, ctrl: true }, widen);
    expect(back.clips).toEqual(["b", "c", "d"]);
  });

  it("a key's click selects its clip's group with the key", () => {
    const g = buildTimeline(
      (() => {
        const doc = grouped() as unknown as { tracks: { clips: Obj[] }[] };
        for (const c of doc.tracks[0]?.clips ?? []) if (c.id === "b") c.group = "link";
        return doc as unknown as ProjectDoc;
      })(),
    );
    const hit = {
      kind: "keyframe",
      clip: "b",
      key: "k2",
      track: "main",
      path: ["transform", "x"],
    } as const;
    const s = selectionAfterClick(EMPTY_SELECTION, hit, plain, (id) => groupOf(g, id));
    expect(s).toMatchObject({ clips: ["a", "s", "b"], keyframes: ["k2"] });
  });

  it("without a group reader a click selects only the clip (as before)", () => {
    expect(selectionAfterClick(EMPTY_SELECTION, clipHit("a", "main"), plain).clips).toEqual(["a"]);
  });

  it("a linked audio clip moves with its visual clip as one moveClips (a group of two)", () => {
    const [first, ...rest] = groupOf(m, "a");
    const call = nudgeCall(m, first as string, 5, rest);
    expect(call).toEqual({ type: "moveClips", payload: { clips: ["s", "a"], by: 5 } });
  });
});
