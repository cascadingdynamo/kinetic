/**
 * A frame rate change keeps the timing in seconds (#107, owner 2026-12-06): every frame value the
 * schema marks (`frameFields`: the length, each clip's start, length, offset and content length,
 * every keyframe's frame) is rescaled to the new rate, rounded to whole frames by one rule:
 * each frame POINT is rounded half up (a clip's start and end, never its length on its own), so
 * clips that touched or were apart before still do after, and none overlap. A change that would
 * make a clip 0 frames long, or put two keys of one value on the same frame, is refused, naming
 * a frame rate that surely works. One operation (one Undo step), whose undo is exact.
 */
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  FRAME_FIELD_PATHS,
  frameFields,
  type ProjectDoc,
  projectSchema,
  rescaleFrames,
  restoreTiming,
  restoreTimingCall,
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
      'At 10 fps clip "c2" would be 0 frames long. Use 30 fps or more, or lengthen the clip first.',
    );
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
      problem: /clip "c9" would be 0 frames long\. Use \d+ fps or more/,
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
    expect(r).toMatchObject({ problem: 'Track "Main" is locked. Unlock it to change its clips.' });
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
      name: "the settings and every clip back as they were at 30 fps",
      doc: at60,
      payload: restoreTimingCall(timed(), ["t1", "a1"]).payload,
      check: (after) => expect(after).toEqual(timed()),
    },
  ],
  refuses: [
    {
      name: "an unknown track",
      doc: at60,
      payload: { settings: timed().settings, tracks: [{ track: "zz", clips: [] }] },
      problem: /zz/,
    },
  ],
});
