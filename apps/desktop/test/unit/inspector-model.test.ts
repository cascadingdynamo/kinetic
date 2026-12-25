/**
 * The Inspector's model (`ui/panels/inspector/inspector-model.ts`, plan Task 31): which control a
 * prop's kind gets, what several clips show for one value (common or mixed), a keyframed value at
 * the playhead, how a unit word is shown, the Live Checks findings at a field, the edit calls for
 * every selected clip, and the fold memory (per section kind, Alt for all).
 */
import { say, TRANSFORM_KEYS } from "@kinetic/engine";
import { describe, expect, it, vi } from "vitest";
import type { ApiPropDef } from "../../src/ui/extension-api/index.js";
import {
  animatedCount,
  clipTime,
  colorMixed,
  controlOf,
  createFoldMemory,
  durationCalls,
  type FieldPath,
  fieldFindings,
  hasKeys,
  itemDefault,
  listEdit,
  mergeColor,
  mergeKey,
  nextShown,
  selectedClips,
  shared,
  shownDecimals,
  shownUnit,
  startCalls,
  TRANSFORM_FIELDS,
  transformValue,
  valueAtFrame,
  valueCalls,
  withMember,
} from "../../src/ui/panels/inspector/inspector-model.js";
import { keyTitle } from "../../src/ui/prop-words.js";

const def = (kind: ApiPropDef["kind"]): ApiPropDef => ({
  kind,
  animatable: false,
  default: null,
  words: { title: "X" as never },
});

describe("controlOf", () => {
  it("gives each prop kind its control", () => {
    expect(controlOf(def("number"))).toBe("number");
    expect(controlOf(def("int"))).toBe("number");
    expect(controlOf(def("text"))).toBe("string");
    expect(controlOf(def("color"))).toBe("color");
    expect(controlOf(def("boolean"))).toBe("toggle");
    expect(controlOf(def("select"))).toBe("select");
    expect(controlOf(def("asset"))).toBe("asset");
    expect(controlOf(def("object"))).toBe("object");
    expect(controlOf(def("list"))).toBe("list");
  });
});

describe("shared", () => {
  it("is the value when every clip has it, mixed otherwise (JSON equality)", () => {
    expect(shared([3, 3])).toEqual({ mixed: false, value: 3 });
    expect(shared([{ a: [1] }, { a: [1] }])).toEqual({ mixed: false, value: { a: [1] } });
    expect(shared([3, 4])).toEqual({ mixed: true, values: [3, 4] });
    expect(shared([])).toEqual({ mixed: true, values: [] });
  });
});

describe("valueAtFrame", () => {
  it("shows the default instead of trying to interpolate an empty key list", () => {
    expect(valueAtFrame({ keyframes: [] }, 0, "number")).toEqual({
      animated: false,
      value: undefined,
    });
  });

  it("does not interpolate malformed hand-edited keys or omit just the broken key", () => {
    const first = { id: "a", frame: 0, value: 0 };
    const last = { id: "b", frame: 10, value: 10 };
    for (const keyframes of [
      [null],
      [{}],
      [first, null, last],
      [{ ...first, easing: "bad" }, last],
    ]) {
      expect(valueAtFrame({ keyframes }, 5, "number")).toEqual({
        animated: false,
        value: undefined,
      });
    }
  });

  it("keeps invalid colors out of the engine's color interpolator", () => {
    const keyframes = [
      { id: "a", frame: 0, value: "bad" },
      { id: "b", frame: 10, value: "#ffffff" },
    ];
    expect(valueAtFrame({ keyframes }, 5, "color")).toEqual({ animated: false, value: undefined });
  });

  it("counts only typed animations in a section badge, once per field", () => {
    const raw = {
      keyframes: [
        { id: "a", frame: 0, value: "bad" },
        { id: "b", frame: 10, value: "#ffffff" },
      ],
    };
    const fill = { path: ["props", "fill"], raw, kind: "color" as const };
    const transform = { path: ["transform", "x"], raw, kind: "number" as const };
    const modifier = { path: ["modifiers", "0", "props", "radius"], raw, kind: "int" as const };
    expect(animatedCount([fill, transform, modifier])).toBe(0);
    const good = { ...fill, raw: { keyframes: [raw.keyframes[1]] } };
    const choice = { path: ["props", "choice"], raw, kind: "select" as const };
    expect(animatedCount([fill, good, good, choice])).toBe(2);
  });

  it("is a static value as it is", () => {
    expect(valueAtFrame(5, 12, "number")).toEqual({ animated: false, value: 5 });
  });
  it("is a keyframed value at the playhead: keys are in project frames, as the engine draws", () => {
    const v = {
      keyframes: [
        { id: "k1", frame: 10, value: 0 },
        { id: "k2", frame: 20, value: 100 },
      ],
    };
    expect(valueAtFrame(v, 15, "number")).toEqual({ animated: true, value: 50 });
    expect(valueAtFrame(v, 0, "number")).toEqual({ animated: true, value: 0 });
  });
});

describe("shownUnit", () => {
  it("shows a unit word short, and a fraction as a percentage", () => {
    expect(shownUnit("pixels")).toEqual({ unit: "px", factor: 1 });
    expect(shownUnit("degrees")).toEqual({ unit: "°", factor: 1 });
    expect(shownUnit("percent")).toEqual({ unit: "%", factor: 1 });
    expect(shownUnit("fraction 0–1")).toEqual({ unit: "%", factor: 100 });
    expect(shownUnit("frames")).toEqual({ unit: "fr", factor: 1 });
    // a multiplier shows its mark, as a scale's percent does (#277 M7)
    expect(shownUnit("multiplier")).toEqual({ unit: "×", factor: 1 });
    expect(shownUnit(undefined)).toEqual({ unit: undefined, factor: 1 });
  });
});

describe("fieldFindings", () => {
  const problem = (clipId: string, path: (string | number)[]) => ({
    severity: "warning" as const,
    code: "invalid-prop" as never,
    message: say`m`,
    path,
    clipId,
  });
  it("counts the findings of the selected clips at a value's path", () => {
    const ps = [
      problem("c1", ["tracks", 0, "clips", 1, "props", "text"]),
      problem("c1", ["tracks", 0, "clips", 1, "props", "size"]),
      problem("c2", ["tracks", 0, "clips", 2, "props", "text"]),
      problem("c9", ["tracks", 0, "clips", 3, "props", "text"]),
    ];
    const path: FieldPath = ["props", "text"];
    expect(fieldFindings(ps, ["c1", "c2"], path).length).toBe(2);
    expect(fieldFindings(ps, ["c1"], ["props"]).length).toBe(2);
    expect(fieldFindings(ps, ["c1"], ["transform", "x"]).length).toBe(0);
  });
});

describe("valueCalls and withMember", () => {
  it("sets the value on every selected clip, in one batch", () => {
    expect(valueCalls(["a", "b"], ["props", "size"], 12)).toEqual([
      { type: "setProp", payload: { clip: "a", path: ["props", "size"], value: 12 } },
      { type: "setProp", payload: { clip: "b", path: ["props", "size"], value: 12 } },
    ]);
  });
  it("changes one member of an object or list item, copying the rest", () => {
    const o = { shadow: { x: 1, y: 2 }, list: [{ a: 1 }, { a: 2 }] };
    expect(withMember(o, ["shadow", "y"], 5)).toEqual({ shadow: { x: 1, y: 5 }, list: o.list });
    expect(withMember(o, ["list", "1", "a"], 9)).toEqual({
      shadow: o.shadow,
      list: [{ a: 1 }, { a: 9 }],
    });
    expect(o.shadow.y).toBe(2);
  });
});

describe("createFoldMemory", () => {
  it("remembers each section kind's fold, folds or opens all at once, and tells listeners", () => {
    const m = createFoldMemory();
    const heard = vi.fn();
    m.subscribe(heard);
    expect(m.folded("inspector.clip")).toBe(false);
    m.toggle("inspector.clip");
    expect(m.folded("inspector.clip")).toBe(true);
    m.setAll(["inspector.clip", "inspector.transform"], true);
    expect(m.folded("inspector.transform")).toBe(true);
    m.setAll(["inspector.clip", "inspector.transform"], false);
    expect(m.folded("inspector.clip")).toBe(false);
    expect(heard).toHaveBeenCalledTimes(3);
  });
});

describe("createFoldMemory: a fold of its own before its kind's (review M2)", () => {
  it("one block folds alone; its kind's last fold is where a block never folded starts", () => {
    const m = createFoldMemory();
    const kind = "inspector.modifier.Shadow";
    m.toggle("mod.a", kind);
    expect(m.folded("mod.a", kind)).toBe(true);
    // a Shadow never folded starts as the last Shadow fold left it
    expect(m.folded("mod.b", kind)).toBe(true);
    // opening b leaves a folded: each block keeps its own state once it has one
    m.toggle("mod.b", kind);
    expect(m.folded("mod.b", kind)).toBe(false);
    expect(m.folded("mod.a", kind)).toBe(true);
    expect(m.folded("mod.c", kind)).toBe(false);
    m.setAll(["mod.a", "mod.b", kind], false);
    expect(m.folded("mod.a", kind)).toBe(false);
  });
});

describe("clipTime", () => {
  it("seconds show seconds, a frame a step; typed seconds become whole frames", () => {
    const c = clipTime("seconds", 30);
    expect(c).toMatchObject({ unit: "s", decimals: 2, step: 1 / 30 });
    expect(c.format).toBeUndefined();
    expect(c.shown(45)).toBe(1.5);
    expect(c.frames(1.5)).toBe(45);
    // a typed number is seconds, snapped to a frame; any written time is read too
    expect(c.parse("1.51")).toBe(1.5);
    expect(c.parse("60")).toBe(60);
    expect(c.parse("00:00:01:15")).toBe(1.5);
    expect(c.parse("x")).toBeUndefined();
    expect(clipTime("seconds", 120).decimals).toBe(3);
  });

  it("timecode shows a timecode, like the transport readout (M8)", () => {
    const c = clipTime("timecode", 30);
    expect(c).toMatchObject({ unit: undefined, decimals: 0, step: 1, chars: 11 });
    expect(c.shown(45)).toBe(45);
    expect(c.format?.(45)).toBe("00:00:01:15");
    // a bare number is a frame, as Go to frame reads it; any written time is read
    expect(c.parse("45")).toBe(45);
    expect(c.parse("1.5s")).toBe(45);
    expect(c.parse("00:00:01:15")).toBe(45);
  });

  it("frames show the frame count, a step of 1", () => {
    const c = clipTime("frames", 30);
    expect(c).toMatchObject({ unit: undefined, decimals: 0, step: 1 });
    expect(c.shown(45)).toBe(45);
    expect(c.frames(45)).toBe(45);
    expect(c.parse("1.5s")).toBe(45);
    expect(c.parse("45")).toBe(45);
  });

  it("the fix line names what a bare number means in each format (I8)", () => {
    expect(clipTime("seconds", 30).fix()).toBe("Type seconds (1.5) or a timecode (00:00:01:15).");
    expect(clipTime("frames", 30).fix()).toBe(
      "Type a frame number (45), seconds (1.5s) or a timecode (00:00:01:15).",
    );
    expect(clipTime("timecode", 30).fix()).toBe(
      "Type a timecode (00:00:01:15), a frame number (45) or seconds (1.5s).",
    );
  });
});

describe("startCalls and durationCalls", () => {
  const clips = [
    { id: "a", from: 10, duration: 20 },
    { id: "b", from: 50, duration: 5 },
  ];
  it("a start moves every clip there; a duration trims each clip's own end", () => {
    expect(startCalls(clips, 30)).toEqual([
      { type: "moveClip", payload: { clip: "a", from: 30 } },
      { type: "moveClip", payload: { clip: "b", from: 30 } },
    ]);
    expect(durationCalls(clips, 8)).toEqual([
      { type: "trimClip", payload: { clip: "a", edge: "end", frame: 18 } },
      { type: "trimClip", payload: { clip: "b", edge: "end", frame: 58 } },
    ]);
  });
  it("a clip already there gets no call", () => {
    expect(startCalls(clips, 10)).toEqual([{ type: "moveClip", payload: { clip: "b", from: 10 } }]);
    expect(durationCalls(clips, 5)).toEqual([
      { type: "trimClip", payload: { clip: "a", edge: "end", frame: 15 } },
    ]);
  });
});

describe("startCalls and durationCalls, a value per clip (review C1)", () => {
  const clips = [
    { id: "a", from: 10, duration: 20 },
    { id: "b", from: 50, duration: 5 },
  ];
  it("each clip gets its own start and duration, in the clips' order", () => {
    expect(startCalls(clips, [11, 51])).toEqual([
      { type: "moveClip", payload: { clip: "a", from: 11 } },
      { type: "moveClip", payload: { clip: "b", from: 51 } },
    ]);
    expect(durationCalls(clips, [20, 6])).toEqual([
      { type: "trimClip", payload: { clip: "b", edge: "end", frame: 56 } },
    ]);
  });
});

describe("nextShown: what a number edit makes of each clip's value (review C1)", () => {
  const range = { min: 0, max: 100 };
  it("a typed value sets every clip to it", () => {
    expect(nextShown([10, 40], 25, undefined, range)).toEqual([25, 25]);
  });
  it("a step or scrub on several values moves each by the same amount, kept in range", () => {
    expect(nextShown([10, 40, 99.5], 11, 1, range)).toEqual([11, 41, 100]);
    expect(nextShown([10, 0.25], 9, -1, range)).toEqual([9, 0]);
  });
  it("leaves no float noise", () => {
    expect(nextShown([0.1, 0.2], 0.3, 0.2, { min: -Infinity, max: Infinity })).toEqual([0.3, 0.4]);
  });
});

describe("colour edits on several clips (review C1)", () => {
  it("says which part differs: the RGB, the alpha, or both", () => {
    expect(colorMixed(["#ff0000", "#ff0000"])).toEqual({ rgb: false, alpha: false });
    expect(colorMixed(["#ff0000", "#00ff00"])).toEqual({ rgb: true, alpha: false });
    expect(colorMixed(["#ff000080", "#ff0000"])).toEqual({ rgb: false, alpha: true });
    expect(colorMixed(["#ff000080", "#00ff00"])).toEqual({ rgb: true, alpha: true });
  });
  it("a new RGB keeps each clip's own alpha", () => {
    expect(mergeColor("#11223380", "#00ff00ff", "rgb")).toBe("#00ff0080");
    expect(mergeColor("#112233", "#00ff0080", "rgb")).toBe("#00ff00");
  });
  it("a new alpha keeps each clip's own RGB", () => {
    expect(mergeColor("#112233", "#00ff0080", "alpha")).toBe("#11223380");
  });
  it("an alpha moved by an amount moves each clip's own alpha, in 0–100%", () => {
    // 50% + 10 = 60% (153); 100% + 10 stays 100%
    expect(mergeColor("#11223380", "#000000", "alpha", 10)).toBe("#11223399");
    expect(mergeColor("#112233", "#000000", "alpha", 10)).toBe("#112233");
  });
});

describe("TRANSFORM_FIELDS and transformValue", () => {
  it("lists the transform's members in the engine's order, fractions shown as percent", () => {
    expect(TRANSFORM_FIELDS.map((f) => f.key)).toEqual(TRANSFORM_KEYS);
    const opacity = TRANSFORM_FIELDS.find((f) => f.key === "opacity");
    expect(opacity).toMatchObject({
      factor: 100,
      min: 0,
      max: 100,
    });
    expect([opacity?.title(), opacity?.unit()]).toEqual(["Opacity", "%"]);
  });
  it("an unset member reads as the engine's default for the video's size", () => {
    const size = { width: 1920, height: 1080 };
    expect(transformValue(undefined, "scale", size)).toBe(1);
    expect(transformValue({ x: 5 }, "x", size)).toBe(5);
    expect(transformValue({}, "anchorY", size)).toBe(540);
  });
});

describe("selectedClips", () => {
  it("makes something only of the clips asked for, not of the whole project", () => {
    let made = 0;
    const track = {
      get kind() {
        made++;
        return "visual";
      },
      clips: Array.from({ length: 500 }, (_, i) => ({ id: `c${i}` })),
    };
    const found = selectedClips({ tracks: [track] }, ["c400", "c3"]);
    expect(found.map((c) => c.clip.id)).toEqual(["c400", "c3"]);
    expect(made).toBe(2);
  });

  const doc = {
    tracks: [
      { id: "v", kind: "visual", clips: [{ id: "a", from: 0, duration: 5, component: "Box" }] },
      { id: "s", kind: "audio", clips: [{ id: "b", from: 0, duration: 5, asset: "x" }] },
      "junk",
    ],
  };
  it("the selected clips in the selection's order, each with whether it draws", () => {
    expect(selectedClips(doc, ["b", "a", "zz"]).map((c) => [c.clip.id, c.visual])).toEqual([
      ["b", false],
      ["a", true],
    ]);
    // the first clip of an id, however often it is asked for
    const twice = { tracks: [{ kind: "audio", clips: [{ id: "a", n: 1 }] }, ...doc.tracks] };
    expect(selectedClips(twice, ["a", "a"]).map((c) => [c.clip.n, c.visual])).toEqual([
      [1, false],
      [1, false],
    ]);
  });
  it("nothing from a document that isn't one", () => {
    expect(selectedClips(null, ["a"])).toEqual([]);
    expect(selectedClips({ tracks: 3 }, ["a"])).toEqual([]);
  });
});

describe("shownDecimals", () => {
  it("as many as the step has, or a value needs, at most 2: whole numbers show whole", () => {
    expect(shownDecimals([10, 120], 1)).toBe(0);
    expect(shownDecimals([0.35], 1)).toBe(2);
    expect(shownDecimals([12.5, 3], 1)).toBe(1);
    expect(shownDecimals([1 / 3], 1)).toBe(2);
    expect(shownDecimals([4], 0.25)).toBe(2);
    expect(shownDecimals([], 1)).toBe(0);
  });
});

describe("mergeKey: one history entry for a run of edits to one value (review I6)", () => {
  it("is the same for the same clips and value, whatever their order", () => {
    expect(mergeKey(["b", "a"], ["transform", "x"])).toBe(mergeKey(["a", "b"], ["transform", "x"]));
  });
  it("differs for another value or other clips", () => {
    const k = mergeKey(["a"], ["transform", "x"]);
    expect(mergeKey(["a"], ["transform", "y"])).not.toBe(k);
    expect(mergeKey(["a", "b"], ["transform", "x"])).not.toBe(k);
  });
  it("differs for another part of one value (a colour's hex and alpha: review R9)", () => {
    const rgb = mergeKey(["a"], ["fill"], "rgb");
    expect(mergeKey(["a"], ["fill"], "alpha")).not.toBe(rgb);
    expect(mergeKey(["a"], ["fill"])).not.toBe(rgb);
    // a part is no member: a member called "rgb" is another value
    expect(mergeKey(["a"], ["fill", "rgb"])).not.toBe(rgb);
  });
});

describe("list items: add, move, remove (review I3)", () => {
  const num = { ...def("number"), default: 5 } as ApiPropDef;
  const obj = {
    ...def("object"),
    default: null,
    shape: { label: { ...def("text"), default: "" }, value: { ...def("number"), default: 0 } },
  } as unknown as ApiPropDef;
  it("a new item is the item's default, or an object of its members' defaults", () => {
    expect(itemDefault(num)).toBe(5);
    expect(itemDefault(obj)).toEqual({ label: "", value: 0 });
    expect(itemDefault({ ...def("text"), default: null } as ApiPropDef)).toBe("");
    expect(itemDefault({ ...def("number"), default: null, min: 2 } as ApiPropDef)).toBe(2);
    expect(itemDefault({ ...def("boolean"), default: null } as ApiPropDef)).toBe(false);
    expect(
      itemDefault({ ...def("select"), default: null, options: ["a", "b"] } as ApiPropDef),
    ).toBe("a");
  });
  it("adds at the end, moves one place, removes one; a list without that place stays", () => {
    expect(listEdit([1, 2], { add: 9 })).toEqual([1, 2, 9]);
    expect(listEdit([1, 2, 3], { move: 0, by: 1 })).toEqual([2, 1, 3]);
    expect(listEdit([1, 2, 3], { move: 2, by: 1 })).toEqual([1, 2, 3]);
    expect(listEdit([1, 2, 3], { remove: 1 })).toEqual([1, 3]);
    expect(listEdit([1], { remove: 3 })).toEqual([1]);
    expect(listEdit("not a list", { add: 1 })).toEqual([1]);
  });
});

describe("keyTitle: a prop with no title shows its code name in Title Case (review M6)", () => {
  it("splits camelCase, snake_case and kebab-case into capitalised words", () => {
    expect(keyTitle("items")).toBe("Items");
    expect(keyTitle("barGrowFrames")).toBe("Bar Grow Frames");
    expect(keyTitle("snake_case_name")).toBe("Snake Case Name");
    expect(keyTitle("kebab-name")).toBe("Kebab Name");
    expect(keyTitle("x")).toBe("X");
    expect(keyTitle("HTMLColor")).toBe("HTML Color");
  });
});

describe("hasKeys: whether a part of a clip holds an animated value (review M9)", () => {
  const keyed = { keyframes: [{ id: "k", frame: 0, value: 1 }] };
  it("finds a keyframed value at any depth", () => {
    expect(hasKeys({ w: keyed })).toBe(true);
    expect(hasKeys([{ props: { x: keyed } }])).toBe(true);
    expect(hasKeys({ w: 3, items: [{ v: 1 }] })).toBe(false);
    expect(hasKeys(undefined)).toBe(false);
  });
});
