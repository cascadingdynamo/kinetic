/**
 * The value operations (spec §4.1): setProp, setKeyframe, removeKeyframe, setAnimated and the
 * internal restoreValue (their undo), each through the operation kit (apply, refuse, undo byte
 * for byte), plus the rules: setProp accepts only declared props (the firm half of the
 * AI-uses-props rule, §13), a value its schema accepts, keys stay sorted with unique frames, and
 * setAnimated(false) keeps the value the engine draws at the playhead.
 */
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  defineComponent,
  p,
  resolveFrame,
} from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  type ProjectDoc,
  removeKeyframe,
  restoreValue,
  setAnimated,
  setKeyframe,
  setProp,
  validateProject,
  valuePathProblem,
} from "../src/index.js";
import { clip, kf, minimal, registry } from "./fixtures.js";
import { describeOperation, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;

/**
 * One visual track t1: c1 (Box, size 50, 0–30), c2 (Box, keyed size, a keyed transform.x, a
 * Shadow with a keyed blur, 60–90) and r1 (the built-in Rect, 100–130); a locked track t2 with
 * c3; an audio track a3.
 */
function doc(): ProjectDoc {
  const d = minimal();
  d.assets = [{ id: "snd", type: "audio", path: "a.wav" }];
  d.tracks = [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        clip("c1", 0, 30, { props: { size: 50 } }),
        clip("c2", 60, 30, {
          props: {
            size: { keyframes: [kf("k1", 50, 0), kf("k2", 70, 100), kf("k3", 120, 0)] },
            fill: "#ff0000",
          },
          transform: {
            x: { keyframes: [kf("k4", 60, 0), kf("k5", 90, 300, { easing: "easeInQuad" })] },
            y: 10,
          },
          modifiers: [
            {
              id: "m1",
              type: "Shadow",
              props: { blur: { keyframes: [kf("k6", 60, 0), kf("k7", 89, 10)] }, x: 4 },
            },
          ],
        }),
        { id: "r1", component: "Rect", from: 100, duration: 30, props: { w: 200 } },
      ],
    },
    {
      id: "t2",
      name: "Locked",
      kind: "visual",
      locked: true,
      clips: [clip("c3", 0, 30, { props: { size: 5 } })],
    },
    {
      id: "a3",
      name: "Sound",
      kind: "audio",
      clips: [{ id: "s1", asset: "snd", from: 0, duration: 40 }],
    },
  ];
  return d;
}

const clipIn = (d: ProjectDoc, id: string): Obj => {
  for (const t of d.tracks as { clips: Obj[] }[]) {
    const c = t.clips.find((x) => x.id === id);
    if (c) return c;
  }
  throw new Error(`no clip ${id}`);
};
const propsOf = (d: ProjectDoc, id: string) => clipIn(d, id).props as Obj;
const transformOf = (d: ProjectDoc, id: string) => clipIn(d, id).transform as Obj | undefined;
const keysOf = (v: unknown) =>
  (v as { keyframes: { id: string; frame: number; value: unknown; easing?: unknown }[] }).keyframes;
const frames = (v: unknown) => keysOf(v).map((k) => k.frame);

const NO_TABLE = /components didn't compile/;

describeOperation(setProp, {
  applies: [
    {
      name: "a declared prop, in place",
      doc,
      payload: { clip: "c1", path: ["props", "size"], value: 80 },
      check: (after) => {
        expect(propsOf(after, "c1")).toEqual({ size: 80 });
      },
    },
    {
      name: "a declared prop the clip doesn't set yet",
      doc,
      payload: { clip: "c1", path: ["props", "fill"], value: "#00ff00" },
      check: (after) => expect(Object.keys(propsOf(after, "c1"))).toEqual(["size", "fill"]),
    },
    {
      name: "a transform value on a clip without a transform",
      doc,
      payload: { clip: "c1", path: ["transform", "rotation"], value: 45 },
      check: (after) => expect(transformOf(after, "c1")).toEqual({ rotation: 45 }),
    },
    {
      name: "a static transform value",
      doc,
      payload: { clip: "c2", path: ["transform", "y"], value: -20 },
      check: (after) => expect(transformOf(after, "c2")?.y).toBe(-20),
    },
    {
      name: "a modifier prop",
      doc,
      payload: { clip: "c2", path: ["modifiers", "m1", "props", "x"], value: 12 },
      check: (after) => {
        const m = (clipIn(after, "c2").modifiers as { props: Obj }[])[0];
        expect(m?.props.x).toBe(12);
      },
    },
    {
      name: "a built-in component's prop, without a component table",
      doc,
      components: null,
      payload: { clip: "r1", path: ["props", "h"], value: 50 },
      check: (after) => expect(propsOf(after, "r1").h).toBe(50),
    },
    {
      name: "a transform value, without a component table",
      doc,
      components: null,
      payload: { clip: "c1", path: ["transform", "x"], value: 5 },
    },
  ],
  refuses: [
    {
      name: "a prop the component doesn't declare",
      doc,
      payload: { clip: "c1", path: ["props", "glow"], value: 1 },
      problem:
        /Component "Box" has no prop "glow"\. Props: .+\. Add the prop to the component first/,
    },
    {
      name: "a prop of a project component, without a component table",
      doc,
      components: null,
      payload: { clip: "c1", path: ["props", "size"], value: 80 },
      problem: NO_TABLE,
    },
    {
      name: "a value the prop's schema refuses",
      doc,
      payload: { clip: "c1", path: ["props", "size"], value: -5 },
      problem: /size/,
    },
    {
      name: "a value of the wrong type",
      doc,
      payload: { clip: "c1", path: ["props", "fill"], value: 7 },
      problem: /fill/,
    },
    {
      name: "a keyframed value (setProp sets a static value)",
      doc,
      payload: { clip: "c1", path: ["props", "size"], value: { keyframes: [kf("kx", 0, 1)] } },
      problem: /static/,
    },
    {
      name: "an animated value",
      doc,
      payload: { clip: "c2", path: ["props", "size"], value: 5 },
      problem: /animated/,
    },
    {
      name: "a transform key that doesn't exist",
      doc,
      payload: { clip: "c1", path: ["transform", "skew"], value: 5 },
      problem: /skew/,
    },
    {
      name: "a modifier the clip doesn't have",
      doc,
      payload: { clip: "c2", path: ["modifiers", "m9", "props", "x"], value: 5 },
      problem: /m9/,
    },
    {
      name: "a modifier prop the modifier doesn't declare",
      doc,
      payload: { clip: "c2", path: ["modifiers", "m1", "props", "spread"], value: 5 },
      problem: /Shadow.*spread/,
    },
    {
      name: "a path of another shape",
      doc,
      payload: { clip: "c1", path: ["name"], value: "x" },
      problem: /path/,
    },
    {
      name: "a clip on a locked track",
      doc,
      payload: { clip: "c3", path: ["props", "size"], value: 1 },
      problem: /locked/,
    },
    {
      name: "an audio clip",
      doc,
      payload: { clip: "s1", path: ["props", "size"], value: 1 },
      problem: /audio/,
    },
    {
      name: "a clip that doesn't exist",
      doc,
      payload: { clip: "zz", path: ["props", "size"], value: 1 },
      problem: /zz/,
    },
  ],
});

describeOperation(setKeyframe, {
  applies: [
    {
      name: "a new key between two, kept in frame order with a new id",
      doc,
      payload: { clip: "c2", path: ["props", "size"], frame: 60, value: 40 },
      check: (after) => {
        const ks = keysOf(propsOf(after, "c2").size);
        expect(ks.map((k) => k.frame)).toEqual([50, 60, 70, 120]);
        expect(ks[1]).toEqual({ id: "k_1", frame: 60, value: 40 });
      },
    },
    {
      name: "a new key with an easing, after the last",
      doc,
      payload: {
        clip: "c2",
        path: ["transform", "x"],
        frame: 120,
        value: 0,
        easing: "easeOutCubic",
      },
      check: (after) =>
        expect(keysOf(transformOf(after, "c2")?.x).at(-1)).toEqual({
          id: "k_1",
          frame: 120,
          value: 0,
          easing: "easeOutCubic",
        }),
    },
    {
      name: "a key's value, keeping its easing",
      doc,
      payload: { clip: "c2", path: ["transform", "x"], key: "k5", frame: 90, value: 200 },
      check: (after) =>
        expect(keysOf(transformOf(after, "c2")?.x)[1]).toEqual({
          id: "k5",
          frame: 90,
          value: 200,
          easing: "easeInQuad",
        }),
    },
    {
      name: "a key moved past another: the keys are sorted again",
      doc,
      payload: { clip: "c2", path: ["props", "size"], key: "k1", frame: 100, value: 0 },
      check: (after) => {
        const ks = keysOf(propsOf(after, "c2").size);
        expect(ks.map((k) => k.id)).toEqual(["k2", "k1", "k3"]);
        expect(ks.map((k) => k.frame)).toEqual([70, 100, 120]);
      },
    },
    {
      name: "a key's easing removed with null",
      doc,
      payload: {
        clip: "c2",
        path: ["transform", "x"],
        key: "k5",
        frame: 90,
        value: 300,
        easing: null,
      },
      check: (after) => expect(keysOf(transformOf(after, "c2")?.x)[1]).not.toHaveProperty("easing"),
    },
    {
      name: "a modifier prop's key",
      doc,
      payload: { clip: "c2", path: ["modifiers", "m1", "props", "blur"], frame: 70, value: 5 },
    },
  ],
  refuses: [
    {
      name: "a new key on a frame that has one",
      doc,
      payload: { clip: "c2", path: ["props", "size"], frame: 70, value: 1 },
      problem: /already has a key at frame 70 \("k2"\)/,
    },
    {
      name: "a key moved onto another key's frame",
      doc,
      payload: { clip: "c2", path: ["props", "size"], key: "k1", frame: 120, value: 1 },
      problem: /already has a key at frame 120 \("k3"\)/,
    },
    {
      name: "a key that doesn't exist",
      doc,
      payload: { clip: "c2", path: ["props", "size"], key: "k9", frame: 1, value: 1 },
      problem: /k9/,
    },
    {
      name: "a value that isn't animated",
      doc,
      payload: { clip: "c1", path: ["props", "size"], frame: 1, value: 1 },
      problem: /not animated/,
    },
    {
      name: "a value the schema refuses",
      doc,
      payload: { clip: "c2", path: ["props", "size"], frame: 60, value: "big" },
      problem: /size/,
    },
    {
      name: "an easing that doesn't exist",
      doc,
      payload: { clip: "c2", path: ["props", "size"], frame: 60, value: 1, easing: "bouncy" },
      problem: /easing/,
    },
    {
      name: "a fractional frame",
      doc,
      payload: { clip: "c2", path: ["props", "size"], frame: 1.5, value: 1 },
      problem: /whole number/,
    },
    {
      name: "a prop the component doesn't declare",
      doc,
      payload: { clip: "c2", path: ["props", "glow"], frame: 1, value: 1 },
      problem: /Add the prop to the component first/,
    },
    {
      name: "a project component's prop without a component table",
      doc,
      components: null,
      payload: { clip: "c2", path: ["props", "size"], frame: 60, value: 1 },
      problem: NO_TABLE,
    },
  ],
});

describeOperation(removeKeyframe, {
  applies: [
    {
      name: "a key in the middle",
      doc,
      payload: { clip: "c2", path: ["props", "size"], key: "k2" },
      check: (after) => expect(frames(propsOf(after, "c2").size)).toEqual([50, 120]),
    },
    {
      name: "a modifier prop's key",
      doc,
      payload: { clip: "c2", path: ["modifiers", "m1", "props", "blur"], key: "k6" },
    },
  ],
  refuses: [
    {
      name: "the only key left",
      doc: () => {
        const d = doc();
        propsOf(d, "c2").size = { keyframes: [kf("k1", 50, 0)] };
        return d;
      },
      payload: { clip: "c2", path: ["props", "size"], key: "k1" },
      problem: /only key/,
    },
    {
      name: "a key that isn't there",
      doc,
      payload: { clip: "c2", path: ["props", "size"], key: "k4" },
      problem: /k4/,
    },
    {
      name: "a value that isn't animated",
      doc,
      payload: { clip: "c1", path: ["props", "size"], key: "k1" },
      problem: /not animated/,
    },
  ],
});

describeOperation(setAnimated, {
  applies: [
    {
      name: "a static prop gets one key with its value at the frame",
      doc,
      payload: { clip: "c1", path: ["props", "size"], animated: true, frame: 10 },
      check: (after) =>
        expect(propsOf(after, "c1").size).toEqual({
          keyframes: [{ id: "k_1", frame: 10, value: 50 }],
        }),
    },
    {
      name: "a prop the clip doesn't set starts from its default",
      doc,
      payload: { clip: "c1", path: ["props", "fill"], animated: true, frame: 0 },
      check: (after) =>
        expect(keysOf(propsOf(after, "c1").fill)[0]?.value).toBe(
          registry.get("Box")?.props.fill?.default,
        ),
    },
    {
      name: "a transform value the clip doesn't set starts from the identity (anchor: the centre)",
      doc,
      payload: { clip: "c1", path: ["transform", "anchorX"], animated: true, frame: 0 },
      check: (after) => expect(keysOf(transformOf(after, "c1")?.anchorX)[0]?.value).toBe(960),
    },
    {
      name: "an animated value becomes static with its value at the frame",
      doc,
      payload: { clip: "c2", path: ["props", "size"], animated: false, frame: 60 },
      check: (after) => expect(propsOf(after, "c2").size).toBe(50),
    },
    {
      name: "a modifier prop becomes static",
      doc,
      payload: {
        clip: "c2",
        path: ["modifiers", "m1", "props", "blur"],
        animated: false,
        frame: 89,
      },
      check: (after) =>
        expect((clipIn(after, "c2").modifiers as { props: Obj }[])[0]?.props.blur).toBe(10),
    },
  ],
  refuses: [
    {
      name: "animating a value that is already animated",
      doc,
      payload: { clip: "c2", path: ["props", "size"], animated: true, frame: 0 },
      problem: /already animated/,
    },
    {
      name: "making a static value static",
      doc,
      payload: { clip: "c1", path: ["props", "size"], animated: false, frame: 0 },
      problem: /not animated/,
    },
    {
      name: "a prop that can't be animated",
      doc,
      payload: { clip: "c1", path: ["props", "label"], animated: true, frame: 0 },
      problem: /can't be animated/,
    },
    {
      name: "a project component's prop without a component table",
      doc,
      components: null,
      payload: { clip: "c1", path: ["props", "size"], animated: true, frame: 0 },
      problem: NO_TABLE,
    },
  ],
});

describeOperation(restoreValue, {
  applies: [
    {
      name: "puts a value back at its place among the others",
      doc,
      payload: { clip: "c2", path: ["props", "size"], value: 3, index: 1 },
      check: (after) => expect(Object.keys(propsOf(after, "c2"))).toEqual(["fill", "size"]),
    },
    {
      name: "takes a value out",
      doc,
      payload: { clip: "c1", path: ["props", "size"], index: 0 },
      check: (after) => expect(propsOf(after, "c1")).toEqual({}),
    },
    {
      name: "takes the last transform value out, and the transform with it",
      doc: () => {
        const d = doc();
        clipIn(d, "c1").transform = { x: 5 };
        return d;
      },
      payload: { clip: "c1", path: ["transform", "x"], index: 0, container: false },
      check: (after) => expect(clipIn(after, "c1")).not.toHaveProperty("transform"),
    },
    {
      name: "restores a value of a project component without a component table",
      doc,
      components: null,
      payload: { clip: "c1", path: ["props", "size"], value: 7, index: 0 },
    },
  ],
  refuses: [
    {
      name: "a clip on a locked track",
      doc,
      payload: { clip: "c3", path: ["props", "size"], value: 1, index: 0 },
      problem: /locked/,
    },
    {
      name: "container: false for anything but the transform",
      doc,
      payload: { clip: "c1", path: ["props", "size"], index: 0, container: false },
      problem: /transform/,
    },
    ...["__proto__", "constructor", "prototype"].map((name) => ({
      name: `"${name}" as a prop name`,
      doc,
      payload: { clip: "c1", path: ["props", name], value: 1, index: 0 },
      problem: new RegExp(`"${name}" can't be a name`),
    })),
    {
      name: '"__proto__" as a modifier id',
      doc,
      payload: { clip: "c2", path: ["modifiers", "__proto__", "props", "x"], value: 1, index: 0 },
      problem: /"__proto__" can't be a name/,
    },
    {
      name: "an index past the end of the values beside it",
      doc,
      payload: { clip: "c2", path: ["props", "size"], value: 3, index: 2 },
      problem: /index 2/,
    },
    {
      name: "an index past the end for a new value",
      doc,
      payload: { clip: "c1", path: ["props", "fill"], value: "#00ff00", index: 2 },
      problem: /index 2/,
    },
  ],
});

describe("the firm half of the AI-uses-props rule (§13)", () => {
  it("names the component and the prop, and says to add the prop first", () => {
    const r = applyOperation(
      doc(),
      { type: "setProp", payload: { clip: "c1", path: ["props", "title"], value: "Hi" } },
      testContext(),
    );
    expect(r).toMatchObject({
      problem: expect.stringMatching(
        /^Component "Box" has no prop "title"\. Props: .+\. Add the prop to the component first\.$/,
      ),
    });
  });

  it("checks a project component named like a built-in against its own props (#254)", () => {
    const Rect = defineComponent<unknown>({
      name: "Rect",
      props: { glow: p.number() },
      draw: () => {},
    });
    const set = (name: string) =>
      applyOperation(
        doc(),
        { type: "setProp", payload: { clip: "r1", path: ["props", name], value: 1 } },
        testContext(new Map([...registry, ["Rect", Rect]])),
      );
    expect(set("glow")).not.toHaveProperty("problem");
    expect(set("h")).toHaveProperty("problem", expect.stringMatching(/"Rect" has no prop "h"/));
  });
});

describe("without a component table", () => {
  it("refuses with a plain reason that says why and what to do", () => {
    const r = applyOperation(
      doc(),
      { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 80 } },
      testContext(null),
    );
    expect(r).toMatchObject({
      problem:
        "Kinetic can't check the props of \"Box\" because the project's components didn't compile. Fix the component errors, then try again.",
    });
  });

  it("still runs the other operations", () => {
    const ctx = testContext(null);
    const moved = applyOperation(
      doc(),
      { type: "moveClip", payload: { clip: "c1", from: 10 } },
      ctx,
    );
    expect(moved).not.toHaveProperty("problem");
    const keyed = applyOperation(
      doc(),
      {
        type: "setKeyframe",
        payload: { clip: "c2", path: ["transform", "x"], frame: 70, value: 1 },
      },
      ctx,
    );
    expect(keyed).not.toHaveProperty("problem");
  });
});

describe("keys stay sorted with unique frames", () => {
  it("over a run of adds, moves and removes", () => {
    let d = doc();
    const ctx = testContext();
    const run = (type: string, payload: object) => {
      const r = applyOperation(
        d,
        { type, payload: { clip: "c2", path: ["props", "size"], ...payload } },
        ctx,
      );
      if ("problem" in r) return r.problem;
      d = r.doc;
      return null;
    };
    expect(run("setKeyframe", { frame: 10, value: 1 })).toBeNull();
    expect(run("setKeyframe", { frame: 200, value: 2 })).toBeNull();
    expect(run("setKeyframe", { key: "k3", frame: 5, value: 3 })).toBeNull();
    expect(run("setKeyframe", { key: "k2", frame: 10, value: 3 })).toMatch(/already has a key/);
    expect(run("removeKeyframe", { key: "k1" })).toBeNull();
    const fs = frames(propsOf(d, "c2").size);
    expect(fs).toEqual([...fs].sort((a, b) => a - b));
    expect(new Set(fs).size).toBe(fs.length);
    expect(fs).toEqual([5, 10, 70, 200]);
  });
});

describe("setAnimated(false) keeps the value at the playhead", () => {
  const drawn = (d: ProjectDoc, frame: number) => {
    const reg = new Map([...registry, ...BUILTIN_COMPONENTS]);
    const v = validateProject(d, reg, BUILTIN_MODIFIERS);
    if (!v.project) throw new Error("invalid");
    const item = resolveFrame(v.project, reg, frame).items.find((i) => i.clipId === "c2");
    return { props: item?.props, transform: item?.transform, modifiers: item?.modifiers };
  };
  const cases: [string, string[], number][] = [
    ["a linear number between keys", ["props", "size"], 65],
    ["an eased transform value between keys", ["transform", "x"], 77],
    ["a modifier prop between keys", ["modifiers", "m1", "props", "blur"], 70],
  ];
  for (const [name, path, frame] of cases)
    it(name, () => {
      const before = doc();
      const r = applyOperation(
        before,
        { type: "setAnimated", payload: { clip: "c2", path, animated: false, frame } },
        testContext(),
      );
      if ("problem" in r) throw new Error(r.problem);
      expect(drawn(r.doc, frame)).toEqual(drawn(before, frame));
    });

  it("a colour between keys", () => {
    const d = doc();
    propsOf(d, "c2").fill = { keyframes: [kf("kc1", 60, "#000000"), kf("kc2", 80, "#ffffff")] };
    const r = applyOperation(
      d,
      {
        type: "setAnimated",
        payload: { clip: "c2", path: ["props", "fill"], animated: false, frame: 67 },
      },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(typeof propsOf(r.doc, "c2").fill).toBe("string");
    expect(drawn(r.doc, 67)).toEqual(drawn(d, 67));
  });
});

describe("valuePathProblem: the value-path rule for readers outside the operations", () => {
  const c = (over: Obj = {}): Obj => ({ id: "c", component: "Box", props: { size: 1 }, ...over });
  const ok = (clipObj: Obj, kind: string, path: string[]) =>
    expect(valuePathProblem(clipObj, kind, path)).toBeNull();
  const bad = (clipObj: Obj, kind: string, path: string[]) =>
    expect(valuePathProblem(clipObj, kind, path)).toEqual(expect.any(String));

  it("names a value a visual clip has, set or at its default", () => {
    ok(c(), "visual", ["props", "size"]);
    ok(c(), "visual", ["props", "unset"]);
    ok(c(), "visual", ["transform", "x"]);
    ok(c({ transform: { x: 1 } }), "visual", ["transform", "y"]);
    ok(c({ modifiers: [{ id: "m1", type: "Shadow", props: {} }] }), "visual", [
      "modifiers",
      "m1",
      "props",
      "blur",
    ]);
  });

  it("refuses what the value operations refuse", () => {
    bad(c(), "audio", ["props", "size"]);
    bad(c(), "visual", ["props"]);
    bad(c(), "visual", ["props", "__proto__"]);
    bad(c(), "visual", ["modifiers", "constructor", "props", "x"]);
    bad(c({ props: 3 }), "visual", ["props", "size"]);
    bad(c(), "visual", ["transform", "nope"]);
    bad(c({ transform: 5 }), "visual", ["transform", "x"]);
    bad(c(), "visual", ["modifiers", "m9", "props", "blur"]);
    bad(c({ modifiers: [{ id: "m1", type: "Shadow" }] }), "visual", [
      "modifiers",
      "m1",
      "props",
      "x",
    ]);
  });
});
