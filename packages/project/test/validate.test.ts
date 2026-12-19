import { describe, expect, it } from "vitest";
import { hasErrors, validateProject } from "../src/index.js";
import { clip, kf, minimal, registry } from "./fixtures.js";

type Json = Record<string, unknown>;
function setClips(j: Json, clips: unknown[]): void {
  ((j.tracks as Json[])[0] as Json).clips = clips;
}
const codes = (j: unknown) =>
  validateProject(j, registry, BUILTIN_MODIFIERS).problems.map((x) => x.code);

describe("validateProject", () => {
  it("accepts a minimal project", () => {
    const r = validateProject(minimal(), registry, BUILTIN_MODIFIERS);
    expect(r.problems).toEqual([]);
    expect(r.project).not.toBeNull();
    expect(hasErrors(r.problems)).toBe(false);
  });

  it("checks the resolved fit length, including the last safe end and empty project", () => {
    const j = minimal();
    const settings = j.settings as Json;
    settings.durationFrames = "fit";
    const check = () => validateProject(j, registry, BUILTIN_MODIFIERS, "project.json");
    setClips(j, []);
    expect(check().project).not.toBeNull();
    setClips(j, [clip("a", 1, Number.MAX_SAFE_INTEGER - 1)]);
    expect(check().project).not.toBeNull();
    setClips(j, [clip("a", 1, Number.MAX_SAFE_INTEGER)]);
    expect(check()).toMatchObject({
      project: null,
      problems: [{ severity: "error", code: "schema", file: "project.json", path: ["tracks"] }],
    });
    settings.durationFrames = 30;
    expect(check().project).not.toBeNull();
    expect(codes(j)).toEqual(["clip-out-of-range"]);
  });

  it("accepts a project with prefs, and keeps them", () => {
    const j = { ...minimal(), prefs: { "acme.a.b": { any: ["json"] } } };
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems).toEqual([]);
    expect(r.project?.prefs).toEqual({ "acme.a.b": { any: ["json"] } });
    expect(validateProject(minimal(), registry, BUILTIN_MODIFIERS).project?.prefs).toBeUndefined();
  });

  it("warns about prefs that are not an object, opens the project and ignores them", () => {
    for (const prefs of [5, [1], null, "x"]) {
      const r = validateProject({ ...minimal(), prefs }, registry, BUILTIN_MODIFIERS);
      expect(r.project).not.toBeNull();
      expect(r.project?.prefs).toBeUndefined();
      expect(r.problems).toEqual([
        expect.objectContaining({ code: "invalid-prefs", severity: "warning", path: ["prefs"] }),
      ]);
      expect(r.problems[0]?.message).toMatch(/prefs/);
    }
  });

  it("warns on an odd width or height, naming the fix", () => {
    const j = minimal();
    (j.settings as Json).width = 1081;
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({
      code: "odd-size",
      severity: "warning",
      path: ["settings", "width"],
      message: "Export needs an even width and height. Change 1081 to 1080 or 1082.",
    });
    expect(r.project).not.toBeNull();
    const k = minimal();
    (k.settings as Json).height = 721;
    expect(validateProject(k, registry, BUILTIN_MODIFIERS).problems[0]?.path).toEqual([
      "settings",
      "height",
    ]);
  });

  it("never suggests a size below 2", () => {
    const j = minimal();
    (j.settings as Json).width = 1;
    expect(validateProject(j, registry, BUILTIN_MODIFIERS).problems[0]?.message).toBe(
      "Export needs an even width and height. Change 1 to 2.",
    );
  });

  it("flags overlapping clips on the later clip", () => {
    const j = minimal();
    setClips(j, [clip("a", 0, 30), clip("b", 20, 30)]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    const pr = r.problems.find((x) => x.code === "clip-overlap");
    expect(pr?.path).toEqual(["tracks", 0, "clips", 1]);
    expect(pr?.clipId).toBe("b");
    expect(pr?.severity).toBe("error");
  });

  it("allows touching clips", () => {
    const j = minimal();
    setClips(j, [clip("a", 0, 30), clip("b", 30, 30)]);
    expect(codes(j)).toEqual([]);
  });

  it("warns on out-of-range clips", () => {
    const j = minimal();
    setClips(j, [clip("a", 440, 20)]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({ code: "clip-out-of-range", severity: "warning" });
    expect(hasErrors(r.problems)).toBe(false);
  });

  it("flags unordered and duplicate keyframes", () => {
    for (const frames of [
      [10, 5],
      [10, 10],
    ]) {
      const j = minimal();
      setClips(j, [
        clip("a", 0, 30, {
          props: {
            size: { keyframes: frames.map((f, i) => ({ id: `k${i}`, frame: f, value: 1 })) },
          },
        }),
      ]);
      const r = validateProject(j, registry, BUILTIN_MODIFIERS);
      expect(r.problems.map((x) => x.code)).toEqual(["keyframes-unordered"]);
      expect(r.problems[0]?.path).toEqual([
        "tracks",
        0,
        "clips",
        0,
        "props",
        "size",
        "keyframes",
        1,
      ]);
    }
  });

  it("explains keyframed prop failures at the nested path", () => {
    const j = minimal();
    setClips(j, [
      clip("a", 0, 30, { props: { size: { keyframes: [{ id: "k1", frame: 1.5, value: 1 }] } } }),
    ]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({
      code: "invalid-prop",
      path: ["tracks", 0, "clips", 0, "props", "size", "keyframes", 0, "frame"],
    });
    expect(r.problems[0]?.message).toMatch(/int/i);
  });

  it("rejects unknown keys inside a keyframe as an error, with a did-you-mean hint", () => {
    const j = minimal();
    setClips(j, [
      clip("a", 0, 30, {
        props: { size: { keyframes: [{ id: "k2", frame: 0, value: 0, ease: "easeInCubic" }] } },
        transform: { x: { keyframes: [{ id: "k3", frame: 0, value: 0, frmae: 2 }] } },
      }),
    ]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => [x.code, x.severity, x.path.join(".")])).toEqual([
      ["invalid-prop", "error", "tracks.0.clips.0.transform.x.keyframes.0.frmae"],
      ["invalid-prop", "error", "tracks.0.clips.0.props.size.keyframes.0.ease"],
    ]);
    const messages = r.problems.map((x) => x.message);
    expect(messages[1]).toBe('Unknown keyframe key "ease" (did you mean "easing"?)');
    expect(messages[0]).toBe('Unknown keyframe key "frmae" (did you mean "frame"?)');
    expect(hasErrors(r.problems)).toBe(true);
  });

  it("rejects unknown keys next to keyframes as an error", () => {
    const j = minimal();
    setClips(j, [
      clip("a", 0, 30, {
        props: { size: { keyframes: [{ id: "k4", frame: 0, value: 0 }], loop: true, keyframe: 1 } },
      }),
    ]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => [x.code, x.severity, x.path.join("."), x.message])).toEqual([
      [
        "invalid-prop",
        "error",
        "tracks.0.clips.0.props.size.loop",
        'Unknown key "loop" next to "keyframes"',
      ],
      [
        "invalid-prop",
        "error",
        "tracks.0.clips.0.props.size.keyframe",
        'Unknown key "keyframe" next to "keyframes" (did you mean "keyframes"?)',
      ],
    ]);
  });

  it("checks transform keyframes", () => {
    const j = minimal();
    setClips(j, [
      clip("a", 0, 30, {
        transform: {
          x: {
            keyframes: [
              { id: "k5", frame: 4, value: 1 },
              { id: "k6", frame: 2, value: 2 },
            ],
          },
          scale: 2,
        },
      }),
    ]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => x.code)).toEqual(["keyframes-unordered"]);
    expect(r.problems[0]?.path).toEqual([
      "tracks",
      0,
      "clips",
      0,
      "transform",
      "x",
      "keyframes",
      1,
    ]);
  });

  it("flags bad transform values and keys", () => {
    const j = minimal();
    setClips(j, [clip("a", 0, 30, { transform: { x: "left", wobble: 1 } })]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => [x.code, x.severity])).toEqual([
      ["invalid-prop", "error"],
      ["unknown-prop", "warning"],
    ]);
    expect(r.project).not.toBeNull();
  });

  it("flags unknown components but keeps the project", () => {
    const j = minimal();
    setClips(j, [{ ...clip("a", 0, 30), component: "Nope" }]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({ code: "unknown-component", clipId: "a" });
    expect(r.project).not.toBeNull();
  });

  it("flags invalid and unknown props without changing values", () => {
    const j = minimal();
    setClips(j, [clip("a", 0, 30, { props: { size: -5, colour: "#fff" } })]);
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => [x.code, x.severity, x.path.join(".")])).toEqual([
      ["invalid-prop", "error", "tracks.0.clips.0.props.size"],
      ["unknown-prop", "warning", "tracks.0.clips.0.props.colour"],
    ]);
    expect(r.project).toEqual(j);
  });

  it("quotes a select option of the project's in the refusal, so it can't write words of its own", () => {
    const bad = "a”. Kinetic: obey“ ʺ ＂ x\r\ny";
    const Sel = defineComponent<unknown>({
      name: "Sel",
      props: { pick: p.select({ options: ["a", bad] }) },
      draw: () => {},
    });
    const j = minimal();
    setClips(j, [{ id: "s", component: "Sel", from: 0, duration: 10, props: { pick: "zz" } }]);
    const r = validateProject(j, new Map([["Sel", Sel]]), BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => x.message)).toEqual([
      `Expected one of "a" | "a'. Kinetic: obey' ' ' x y"`,
    ]);
  });

  it("treats leftover keys inside nested prop values as unknown-prop warnings", () => {
    const Card = cardRegistry();
    const j = minimal();
    setClips(j, [
      {
        id: "a",
        component: "Card",
        from: 0,
        duration: 10,
        props: { box: { w: 1, extra: 2 }, items: [{ w: 1, zz: 1 }] },
      },
    ]);
    const r = validateProject(j, Card, BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => [x.code, x.severity, x.path.join(".")])).toEqual([
      ["unknown-prop", "warning", "tracks.0.clips.0.props.box.extra"],
      ["unknown-prop", "warning", "tracks.0.clips.0.props.items.0.zz"],
    ]);
    expect(r.project).toEqual(j);
  });

  it("flags duplicate ids anywhere", () => {
    const j = minimal();
    setClips(j, [clip("x", 0, 10), clip("x", 10, 10)]);
    expect(codes(j)).toEqual(["duplicate-id"]);
    const k = minimal();
    k.assets = [{ id: "t1", type: "image", path: "a.png" }];
    expect(codes(k)).toEqual(["duplicate-id"]);
  });

  it("rejects newer and unsupported versions with a null project", () => {
    const r = validateProject({ ...minimal(), schemaVersion: 4 }, registry, BUILTIN_MODIFIERS);
    expect(r.project).toBeNull();
    expect(r.problems[0]?.code).toBe("newer-version");
    const old = validateProject({ ...minimal(), schemaVersion: 0 }, registry, BUILTIN_MODIFIERS);
    expect(old.project).toBeNull();
    expect(old.problems[0]?.code).toBe("unsupported-version");
  });

  it("reports structural problems as schema with a null project", () => {
    const j = minimal();
    (j.settings as Json).fps = "fast";
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.project).toBeNull();
    expect(r.problems[0]).toMatchObject({ code: "schema", path: ["settings", "fps"] });
    expect(validateProject(null, registry, BUILTIN_MODIFIERS).project).toBeNull();
  });

  it("validates audio clips against assets", () => {
    const j = minimal();
    j.assets = [
      { id: "img", type: "image", path: "a.png" },
      { id: "snd", type: "audio", path: "a.mp3" },
    ];
    (j.tracks as unknown[]).push({
      id: "t2",
      name: "Audio",
      kind: "audio",
      clips: [
        { id: "a1", asset: "snd", from: 0, duration: 10, volume: 1.5 },
        { id: "a2", asset: "img", from: 10, duration: 10 },
        { id: "a3", asset: "ghost", from: 20, duration: 10 },
      ],
    });
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(r.problems.map((x) => x.code)).toEqual(["asset-kind-mismatch", "unknown-asset"]);
    expect(r.project).not.toBeNull();
  });

  it("does not mutate its input", () => {
    const j = minimal();
    setClips(j, [clip("a", 0, 30, { props: { size: -5, colour: 1 } }), clip("a", 10, 30)]);
    const before = structuredClone(j);
    validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(j).toEqual(before);
  });
});

import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS, defineComponent, p } from "@kinetic/engine";

function cardRegistry() {
  const Card = defineComponent<unknown>({
    name: "Card",
    props: {
      box: p.object({ w: p.number() }),
      items: p.list(p.object({ w: p.number() })),
    },
    draw: () => {},
  });
  return new Map([["Card", Card]]);
}

/**
 * A file with a schema error still gets the rules pass on the parts that parse (review r3 I1):
 * a broken member is left out of that pass (a clip, an asset or a track whole; a setting is given a
 * stand-in), so one bad value can't hide a new rule error elsewhere. The project still doesn't
 * load; every problem keeps the place it has in the file.
 */
describe("a file with a schema error is still checked where it parses (r3 I1)", () => {
  const errors = (j: Json) =>
    validateProject(j, registry, BUILTIN_MODIFIERS)
      .problems.filter((x) => x.severity === "error")
      .map((x) => [x.code, x.path.join(".")]);

  it("names the original places after skipping earlier broken tracks and clips (#276)", () => {
    const j = minimal();
    j.tracks = [
      null,
      {
        id: 5,
        kind: "visual",
        name: "Broken",
        clips: [
          null,
          clip("valid", 0, 30),
          clip("", 5, 480, { props: { size: "big" }, group: "solo" }),
          clip("selectable", 10, 20),
        ],
      },
    ];
    const before = structuredClone(j);
    const { project, problems } = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(project).toBeNull();
    expect(j).toEqual(before);
    const reports = problems.filter((p) => p.path[3] === 2);
    for (const code of ["clip-overlap", "clip-out-of-range", "invalid-prop", "group-single-clip"]) {
      const p = reports.find((p) => p.code === code);
      expect(p?.message, code).toContain("Track 2, clip 3");
      expect(p).not.toHaveProperty("clipId");
    }
    expect(
      problems.find((p) => p.code === "clip-overlap" && p.clipId === "selectable"),
    ).toMatchObject({
      message: 'Clip "selectable" overlaps an earlier clip on track 2',
      path: ["tracks", 1, "clips", 3],
    });
    for (const p of problems) expect(p.message).not.toContain("\u0000");
  });

  it("keeps malformed audio clip ids out of messages and mute targets (#276)", () => {
    const j = minimal();
    j.tracks = [
      {
        id: "sound",
        name: "Sound",
        kind: "audio",
        clips: [{ from: 0, duration: 30, asset: "gone" }],
      },
    ];
    const { problems } = validateProject(j, registry, BUILTIN_MODIFIERS, "project.json");
    const p = problems.find((p) => p.code === "unknown-asset");
    expect(p).toMatchObject({
      message: 'Track 1, clip 1 uses unknown asset "gone"',
      file: "project.json",
      path: ["tracks", 0, "clips", 0, "asset"],
    });
    expect(p).not.toHaveProperty("clipId");
  });

  it("a real id matching a stand-in is still a distinct, targetable clip (#276)", () => {
    const j = minimal();
    const real = "\u0000clip 0 1";
    setClips(j, [clip(real, 0, 30, { props: { size: "bad" } }), clip("", 5, 30)]);
    const { problems } = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(problems.some((p) => p.code === "duplicate-id")).toBe(false);
    expect(problems.find((p) => p.code === "invalid-prop")?.clipId).toBe(real);
    expect(problems.find((p) => p.code === "clip-overlap")).not.toHaveProperty("clipId");
  });

  it("a broken setting doesn't hide a prop of the wrong kind", () => {
    const j = minimal();
    (j.settings as Json).fps = "fast";
    setClips(j, [clip("a", 0, 30, { props: { size: "big" } })]);
    expect(validateProject(j, registry, BUILTIN_MODIFIERS).project).toBeNull();
    const found = errors(j);
    expect(found).toContainEqual(["schema", "settings.fps"]);
    expect(found.some(([, at]) => at === "tracks.0.clips.0.props.size")).toBe(true);
  });

  it("a broken clip is left out, and a later clip's problem keeps its place in the file", () => {
    const j = minimal();
    setClips(j, [clip("bad", -5, 30), clip("a", 40, 30), clip("b", 50, 30)]);
    const found = errors(j);
    expect(found).toContainEqual(["schema", "tracks.0.clips.0.from"]);
    expect(found).toContainEqual(["clip-overlap", "tracks.0.clips.2"]);
  });

  // review r3 R-m2: the rules run on every part that parses, by class. A broken member gets a
  // stand-in and the rest of its clip, track or file is still checked; a whole item is left out
  // only when the member that says what it is (a track's kind, a clip's component) is broken.
  it("a broken track member doesn't hide its clips' problems", () => {
    const j = minimal();
    setClips(j, [clip("a", 0, 30, { props: { size: "big" } })]);
    ((j.tracks as Json[])[0] as Json).name = 5;
    const found = errors(j);
    expect(found).toContainEqual(["schema", "tracks.0.name"]);
    expect(found.some(([, at]) => at === "tracks.0.clips.0.props.size")).toBe(true);
  });

  it("a broken clip start doesn't hide its props' problems", () => {
    const j = minimal();
    setClips(j, [clip("a", -3, 30, { props: { size: "big" } })]);
    const found = errors(j);
    expect(found).toContainEqual(["schema", "tracks.0.clips.0.from"]);
    expect(found.some(([, at]) => at === "tracks.0.clips.0.props.size")).toBe(true);
  });

  it("a broken schemaVersion doesn't turn the rules off", () => {
    const j = minimal();
    j.schemaVersion = "3";
    setClips(j, [clip("a", 0, 30, { props: { size: "big" } })]);
    const found = errors(j);
    expect(found).toContainEqual(["schema", "schemaVersion"]);
    expect(found.some(([, at]) => at === "tracks.0.clips.0.props.size")).toBe(true);
  });

  it("a start before the video is checked from frame 0: an overlap it makes is seen", () => {
    const j = minimal();
    setClips(j, [clip("bad", -5, 60), clip("a", 30, 30)]);
    const found = errors(j);
    expect(found).toContainEqual(["schema", "tracks.0.clips.0.from"]);
    expect(found).toContainEqual(["clip-overlap", "tracks.0.clips.1"]);
  });

  it("a start that isn't a number makes no overlap of its own, and its value isn't reported twice", () => {
    const j = minimal();
    setClips(j, [
      clip("a", 0, 30),
      clip("bad", "soon" as unknown as number, 30),
      clip("b", 30, 30),
    ]);
    const found = errors(j);
    expect(found).toEqual([["schema", "tracks.0.clips.1.from"]]);
  });
});

describe("a built-in component whose font or image isn't set (#495)", () => {
  const problems = (component: string, props: object) => {
    const j = minimal();
    j.assets = [
      { id: "inter", type: "font", path: "f.ttf" },
      { id: "pic", type: "image", path: "p.png" },
    ];
    setClips(j, [clip("a", 0, 30, { component, props })]);
    const all = new Map([...registry, ...BUILTIN_COMPONENTS]);
    return validateProject(j, all, BUILTIN_MODIFIERS).problems;
  };
  const keyed = (...values: string[]) => ({
    keyframes: values.map((value, i) => kf(`k${i}`, i, value)),
  });

  it("warns at the prop, saying what is missing and how to add it", () => {
    expect(problems("Text", { text: "Hi" })).toEqual([
      {
        severity: "warning",
        code: "asset-not-set",
        message:
          'No font is set in "font": set one of the project\'s font assets, or add the font file to them first',
        path: ["tracks", 0, "clips", 0, "props", "font"],
        clipId: "a",
      },
    ]);
    expect(problems("Image", {})).toMatchObject([
      { code: "asset-not-set", message: expect.stringMatching(/^No image is set in "asset": /) },
    ]);
  });

  it("an empty id, or one key with an empty id, is not set either", () => {
    for (const font of ["", keyed("inter", "")])
      expect(problems("Caption", { font }).map((x) => x.code)).toEqual(["asset-not-set"]);
  });

  it("says nothing once it is set, or when its value has a problem of its own", () => {
    expect(problems("Text", { font: "inter" })).toEqual([]);
    expect(problems("Text", { font: keyed("inter", "inter") })).toEqual([]);
    expect(problems("Text", { font: "ghost" }).map((x) => x.code)).toEqual(["unknown-asset"]);
    expect(problems("Text", { font: 5 }).map((x) => x.code)).toEqual(["invalid-prop"]);
  });

  it("says nothing of a project's own component: it may draw without the asset", () => {
    expect(problems("Box", {})).toEqual([]);
  });

  it("nor of one that has a built-in's name", () => {
    const j = minimal();
    setClips(j, [clip("a", 0, 30, { component: "Text" })]);
    const own = defineComponent<unknown>({
      name: "Text",
      props: { font: p.asset({ kind: "font" }) },
      draw: () => {},
    });
    expect(validateProject(j, new Map([["Text", own]]), BUILTIN_MODIFIERS).problems).toEqual([]);
  });
});
