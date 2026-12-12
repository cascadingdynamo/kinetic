/**
 * A frame rate change keeps the timing in seconds (#107, owner 2026-12-06): every frame value the
 * schema marks (`frameFields`: the length, each clip's start, length, offset and content length,
 * every keyframe's frame) is rescaled to the new rate, rounded to whole frames by one rule:
 * each frame POINT is rounded half up (a clip's start and end, never its length on its own), so
 * clips that touched or were apart before still do after, and none overlap. A change that would
 * make a clip 0 frames long, or put two keys of one value on the same frame, is refused, naming
 * a frame rate that surely works. One operation (one Undo step), whose undo is exact.
 */
import { BUILTIN_MODIFIERS, defineModifier, type PropDef, p } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  applyOperation,
  FRAME_FIELD_PATHS,
  frameFields,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
  projectSchema,
  rescaleFrames,
  restoreTiming,
  restoreTimingCall,
  touchedValues,
  touchesOverlap,
  undoFootprint,
  undoReach,
  updateSettings,
} from "../src/index.js";
import { clip, kf, minimal } from "./fixtures.js";
import { describeOperation, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;

/** Every clip in its track's order, by id. */
const clipsOf = (d: ProjectDoc): Record<string, Obj> =>
  Object.fromEntries(
    (d.tracks as { clips: Obj[] }[]).flatMap((t) => t.clips.map((c) => [String(c.id), c])),
  );

function timed(): ProjectDoc {
  const d = minimal();
  d.assets = [{ id: "snd", type: "audio", path: "a.wav" }];
  d.tracks = [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        clip("c1", 0, 30, {
          offset: 6,
          contentLength: 90,
          props: { size: { keyframes: [kf("k1", 0, 0), kf("k2", 15, 10)] } },
          transform: { x: { keyframes: [kf("k3", 3, 0), kf("k4", 29, 5)] } },
          modifiers: [{ id: "m1", type: "Shadow", props: { x: { keyframes: [kf("k5", 10, 1)] } } }],
        }),
        clip("c2", 30, 45),
      ],
    },
    {
      id: "a1",
      name: "Sound",
      kind: "audio",
      clips: [{ id: "s1", asset: "snd", from: 15, duration: 40, offset: 3 }],
    },
  ];
  return d;
}

describe("frameFields", () => {
  it("are found from the schema: every frame value project.json has", () => {
    expect(frameFields(projectSchema)).toEqual(FRAME_FIELD_PATHS);
    expect(FRAME_FIELD_PATHS).toEqual([
      "settings.durationFrames",
      "tracks.*.clips.*.from",
      "tracks.*.clips.*.duration",
      "tracks.*.clips.*.offset",
      "tracks.*.clips.*.contentLength",
      "tracks.*.clips.*.props.*.keyframes.*.frame",
      "tracks.*.clips.*.transform.*.keyframes.*.frame",
      "tracks.*.clips.*.modifiers.*.props.*.keyframes.*.frame",
    ]);
  });
});

describe("rescaleFrames", () => {
  it("30 to 60 fps doubles every frame value; the rest stays", () => {
    const r = rescaleFrames(timed(), 30, 60);
    if ("problem" in r) throw new Error(r.problem.message);
    const c = clipsOf(r.doc);
    expect((r.doc.settings as Obj).durationFrames).toBe(900);
    expect(c.c1).toMatchObject({ from: 0, duration: 60, offset: 12, contentLength: 180 });
    expect(c.c1?.props).toEqual({ size: { keyframes: [kf("k1", 0, 0), kf("k2", 30, 10)] } });
    expect(c.c1?.transform).toEqual({ x: { keyframes: [kf("k3", 6, 0), kf("k4", 58, 5)] } });
    expect(c.c1?.modifiers).toEqual([
      { id: "m1", type: "Shadow", props: { x: { keyframes: [kf("k5", 20, 1)] } } },
    ]);
    expect(c.c2).toMatchObject({ from: 60, duration: 90 });
    expect(c.s1).toMatchObject({ from: 30, duration: 80, offset: 6 });
    // the frame rate itself is the caller's (updateSettings)
    expect((r.doc.settings as Obj).fps).toBe(30);
  });

  it("rounds each start and end, so clips that touched still touch and none overlap", () => {
    // 7 frames each at 30 fps, end to end; at 24 fps each is 5.6 frames
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [0, 7, 14, 21, 28].map((f, i) => clip(`c${i}`, f, 7)),
      },
    ];
    const r = rescaleFrames(d, 30, 24);
    if ("problem" in r) throw new Error(r.problem.message);
    const list = (r.doc.tracks as { clips: { from: number; duration: number }[] }[])[0]?.clips;
    for (let i = 1; i < (list?.length ?? 0); i++) {
      const a = list?.[i - 1];
      const b = list?.[i];
      expect(a && b && a.from + a.duration).toBe(b?.from);
    }
    // half up: 7 * 0.8 = 5.6 → 6, 14 * 0.8 = 11.2 → 11
    expect(list?.map((c) => [c.from, c.duration])).toEqual([
      [0, 6],
      [6, 5],
      [11, 6],
      [17, 5],
      [22, 6],
    ]);
  });

  it("refuses a rate that makes a clip 0 frames long, naming the lowest rate that works", () => {
    const d = minimal();
    d.settings = { ...(d.settings as Obj), fps: 60 };
    d.tracks = [
      { id: "t1", name: "Main", kind: "visual", clips: [clip("c1", 0, 30), clip("c2", 36, 2)] },
    ];
    const r = rescaleFrames(d, 60, 10);
    expect(r).toMatchObject({
      problem: {
        code: "updateSettings.clipTooShort",
        field: "fps",
        accepted: { type: "updateSettings", payload: { fps: 30 } },
      },
    });
    if (!("problem" in r)) return;
    // the rate that keeps the shortest clip or key gap at 1 frame or more: every rate above it
    // works too (a lower one may, by rounding, but "or more" is always true)
    expect(r.problem.message).toBe(
      "At 10 fps the Box clip at frame 36 would be 0 frames long. Use 30 fps or more, or lengthen the clip first.",
    );
  });

  it("names a clip by its name where it has one, never by its id (review r3 m3)", () => {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [clip("c_jvsa3swm", 36, 2, { name: "Logo sting" })],
      },
    ];
    const r = rescaleFrames(d, 60, 10);
    expect("problem" in r && r.problem.message).toMatch(/^At 10 fps the clip "Logo sting" would/);
  });

  it("a content length stays at least 1 frame, as the project's length does (review r3 m2)", () => {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [clip("c1", 1, 30, { contentLength: 1 })],
      },
    ];
    const r = rescaleFrames(d, 30, 10);
    if ("problem" in r) throw new Error(r.problem.message);
    expect((d.tracks as { clips: Obj[] }[])[0]?.clips[0]?.contentLength).toBe(1);
    expect(clipsOf(r.doc).c1?.contentLength).toBe(1);
  });

  it("refuses a rate that puts two keys of one value on the same frame", () => {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [
          clip("c1", 0, 30, { props: { size: { keyframes: [kf("k1", 0, 0), kf("k2", 1, 5)] } } }),
        ],
      },
    ];
    const r = rescaleFrames(d, 30, 10);
    expect(r).toMatchObject({
      problem: {
        code: "updateSettings.keysCollide",
        accepted: { type: "updateSettings", payload: { fps: 30 } },
      },
    });
  });
});

describeOperation(updateSettings, {
  applies: [
    {
      name: "fps 30 to 60 rescales every frame value; undo puts each back exactly",
      doc: timed,
      payload: { fps: 60 },
      check: (after) => {
        expect((after.settings as Obj).fps).toBe(60);
        expect((after.settings as Obj).durationFrames).toBe(900);
        expect(clipsOf(after).c2).toMatchObject({ from: 60, duration: 90 });
      },
    },
    {
      name: "fps 30 to 24 rounds by the start and end rule",
      doc: timed,
      payload: { fps: 24 },
      check: (after) => expect(clipsOf(after).c2).toMatchObject({ from: 24, duration: 36 }),
    },
    {
      name: "fps with a length given too: the length given is kept as given",
      doc: timed,
      payload: { fps: 60, durationFrames: 100 },
      check: (after) => expect((after.settings as Obj).durationFrames).toBe(100),
    },
  ],
  refuses: [
    {
      name: "a rate that makes a clip 0 frames long",
      doc: () => {
        const d = timed();
        (d.tracks as { clips: Obj[] }[])[0]?.clips.push(clip("c9", 80, 1));
        return d;
      },
      payload: { fps: 10 },
      problem: /the Box clip at frame 80 would be 0 frames long\. Use \d+ fps or more/,
    },
  ],
});

describe("updateSettings and a locked track", () => {
  it("a frame rate change is allowed on a locked track: its clips keep their time in seconds, and undo puts them back", () => {
    // controller ruling 2026-12-06: the rescale keeps every clip at the same time in seconds, so
    // locked content doesn't change what it shows
    const locked = (d: ProjectDoc) => {
      (d.tracks as Obj[])[0] = { ...(d.tracks as Obj[])[0], locked: true };
      return d;
    };
    const before = locked(timed());
    const r = applyOperation(
      before,
      { type: "updateSettings", payload: { fps: 60 } },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(clipsOf(r.doc)).toEqual(clipsOf(at60()));
    expect((r.doc.tracks as Obj[])[0]?.locked).toBe(true);
    const back = applyOperation(r.doc, r.inverse, testContext());
    if ("problem" in back) throw new Error(back.problem);
    expect(back.doc).toEqual(before);
  });

  it("the exemption is for the rate change only: an edit to a locked clip is still refused", () => {
    const d = timed();
    (d.tracks as Obj[])[0] = { ...(d.tracks as Obj[])[0], locked: true };
    const first = String((d.tracks as { clips: Obj[] }[])[0]?.clips[0]?.id);
    const r = applyOperation(
      d,
      { type: "moveClip", payload: { clip: first, from: 500 } },
      testContext(),
    );
    expect(r).toMatchObject({
      problem:
        'Track "Main" is locked, so its clips can\'t change. Ask the user before unlocking it.',
    });
  });

  it("the same rate changes nothing but the settings", () => {
    const r = applyOperation(
      timed(),
      { type: "updateSettings", payload: { fps: 30 } },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(clipsOf(r.doc)).toEqual(clipsOf(timed()));
  });
});

/** `timed()` at 60 fps, as the change made it. */
function at60(): ProjectDoc {
  const r = applyOperation(
    timed(),
    { type: "updateSettings", payload: { fps: 60 } },
    testContext(),
  );
  if ("problem" in r) throw new Error(r.problem);
  return r.doc;
}

describeOperation(restoreTiming, {
  applies: [
    {
      name: "each value the rescale changed back as it was at 30 fps",
      doc: at60,
      payload: restoreTimingCall(timed(), at60()).payload,
      check: (after) => expect(after).toEqual(timed()),
    },
  ],
  refuses: [
    {
      name: "a clip that is gone",
      doc: at60,
      payload: { values: [{ clip: "zz", path: ["from"], value: 1 }] },
      problem: /zz/,
    },
  ],
});

/**
 * The undo of a frame rate change puts back only the values the rescale changed (review r3 C1):
 * later changes unrelated to timing stay. Other timing edits depend on the rate in either order.
 */
describe("the undo of a frame rate change, value by value", () => {
  const withEmptyTrack = (): ProjectDoc => {
    const d = timed();
    (d.tracks as Obj[]).push({ id: "t2", name: "Over", kind: "visual", clips: [] });
    return d;
  };

  it("keeps a new background since, without asking (a value that isn't timing)", () => {
    const before = withEmptyTrack();
    const ctx = testContext();
    const r = applyOperation(before, { type: "updateSettings", payload: { fps: 24 } }, ctx);
    if ("problem" in r) throw new Error(r.problem);
    const later = applyOperation(
      r.doc,
      { type: "updateSettings", payload: { background: "#ff0000" } },
      ctx,
    );
    if ("problem" in later) throw new Error(later.problem);
    const reach = undoFootprint(touchedValues(before, r.doc), [r.inverse]);
    expect(touchesOverlap(reach, touchedValues(r.doc, later.doc))).toBe(false);
    const back = applyOperation(later.doc, r.inverse, ctx);
    if ("problem" in back) throw new Error(back.problem);
    expect((back.doc.settings as Obj).fps).toBe(30);
    expect((back.doc.settings as Obj).background).toBe("#ff0000");
    expect(clipsOf(back.doc)).toEqual(clipsOf(before));
  });

  /**
   * The rescale changes the meaning of every frame value, so its undo reaches every frame value
   * of the project, not only the ones it rewrote (review r3 R-I1, controller ruling): a later
   * timing change by anyone makes the history ask ("Undo both changes?") instead of mixing two
   * rates or failing on an overlap.
   */
  describe("reaches every frame value: a later timing change makes the history ask", () => {
    // c1 0..30 and c2 30..60 at 30 fps; 0..24 and 24..48 at 24
    const pair = (): ProjectDoc => {
      const d = minimal();
      d.tracks = [
        { id: "t1", name: "Main", kind: "visual", clips: [clip("c1", 0, 30), clip("c2", 30, 30)] },
        { id: "t2", name: "Over", kind: "visual", clips: [] },
      ];
      return d;
    };
    const asks = (later: (d: ProjectDoc, ctx: OperationContext) => ProjectDoc) => {
      const before = pair();
      const ctx = testContext();
      const r = applyOperation(before, { type: "updateSettings", payload: { fps: 24 } }, ctx);
      if ("problem" in r) throw new Error(r.problem);
      const reach = undoFootprint(touchedValues(before, r.doc), [r.inverse]);
      return touchesOverlap(reach, touchedValues(r.doc, later(r.doc, ctx)));
    };
    const run = (d: ProjectDoc, call: OperationCall, ctx: OperationContext) => {
      const r = applyOperation(d, call, ctx);
      if ("problem" in r) throw new Error(r.problem);
      return r.doc;
    };

    it("restoring a removed clip depends on the rate even when no remaining clip moves (#275)", () => {
      const before = pair();
      const ctx = testContext();
      const r = applyOperation(before, { type: "removeClip", payload: { clip: "c2" } }, ctx);
      if ("problem" in r) throw new Error(r.problem);
      const after = run(r.doc, { type: "updateSettings", payload: { fps: 60 } }, ctx);
      const reach = undoFootprint(touchedValues(before, r.doc), [r.inverse]);
      expect(touchesOverlap(reach, touchedValues(r.doc, after))).toBe(true);
    });

    it("a clip added after it (at 24 fps timing, right after c2)", () => {
      const clipAg = { id: "ag", component: "Box", from: 48, duration: 24, props: {} };
      expect(
        asks((d, ctx) => run(d, { type: "addClip", payload: { track: "t1", clip: clipAg } }, ctx)),
      ).toBe(true);
    });
    it("a clip added on another track", () => {
      const clipAg = { id: "ag", component: "Box", from: 0, duration: 10, props: {} };
      expect(
        asks((d, ctx) => run(d, { type: "addClip", payload: { track: "t2", clip: clipAg } }, ctx)),
      ).toBe(true);
    });
    it("a clip whose start the rescale left alone (0 is 0 at every rate), moved", () => {
      expect(
        asks((d, ctx) => run(d, { type: "moveClip", payload: { clip: "c1", from: 100 } }, ctx)),
      ).toBe(true);
    });
    it("a prop that may count frames, set (#269: its unit isn't known here)", () => {
      expect(
        asks((d, ctx) =>
          run(
            d,
            { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 7 } },
            ctx,
          ),
        ),
      ).toBe(true);
    });
    it("a clip's name is no timing: no question", () => {
      expect(
        asks((d, ctx) =>
          run(d, { type: "setClipMeta", payload: { clip: "c1", name: "Title" } }, ctx),
        ),
      ).toBe(false);
    });
  });

  it("reaches each value it puts back: a later move of a rescaled clip makes the history ask", () => {
    const before = withEmptyTrack();
    const ctx = testContext();
    const r = applyOperation(before, { type: "updateSettings", payload: { fps: 24 } }, ctx);
    if ("problem" in r) throw new Error(r.problem);
    expect(undoReach([r.inverse])).toContainEqual({ clip: "c1", path: ["duration"] });
    expect(undoReach([r.inverse])).toContainEqual({ path: ["settings", "fps"] });
    const moved = applyOperation(
      r.doc,
      { type: "moveClip", payload: { clip: "c2", from: 100 } },
      ctx,
    );
    if ("problem" in moved) throw new Error(moved.problem);
    expect(touchesOverlap(undoReach([r.inverse]), touchedValues(r.doc, moved.doc))).toBe(true);
  });

  it("its redo is value by value too", () => {
    const before = withEmptyTrack();
    const ctx = testContext();
    const r = applyOperation(before, { type: "updateSettings", payload: { fps: 24 } }, ctx);
    if ("problem" in r) throw new Error(r.problem);
    const undone = applyOperation(r.doc, r.inverse, ctx);
    if ("problem" in undone) throw new Error(undone.problem);
    expect(undone.inverse.type).toBe("restoreTiming");
    const later = applyOperation(
      undone.doc,
      { type: "updateSettings", payload: { background: "#00ff00" } },
      ctx,
    );
    if ("problem" in later) throw new Error(later.problem);
    const redone = applyOperation(later.doc, undone.inverse, ctx);
    if ("problem" in redone) throw new Error(redone.problem);
    expect(redone.doc).toEqual({
      ...r.doc,
      settings: { ...(r.doc.settings as Obj), background: "#00ff00" },
    });
  });
});

/**
 * Component and modifier props that count frames (#269): a prop whose unit is "frames" (its
 * metadata, `p.int({ unit: "frames" })`) is rescaled with the clips, in the same one change: each
 * value rounded half up and kept in the prop's range; keyframed values too. A prop the clip
 * leaves out gets its default, rescaled, so its timing holds. A number with another unit, or none
 * declared, is left as it is.
 */
describe("updateSettings and props that count frames (#269)", () => {
  const SLAM = {
    props: {
      exitFrames: p.int({ unit: "frames", min: 1, default: 14, animatable: false }),
      startFrame: p.int({ unit: "frames", min: 0, default: 5 }),
      size: p.number({ unit: "pixels", default: 10 }),
      count: p.int({ default: 3 }),
    },
  };
  const PULSE = defineModifier({
    type: "Pulse",
    summary: "Pulses the clip.",
    props: { periodFrames: p.int({ unit: "frames", min: 1, default: 10 }) },
    apply: () => {},
  });
  // operations read only a component's props (OperationContext's `components`)
  const ctx = (
    components: ReadonlyMap<string, { props: Record<string, PropDef> }> | null,
  ): OperationContext => ({
    ...testContext(),
    components,
    modifiers: new Map([...BUILTIN_MODIFIERS, ["Pulse", PULSE]]),
  });
  const withSlam = () => new Map([["Slam", SLAM]]);

  function slams(): ProjectDoc {
    const d = minimal();
    d.tracks = [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [
          clip("c1", 0, 30, {
            component: "Slam",
            props: {
              exitFrames: 14,
              startFrame: { keyframes: [kf("k1", 0, 4), kf("k2", 10, 9)] },
              size: 10,
              count: 3,
            },
            modifiers: [{ id: "m1", type: "Pulse", props: { periodFrames: 6 } }],
          }),
          clip("c2", 30, 30, { component: "Slam", props: {} }),
        ],
      },
    ];
    return d;
  }
  const propsOf = (d: ProjectDoc, id: string) => clipsOf(d)[id]?.props as Obj;

  it("30 to 60 fps doubles them, keys included, and undo puts every value back", () => {
    const before = slams();
    const r = applyOperation(
      before,
      { type: "updateSettings", payload: { fps: 60 } },
      ctx(withSlam()),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(propsOf(r.doc, "c1")).toEqual({
      exitFrames: 28,
      startFrame: { keyframes: [kf("k1", 0, 8), kf("k2", 20, 18)] },
      size: 10,
      count: 3,
    });
    expect(((clipsOf(r.doc).c1?.modifiers ?? []) as Obj[])[0]?.props).toEqual({ periodFrames: 12 });
    // left out: the default, rescaled, so the clip keeps its timing
    expect(propsOf(r.doc, "c2")).toEqual({ exitFrames: 28, startFrame: 10 });
    const back = applyOperation(r.doc, r.inverse, ctx(withSlam()));
    if ("problem" in back) throw new Error(back.problem);
    expect(back.doc).toEqual(before);
  });

  it("rounds half up before checking the minimum", () => {
    const d = slams();
    (clipsOf(d).c1?.props as Obj).exitFrames = 2;
    const r = applyOperation(d, { type: "updateSettings", payload: { fps: 10 } }, ctx(withSlam()));
    if ("problem" in r) throw new Error(r.problem);
    // 2 frames at 30 fps round to 1 at 10, exactly the minimum
    expect(propsOf(r.doc, "c1").exitFrames).toBe(1);
    // 14 * 10 / 30 = 4.67 rounds to 5
    expect(propsOf(r.doc, "c2").exitFrames).toBe(5);
  });

  it("without the component's props (they failed to compile) its props are left as they are", () => {
    const r = applyOperation(slams(), { type: "updateSettings", payload: { fps: 60 } }, ctx(null));
    if ("problem" in r) throw new Error(r.problem);
    expect(propsOf(r.doc, "c1").exitFrames).toBe(14);
    expect(propsOf(r.doc, "c2")).toEqual({});
    // the modifier registry is always there
    expect(((clipsOf(r.doc).c1?.modifiers ?? []) as Obj[])[0]?.props).toEqual({ periodFrames: 12 });
  });

  describe("a frames prop outside its range refuses the whole change (#276)", () => {
    const withExit = (exitFrames: PropDef) => ctx(new Map([["Slam", { props: { exitFrames } }]]));
    const limits = (value: number) =>
      withExit(p.int({ unit: "frames", min: 5, max: 100, default: value }));
    const change = (fps: number) => ({ type: "updateSettings", payload: { fps } });

    it("keeps the original, names the value and accepts the rounded boundary", () => {
      const d = slams();
      propsOf(d, "c1").exitFrames = 6;
      const before = structuredClone(d);
      const r = applyBatch(
        d,
        [{ type: "updateSettings", payload: { width: 640 } }, change(15)],
        limits(14),
      );
      expect(r).toMatchObject({
        refusal: {
          code: "updateSettings.propBelowMin",
          field: "fps",
          accepted: change(23),
          message:
            "At 15 fps exitFrames of the Slam clip at frame 0 would need 3 frames, below its minimum of 5. Use 23 fps or more, or raise exitFrames first.",
        },
      });
      expect(d).toEqual(before);
      const ok = applyOperation(d, change(23), limits(14));
      if ("problem" in ok) throw new Error(ok.problem);
      expect(propsOf(ok.doc, "c1").exitFrames).toBe(5);
    });

    it.each([
      [6, 15, 23, "propBelowMin"],
      [80, 60, 37, "propPastMax"],
    ] as const)("explains the missing prop's default %i at %i fps", (value, fps, fits, code) => {
      const r = applyOperation(slams(), change(fps), limits(value));
      expect(r).toMatchObject({
        refusal: { code: `updateSettings.${code}`, accepted: change(fits) },
      });
      if (!("problem" in r)) throw new Error("expected refusal");
      expect(r.problem).toContain("default");
      expect(r.problem).toContain("exitFrames");
      expect(r.problem).toContain("clip at frame 30");
      expect(r.problem).not.toMatch(/(lower|raise) exitFrames first/);
    });

    it("considers every keyed value and even a colliding gap in the suggested rate", () => {
      const d = slams();
      propsOf(d, "c1").exitFrames = { keyframes: [kf("k1", 0, 6), kf("k2", 3, 5)] };
      for (const fps of [15, 1]) {
        expect(applyOperation(d, change(fps), limits(14))).toMatchObject({
          refusal: {
            accepted: change(27),
          },
        });
      }
      expect(applyOperation(d, change(27), limits(14))).toHaveProperty("doc");
    });

    it("also refuses a modifier whose one frame would round to zero", () => {
      const d = slams();
      const pulse = (clipsOf(d).c1?.modifiers as Obj[] | undefined)?.[0]?.props as Obj;
      pulse.periodFrames = 1;
      expect(applyOperation(d, change(10), ctx(null))).toMatchObject({
        refusal: {
          code: "updateSettings.propBelowMin",
          message: expect.stringContaining("periodFrames"),
          accepted: change(15),
        },
      });
    });

    it("leaves nested static data alone as before", () => {
      const d = slams();
      const rows = [{ delay: 6 }];
      propsOf(d, "c1").exitFrames = rows;
      const nested = withExit(p.list(p.object({ delay: p.int({ unit: "frames", min: 5 }) })));
      const r = applyOperation(d, change(15), nested);
      if ("problem" in r) throw new Error(r.problem);
      expect(propsOf(r.doc, "c1").exitFrames).toEqual(rows);
    });

    it("does not suggest a rate that breaks another default's fractional minimum", () => {
      const d = slams();
      const props = {
        delay: p.number({ unit: "frames", min: 1.01, default: 1.01 }),
        hold: p.int({ unit: "frames", max: 100, default: 80 }),
      };
      const context = ctx(new Map([["Slam", { props }]]));
      // 60 would require 160 frames for hold. At 37 it fits, but delay rounds down to 1.
      for (const fps of [60, 37]) {
        const result = applyOperation(d, change(fps), context);
        expect(result).toMatchObject({ refusal: { accepted: change(30) } });
        if (!("problem" in result)) throw new Error("expected refusal");
        expect(result.problem).toContain("Keep 30 fps");
      }
      expect(applyOperation(d, change(30), context)).toHaveProperty("doc");
    });

    it("checks the suggested half-frame edge with the actual rounding calculation", () => {
      const d = slams();
      const context = withExit(p.number({ unit: "frames", min: 9, default: 10.2 }));
      // 10.2 * 25 / 30 is just below 8.5 in floating point.
      expect(applyOperation(d, change(10), context)).toMatchObject({
        refusal: { accepted: change(26) },
      });
      expect(applyOperation(d, change(26), context)).toHaveProperty("doc");
    });

    it("accounts for negative frame offsets that cross a minimum at a higher fps", () => {
      const d = slams();
      propsOf(d, "c1").exitFrames = -6;
      const negative = withExit(p.number({ unit: "frames", min: -10, default: 0 }));
      expect(applyOperation(d, change(60), negative)).toMatchObject({
        refusal: {
          code: "updateSettings.propBelowMin",
          accepted: change(52),
        },
      });
    });
  });

  /**
   * Review r3 R-m1: a value kept at its prop's maximum would silently change its timing (80 of
   * max 100 at 30 fps is 160 at 60, kept at 100: 1.67 s instead of 2.67 s). The change is refused
   * as a clip too short is, naming the clip and the prop, and the highest rate that fits.
   */
  describe("a frames prop that would pass its maximum refuses the change (r3 R-m1)", () => {
    const FX = {
      props: { exitFrames: p.int({ unit: "frames", min: 1, max: 100, default: 14 }) },
    };
    const fx = (value: unknown): ProjectDoc => {
      const d = minimal();
      d.tracks = [
        {
          id: "t1",
          name: "Main",
          kind: "visual",
          clips: [clip("c1", 0, 30, { component: "Fx", name: "Fx", props: { exitFrames: value } })],
        },
      ];
      return d;
    };
    const fxCtx = () => ctx(new Map([["Fx", FX]]));

    it("names the clip, the prop and a rate that fits", () => {
      const r = applyOperation(fx(80), { type: "updateSettings", payload: { fps: 60 } }, fxCtx());
      expect(r).toMatchObject({
        refusal: {
          code: "updateSettings.propPastMax",
          field: "fps",
          // 80 at 30 fps fits up to 37 fps (98.7 frames, 99)
          accepted: { type: "updateSettings", payload: { fps: 37 } },
        },
      });
      expect("problem" in r && r.problem).toBe(
        'At 60 fps exitFrames of the clip "Fx" would need 160 frames, past its maximum of 100. Use 37 fps or less, or lower exitFrames first.',
      );
    });

    it("a keyed value too", () => {
      const keyed = { keyframes: [kf("k1", 0, 10), kf("k2", 10, 90)] };
      const r = applyOperation(
        fx(keyed),
        { type: "updateSettings", payload: { fps: 60 } },
        fxCtx(),
      );
      expect("refusal" in r && r.refusal.code).toBe("updateSettings.propPastMax");
    });

    it("the rate it names works", () => {
      const r = applyOperation(fx(80), { type: "updateSettings", payload: { fps: 37 } }, fxCtx());
      if ("problem" in r) throw new Error(r.problem);
      expect(propsOf(r.doc, "c1").exitFrames).toBe(99);
    });
  });

  it("the same rate changes no prop", () => {
    const r = applyOperation(
      slams(),
      { type: "updateSettings", payload: { fps: 30 } },
      ctx(withSlam()),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(clipsOf(r.doc)).toEqual(clipsOf(slams()));
  });
});
