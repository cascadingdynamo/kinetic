import { BUILTIN_MODIFIERS, defineModifier, p } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  CLIP_LABELS,
  CURRENT_SCHEMA_VERSION,
  hasErrors,
  type Problem,
  validateProject,
} from "../src/index.js";
import { migrate as v080Migrate } from "./fixtures/v080-migrate.js";
import { clip, kf, minimal, registry } from "./fixtures.js";

type Json = Record<string, unknown>;

const view = (ps: Problem[]) => ps.map((x) => [x.code, x.severity, x.path.join(".")]);

/** A v2 project that uses every member v2 adds, modifiers aside (see the modifier tests). */
function full(): Json {
  return {
    schemaVersion: 2,
    settings: { width: 1920, height: 1080, fps: 30, durationFrames: 450, background: "#000000" },
    assets: [{ id: "snd", type: "audio", path: "a.mp3" }],
    tracks: [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        locked: true,
        hidden: false,
        clips: [
          clip("c1", 0, 30, {
            name: "Title card",
            label: "teal",
            enabled: false,
            group: "g1",
            props: {
              size: { keyframes: [kf("k1", 0, 10), kf("k2", 10, 20, { easing: "easeInCubic" })] },
              shape: { keyframes: [kf("k3", 0, "square"), kf("k4", 15, "circle")] },
            },
            transform: { x: { keyframes: [kf("k5", 0, 0)] } },
          }),
        ],
      },
      {
        id: "t2",
        name: "Sound",
        kind: "audio",
        locked: false,
        muted: true,
        clips: [
          {
            id: "a1",
            asset: "snd",
            from: 0,
            duration: 30,
            name: "Music",
            label: "gray",
            enabled: true,
            group: "g1",
          },
        ],
      },
    ],
    checks: { muted: [{ check: "acme.contrast", clip: "c1", reason: "dark on purpose" }] },
  };
}

const clipAt = (j: Json, t: number): Json =>
  (((j.tracks as Json[])[t] as Json).clips as Json[])[0] as Json;
const visualClip = (j: Json): Json => clipAt(j, 0);
const audioClip = (j: Json): Json => clipAt(j, 1);

describe("format v2", () => {
  it("is upgraded to the current version, 3, which keeps every v2 member", () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(3);
    expect(CLIP_LABELS).toEqual([
      "red",
      "orange",
      "yellow",
      "green",
      "teal",
      "blue",
      "purple",
      "pink",
      "gray",
    ]);
  });

  it("validates a project with every new member, and keeps them", () => {
    const r = validateProject(full(), registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([]);
    expect(r.project?.schemaVersion).toBe(3);
    const c = r.project?.tracks[0]?.clips[0];
    expect(c).toMatchObject({ name: "Title card", label: "teal", enabled: false, group: "g1" });
    expect(r.project?.tracks[0]).toMatchObject({ locked: true, hidden: false });
    expect(r.project?.tracks[1]).toMatchObject({ locked: false, muted: true });
    expect(r.project?.checks?.muted?.[0]?.reason).toBe("dark on purpose");
  });

  it("keeps unknown keys on the new members", () => {
    const j = full();
    ((j.checks as Json).muted as Json[])[0] = {
      check: "acme.contrast",
      clip: "c1",
      reason: "x",
      extra: 1,
    };
    (j.checks as Json).later = true;
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([]);
    expect(r.project?.checks).toMatchObject({ later: true, muted: [{ extra: 1 }] });
  });

  it("validates a keyframed select value", () => {
    const r = validateProject(full(), registry, BUILTIN_MODIFIERS);
    expect(r.problems).toEqual([]);
    const j = full();
    (visualClip(j).props as Json).shape = { keyframes: [kf("k3", 0, "triangle")] };
    expect(view(validateProject(j, registry, BUILTIN_MODIFIERS).problems)).toEqual([
      ["invalid-prop", "error", "tracks.0.clips.0.props.shape.keyframes.0.value"],
    ]);
  });

  it("checks every keyframe of a keyframed asset against the assets", () => {
    const j = full();
    (j.assets as Json[]).push({ id: "pic", type: "image", path: "a.png" });
    (visualClip(j).props as Json).img = {
      keyframes: [kf("k6", 0, "pic"), kf("k7", 5, "gone"), kf("k8", 9, "snd"), kf("k9", 12, "")],
    };
    expect(view(validateProject(j, registry, BUILTIN_MODIFIERS).problems)).toEqual([
      ["unknown-asset", "error", "tracks.0.clips.0.props.img.keyframes.1.value"],
      ["asset-kind-mismatch", "error", "tracks.0.clips.0.props.img.keyframes.2.value"],
    ]);
  });

  const wrongTypes: [string, (j: Json) => void, string][] = [
    ["clip name", (j) => (visualClip(j).name = 5), "tracks.0.clips.0.name"],
    ["clip label", (j) => (visualClip(j).label = "magenta"), "tracks.0.clips.0.label"],
    ["clip enabled", (j) => (visualClip(j).enabled = "no"), "tracks.0.clips.0.enabled"],
    ["clip group", (j) => (visualClip(j).group = 3), "tracks.0.clips.0.group"],
    ["clip modifiers", (j) => (visualClip(j).modifiers = {}), "tracks.0.clips.0.modifiers"],
    [
      "modifier props",
      (j) => (visualClip(j).modifiers = [{ id: "m1", type: "blur", props: 1 }]),
      "tracks.0.clips.0.modifiers.0.props",
    ],
    [
      "modifier enabled",
      (j) => (visualClip(j).modifiers = [{ id: "m1", type: "blur", enabled: 1, props: {} }]),
      "tracks.0.clips.0.modifiers.0.enabled",
    ],
    ["audio clip name", (j) => (audioClip(j).name = false), "tracks.1.clips.0.name"],
    ["audio clip label", (j) => (audioClip(j).label = "Red"), "tracks.1.clips.0.label"],
    ["audio clip enabled", (j) => (audioClip(j).enabled = 0), "tracks.1.clips.0.enabled"],
    ["audio clip group", (j) => (audioClip(j).group = ""), "tracks.1.clips.0.group"],
    ["track locked", (j) => (((j.tracks as Json[])[0] as Json).locked = 1), "tracks.0.locked"],
    ["track hidden", (j) => (((j.tracks as Json[])[0] as Json).hidden = "yes"), "tracks.0.hidden"],
    ["track muted", (j) => (((j.tracks as Json[])[1] as Json).muted = null), "tracks.1.muted"],
    ["checks", (j) => (j.checks = []), "checks"],
    ["checks.muted", (j) => (j.checks = { muted: {} }), "checks.muted"],
    [
      "checks.muted[].reason",
      (j) => (j.checks = { muted: [{ check: "a.b", clip: "c1", reason: 2 }] }),
      "checks.muted.0.reason",
    ],
    [
      "checks.muted[].clip",
      (j) => (j.checks = { muted: [{ check: "a.b", reason: "r" }] }),
      "checks.muted.0.clip",
    ],
    [
      "keyframe id",
      (j) => ((visualClip(j).props as Json).size = { keyframes: [kf("", 0, 1)] }),
      "tracks.0.clips.0.props.size.keyframes.0.id",
    ],
  ];
  for (const [name, change, path] of wrongTypes) {
    it(`reports a wrong ${name} as one error at its path`, () => {
      const j = full();
      change(j);
      const errors = validateProject(j, registry, BUILTIN_MODIFIERS).problems.filter(
        (x) => x.severity === "error",
      );
      expect(errors.map((x) => x.path.join("."))).toEqual([path]);
    });
  }

  it("takes each track flag only on the kind of track it is for", () => {
    const j = full();
    ((j.tracks as Json[])[0] as Json).muted = false; // a visual track has no sound
    ((j.tracks as Json[])[1] as Json).hidden = true; // an audio track draws nothing
    const errors = validateProject(j, registry, BUILTIN_MODIFIERS).problems.filter(
      (x) => x.severity === "error",
    );
    expect(errors.map((x) => [x.path.join("."), x.message])).toEqual([
      ["tracks.0.muted", "Only an audio track can be muted; this is a visual track"],
      ["tracks.1.hidden", "Only a visual track can be hidden; this is an audio track"],
    ]);
  });

  it("needs an id on every keyframe of a v2 file", () => {
    const j = minimal();
    (j.tracks as Json[])[0] = {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        clip("c1", 0, 30, {
          props: { size: { keyframes: [{ frame: 0, value: 1 }] } },
          transform: { x: { keyframes: [kf("k1", 0, 0), { frame: 5, value: 1 }] } },
        }),
      ],
    };
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([
      ["invalid-prop", "error", "tracks.0.clips.0.transform.x.keyframes.1.id"],
      ["invalid-prop", "error", "tracks.0.clips.0.props.size.keyframes.0.id"],
    ]);
    expect(r.problems[0]?.clipId).toBe("c1");
  });

  it("reports a keyframe id that is not a non-empty string once, wherever the keyframe is", () => {
    const j = full();
    (visualClip(j).props as Json).size = {
      keyframes: [kf("k1", 0, 1), { id: 5, frame: 9, value: 2 }],
    };
    (visualClip(j).props as Json).nope = { keyframes: [{ id: "", frame: 0, value: 1 }] };
    visualClip(j).component = "Box";
    visualClip(j).modifiers = [
      { id: "m1", type: "blur", props: { r: { keyframes: [{ id: null, frame: 0, value: 1 }] } } },
    ];
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems.filter((x) => x.code === "invalid-prop"))).toEqual([
      ["invalid-prop", "error", "tracks.0.clips.0.props.size.keyframes.1.id"],
      ["invalid-prop", "error", "tracks.0.clips.0.props.nope.keyframes.0.id"],
      ["invalid-prop", "error", "tracks.0.clips.0.modifiers.0.props.r.keyframes.0.id"],
    ]);
  });

  it("flags a keyframe id used twice in the project, at the second use", () => {
    const j = minimal();
    (j.tracks as Json[])[0] = {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        clip("c1", 0, 30, { props: { size: { keyframes: [kf("k1", 0, 1)] } } }),
        clip("c2", 30, 30, {
          transform: { x: { keyframes: [kf("k2", 0, 0), kf("k1", 5, 1)] } },
        }),
      ],
    };
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([
      ["duplicate-id", "error", "tracks.0.clips.1.transform.x.keyframes.1.id"],
    ]);
    expect(r.problems[0]?.message).toContain("k1");
  });

  it("refuses a modifier type it does not know, naming it", () => {
    const j = full();
    visualClip(j).modifiers = [{ id: "m1", type: "blur", enabled: false, props: { r: 2 } }];
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([
      ["unknown-modifier", "error", "tracks.0.clips.0.modifiers.0.type"],
    ]);
    expect(r.project).not.toBeNull();
    expect(r.problems[0]?.message).toContain('"blur"');
  });

  it("knows the modifiers of the registry it is given, not a fixed list", () => {
    const j = full();
    const Glow = defineModifier({
      type: "Glow",
      summary: "Glows.",
      props: { r: p.number() },
      apply: () => {},
    });
    visualClip(j).modifiers = [
      { id: "m1", type: "Glow", props: { r: 2 } },
      { id: "m2", type: "Shadow", props: {} },
    ];
    const r = validateProject(j, registry, new Map([["Glow", Glow]]));
    expect(view(r.problems)).toEqual([
      ["unknown-modifier", "error", "tracks.0.clips.0.modifiers.1.type"],
    ]);
  });

  it("accepts the built-in modifiers, keyframed values included", () => {
    const j = full();
    visualClip(j).modifiers = [
      { id: "m1", type: "Shadow", props: { color: "#000000", blur: 10, x: 2, y: 4, opacity: 0.5 } },
      {
        id: "m2",
        type: "Blur",
        enabled: false,
        props: { radius: { keyframes: [kf("km1", 0, 0), kf("km2", 10, 20)] } },
      },
    ];
    expect(validateProject(j, registry, BUILTIN_MODIFIERS).problems).toEqual([]);
  });

  it("checks modifier values against the modifier's props, like component props", () => {
    const j = full();
    visualClip(j).modifiers = [
      { id: "m1", type: "Blur", props: { radius: 500, radious: 3 } },
      { id: "m2", type: "Shadow", props: { opacity: { keyframes: [kf("km1", 0, "x")] } } },
    ];
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([
      ["invalid-prop", "error", "tracks.0.clips.0.modifiers.0.props.radius"],
      ["unknown-prop", "warning", "tracks.0.clips.0.modifiers.0.props.radious"],
      ["invalid-prop", "error", "tracks.0.clips.0.modifiers.1.props.opacity.keyframes.0.value"],
    ]);
    expect(r.problems[1]?.message).toContain("Blur");
  });

  it("flags a modifier id used twice in one clip, but not in two clips", () => {
    const j = full();
    const m = (id: string) => ({ id, type: "blur", props: {} });
    visualClip(j).modifiers = [m("m1"), m("m2"), m("m1")];
    const dup = validateProject(j, registry, BUILTIN_MODIFIERS).problems.filter(
      (x) => x.code === "duplicate-id",
    );
    expect(view(dup)).toEqual([["duplicate-id", "error", "tracks.0.clips.0.modifiers.2.id"]]);

    const k = full();
    ((k.tracks as Json[])[0] as Json).clips = [
      clip("c1", 0, 30, { modifiers: [m("m1")] }),
      clip("c2", 30, 30, { modifiers: [m("m1")] }),
    ];
    expect(
      validateProject(k, registry, BUILTIN_MODIFIERS).problems.map((x) => x.code),
    ).not.toContain("duplicate-id");
  });

  it("counts keyframes inside modifier props in the project's keyframe ids", () => {
    const j = full();
    visualClip(j).modifiers = [
      {
        id: "m1",
        type: "blur",
        props: { r: { keyframes: [{ frame: 0, value: 1 }, kf("k1", 5, 2)] } },
      },
    ];
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems.filter((x) => x.code !== "unknown-modifier"))).toEqual([
      ["invalid-prop", "error", "tracks.0.clips.0.modifiers.0.props.r.keyframes.0.id"],
      ["duplicate-id", "error", "tracks.0.clips.0.modifiers.0.props.r.keyframes.1.id"],
    ]);
  });

  it("warns about a group with only one clip", () => {
    const j = full();
    delete audioClip(j).group;
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([["group-single-clip", "warning", "tracks.0.clips.0.group"]]);
    expect(r.problems[0]?.clipId).toBe("c1");
    expect(r.problems[0]?.message).toContain("g1");
    expect(hasErrors(r.problems)).toBe(false);
  });

  it("warns about a muted check whose clip does not exist", () => {
    const j = full();
    j.checks = {
      muted: [
        { check: "acme.contrast", clip: "c1", reason: "ok" },
        { check: "acme.contrast", clip: "gone", reason: "old" },
      ],
    };
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([["muted-clip-gone", "warning", "checks.muted.1.clip"]]);
    expect(r.problems[0]?.message).toContain("gone");
    // about the clip that is gone, so Live Checks' row can unmute it
    expect(r.problems[0]?.clipId).toBe("gone");
  });

  it("gives one warning per clip that is gone, naming each check muted for it", () => {
    const j = full();
    j.checks = {
      muted: [
        { check: "offscreen", clip: "gone", reason: "a" },
        { check: "tiny-text", clip: "gone", reason: "b" },
      ],
    };
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([["muted-clip-gone", "warning", "checks.muted.0.clip"]]);
    expect(r.problems[0]?.message).toBe(
      'Muted checks "offscreen", "tiny-text" are for clip "gone", which is not in the project',
    );
  });

  it("v2 schemaVersion is refused by the v1 reader fixture", () => {
    const r = v080Migrate(full());
    expect("problem" in r && r.problem.code).toBe("unsupported-version");
    // the frozen reader still takes a v1 file, so the fixture is the real old behavior
    expect(v080Migrate({ ...minimal(), schemaVersion: 1 })).toMatchObject({ fromVersion: 1 });
  });
});
