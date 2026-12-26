/** What a row of the draft review says its change does (#401). */
import {
  exampleProject,
  getOperation,
  type OperationCall,
  publicOperationTypes,
} from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { clipName } from "../../src/shared/clip-name.js";
import { keyBefore } from "../../src/shared/names-before.js";
import { registerCheckSource } from "../../src/ui/checks/registry.js";
import { changeName } from "../../src/ui/drafts/change-names.js";
import { touchedName } from "../../src/ui/history-names.js";
import { pageNames } from "../../src/ui/page-names.js";

const doc = exampleProject();
const say = (type: string, payload: object, more: object = {}) =>
  changeName({ type, payload } as OperationCall, {
    names: {
      doc,
      settingTitle: () => "Zoom",
      settingValue: (_, v) => String(v),
      checkTitle: (id) => (id === "offscreen" ? undefined : id),
    },
    fps: 30,
    format: "seconds",
    ...more,
  });
const clip = "title";

describe("a change's name", () => {
  it.each<[string, object, string]>([
    ["moveClip", { clip, from: 60 }, "Move Text to 2.00s"],
    ["moveClip", { clip, track: "background" }, "Move Text to Track Background"],
    ["moveClip", { clip, from: 60, track: "background" }, "Move Text to 2.00s on Background"],
    ["moveClips", { clips: [clip], by: 30 }, "Move Text 1.00s Later"],
    ["moveClips", { clips: [clip, "box"], by: -15 }, "Move 2 Clips 0.50s Earlier"],
    ["moveClips", { clips: [clip, "box"], tracks: 1 }, "Move 2 Clips to Another Track"],
    [
      "moveClips",
      { clips: [clip, "box"], by: 15, tracks: 1 },
      "Move 2 Clips 0.50s Later and Move 2 Clips to Another Track",
    ],
    ["trimClip", { clip, edge: "end", frame: 75 }, "Trim End of Text to 2.50s"],
    ["trimClip", { clip, edge: "start", frame: 15 }, "Trim Start of Text to 0.50s"],
    ["splitClip", { clip, at: 45 }, "Split Text at 1.50s"],
    ["removeClip", { clip }, "Remove Text"],
    [
      "addClip",
      { track: "main", clip: { name: "Badge", component: "Rect", from: 90, duration: 9 } },
      "Add Badge at 3.00s on Main",
    ],
    [
      "addClip",
      { track: "main", clip: { name: "Badge", component: "Rect", from: 90, enabled: false } },
      "Add Badge at 3.00s on Main and Turn Badge Off",
    ],
    ["setClipMeta", { clip, name: "Intro" }, "Rename Text to Intro"],
    [
      "setClipMeta",
      { clip, name: "Intro", enabled: false },
      "Rename Text to Intro and Turn Text Off",
    ],
    ["setClipMeta", { clip, name: null }, "Clear Name of Text"],
    ["setClipMeta", { clip, name: " \u200b " }, "Clear Name of Text"],
    ["setTrackMeta", { track: "main", name: " " }, "Clear Name of Main"],
    ["setClipMeta", { clip, name: "a\u202eb" }, "Rename Text to a?b"],
    ["setClipMeta", { clip, label: "red" }, "Change Color Label of Text to Red"],
    ["setClipGroup", { clips: [clip, "box"], group: "g" }, "Group 2 Clips"],
    ["setClipGroup", { clips: [clip], group: null }, "Ungroup Text"],
    ["addTrack", { track: { name: "Titles", kind: "visual" } }, "Add Track Titles"],
    ["addTrack", { track: { name: "Titles", clips: [{}, {}] } }, "Add Track Titles with 2 Clips"],
    [
      "addTrack",
      { track: { name: "Titles", hidden: true, clips: [{}] } },
      "Add Track Titles with 1 Clip and Hide Track Titles",
    ],
    [
      "addTrack",
      { track: { name: "Song", kind: "audio", muted: true, locked: true } },
      "Add Track Song, Lock Track Song and Mute Track Song",
    ],
    ["addTrack", { track: { name: "Titles", hidden: false } }, "Add Track Titles"],
    ["removeTrack", { track: "main" }, "Remove Track Main and 2 Clips"],
    ["setTrackMeta", { track: "main", name: "Words" }, "Rename Track Main to Words"],
    ["setTrackMeta", { track: "main", hidden: true }, "Hide Track Main"],
    ["setTrackMeta", { track: "main", locked: false }, "Turn Lock Track Off on Main"],
    ["addAsset", { asset: { type: "image", path: "images/a.png" } }, "Add images/a.png"],
    ["removeAsset", { asset: "logo" }, "Remove images/logo.png"],
    [
      "setAssetPath",
      { asset: "logo", path: "images/logo-2.png" },
      "Change images/logo.png to images/logo-2.png",
    ],
    ["setAssetPath", { asset: "a_9", path: "a.png" }, "Change Asset File"],
    ["addMarker", { marker: { name: "Goal", frame: 60 } }, "Add Marker Goal at 2.00s"],
    ["addMarker", { marker: { frame: 60 } }, "Add Marker at 2.00s"],
    ["moveMarker", { marker: "mk_drop", frame: 60 }, "Move Marker Drop to 2.00s"],
    ["setMarkerName", { marker: "mk_drop", name: "Hit" }, "Rename Marker Drop to Hit"],
    ["setMarkerName", { marker: "mk_drop", name: null }, "Clear Name of Drop"],
    ["removeMarker", { marker: "mk_drop" }, "Remove Marker Drop"],
    ["addModifier", { clip, modifier: { type: "Glow" } }, "Add Glow to Text"],
    [
      "addModifier",
      { clip, modifier: { type: "Glow", enabled: false } },
      "Add Glow to Text and Turn Glow of Text Off",
    ],
    ["removeModifier", { clip, modifier: "shadow" }, "Remove Shadow from Text"],
    ["setModifierEnabled", { clip, modifier: "blur", enabled: false }, "Turn Blur of Text Off"],
    [
      "updateSettings",
      { width: 1080, fps: 60 },
      "Change Width to 1080 px and Change Frame Rate to 60 fps",
    ],
    ["updateSettings", { durationFrames: 90 }, "Change Length to 3.00s"],
    [
      "updateSettings",
      { fps: 60, durationFrames: 120 },
      "Change Frame Rate to 60 fps and Change Length to 2.00s",
    ],
    ["muteCheck", { check: "hidden-cuts", clip, reason: "r" }, "Mute hidden-cuts for Text"],
    ["muteCheck", { check: "hidden-cuts", clip: "c_9", reason: "r" }, "Mute Check"],
    ["muteCheck", { check: "offscreen", clip, reason: "r" }, "Mute Check for Text"],
    ["unmuteCheck", { check: "offscreen", clip }, "Unmute Check for Text"],
    ["muteCheck", { check: "offscreen", file: "a.ts", reason: "r" }, "Mute Check for a.ts"],
    ["setProjectPref", { id: "a.b.zoom", value: 2 }, "Change Zoom to 2"],
    ["setProjectPref", { id: "a.b.zoom" }, "Reset Zoom"],
    ["updateSettings", { durationFrames: "fit" }, "Match Length to Final Clip"],
  ])("%s %j", (type, payload, words) => {
    expect(say(type, payload)).toBe(words);
  });

  it.each<[string[], unknown, string]>([
    [["transform", "opacity"], 0.8, "Change Opacity of Text to 80%"],
    [["transform", "rotation"], 12.3456, "Change Rotation of Text to 12.346°"],
    [["transform", "x"], 960, "Change X Position of Text to 960 px"],
    [["props", "text"], "Hello\n  there", "Change Text of Text to Hello there"],
    [["props", "text"], "", "Clear Text of Text"],
    [["props", "font"], "inter", "Change Font of Text to fonts/Inter-Bold.ttf"],
    [["props", "other"], [1, 2], "Change other of Text"],
    [["props", "other", "deep"], 3, "Change other of Text"],
  ])("sets %j to %j in the Inspector's units", (path, value, words) => {
    expect(say("setProp", { clip, path, value })).toBe(words);
  });

  it("says a keyframe's value and its time in the project, as its frame is", () => {
    const path = ["transform", "scale"];
    expect(say("setKeyframe", { clip, path, frame: 15, value: 1.5 })).toBe(
      "Change Scale of Text to 150% at 0.50s",
    );
    expect(say("setAnimated", { clip, path, animated: true, frame: 0 })).toBe(
      "Animate Scale of Text at 0.00s",
    );
    expect(say("removeKeyframe", { clip, path, key: "k_in" })).toBe(
      "Remove Scale Keyframe of Text",
    );
  });

  describe("a keyframe", () => {
    const path = ["props", "size"];
    // k_out: frame 10, value 96, no easing
    const at = { clip, path, key: "k_out", frame: 10, value: 96 };
    it.each<[string, object, string]>([
      ["its easing", { easing: "easeOutCubic" }, "Change Size Easing of Text to Ease Out at 0.33s"],
      [
        "a curve",
        { easing: { cubicBezier: [0, 0, 1, 1] } },
        "Change Size Easing of Text to Custom at 0.33s",
      ],
      ["its value", { value: 100, easing: "linear" }, "Change Size of Text to 100 px at 0.33s"],
      [
        "both",
        { value: 100, easing: "hold" },
        "Change Size of Text to 100 px at 0.33s and Change Size Easing of Text to Hold",
      ],
      ["its place", { frame: 15 }, "Move Size Keyframe of Text to 0.50s"],
      [
        "its place and value",
        { frame: 15, value: 100 },
        "Move Size Keyframe of Text to 0.50s and Change Size of Text to 100 px",
      ],
    ])("says what changes of it: %s", (_, change, words) => {
      expect(say("setKeyframe", { ...at, ...change })).toBe(words);
    });

    it("says no move when only its clip moved since", () => {
      const before = { settings: doc.settings, key: { id: "k_out", frame: 40, value: 96 } };
      expect(say("setKeyframe", { ...at, frame: 40, easing: "hold" }, { before })).toBe(
        "Change Size Easing of Text to Hold at 1.33s",
      );
    });

    it("says a move back to where the project still has it", () => {
      const before = { settings: doc.settings, key: { id: "k_out", frame: 40, value: 96 } };
      expect(say("setKeyframe", at, { before })).toBe("Move Size Keyframe of Text to 0.33s");
      // its clip moved in the project since, so what is written is at another frame than asked
      const asked = { type: "setKeyframe", payload: { ...at, frame: 40, value: 100 } };
      expect(say("setKeyframe", { ...at, frame: 70, value: 100 }, { before, asked })).toBe(
        "Change Size of Text to 100 px at 2.33s",
      );
    });

    it("says when the one that goes was, at the rate it had", () => {
      const gone = { clip, path, key: "k_out" };
      expect(say("removeKeyframe", gone)).toBe("Remove Size Keyframe of Text at 0.33s");
      const before = { settings: { fps: 60 }, key: { id: "k_new", frame: 30 } };
      expect(say("removeKeyframe", { ...gone, key: "k_new" }, { before })).toBe(
        "Remove Size Keyframe of Text at 0.50s",
      );
    });

    it("is found in a modifier too", () => {
      const key = { id: "k", frame: 1, value: 2 };
      const m = { id: "m", props: { radius: { keyframes: [key] } } };
      const own = { tracks: [{ clips: [{ id: "c", modifiers: [m] }] }] };
      const p = { clip: "c", path: ["modifiers", "m", "props", "radius"], key: "k" };
      expect(keyBefore(own, p)).toBe(key);
      expect(keyBefore(own, { ...p, key: "other" })).toBeUndefined();
      expect(keyBefore(own, { ...p, clip: "other" })).toBeUndefined();
    });
  });

  it("counts the clips that go with a track as the draft had it", () => {
    const words = (clips: number) => say("removeTrack", { track: "main" }, { before: { clips } });
    expect(words(3)).toBe("Remove Track Main and 3 Clips");
    expect(words(0)).toBe("Remove Track Main");
  });

  it("names a check as Live Checks does, an extension's too", () => {
    const source = { get: () => [], subscribe: () => () => {} };
    const offs = [
      registerCheckSource({ ...source, id: "checks.test", titleOf: () => "Hidden cuts" }),
      registerCheckSource({ ...source, id: "acme.safe", titleOf: () => "Safe area" }),
    ];
    const mute = (check: string) =>
      say("muteCheck", { check, clip, reason: "r" }, { names: pageNames(doc) });
    expect(mute("hidden-cuts")).toBe("Mute Hidden cuts for Text");
    expect(mute("acme.safe/edge")).toBe("Mute Safe area for Text");
    expect(mute("gone.source/edge")).toBe("Mute Check for Text");
    for (const off of offs) off();
  });

  it("names a modifier the draft adds to a clip the project has", () => {
    const m = { id: "m_new", type: "Blur" };
    const names = { doc, earlier: [{ tracks: [{ clips: [{ id: "box", modifiers: [m] }] }] }] };
    const path = ["modifiers", "m_new", "props", "radius"];
    expect(say("setProp", { clip: "box", path, value: 12 }, { names })).toBe(
      "Change Radius of Blur of Rectangle to 12 px",
    );
    const off = { clip: "box", modifier: "m_new", enabled: false };
    expect(say("setModifierEnabled", off, { names })).toBe("Turn Blur of Rectangle Off");
    // in no document: never its id
    expect(say("setProp", { clip: "box", path, value: 12 })).toBe("Change");
  });

  it.each([
    ["Kinetic's Rect", new Map(), "Rectangle"],
    ["the project's own Rect", new Map([["Rect", { props: {} }]]), "Rect"],
  ])(
    "names a clip of %s alike in every row, also one only the draft has",
    (_, components, name) => {
      const added = { id: "new", component: "Rect", from: 90, duration: 9 };
      const names = { doc, components, earlier: [{ tracks: [{ clips: [added] }] }] };
      const row = (type: string, payload: object) => say(type, payload, { names });
      expect(row("addClip", { track: "main", clip: added })).toBe(`Add ${name} at 3.00s on Main`);
      expect(row("moveClip", { clip: "new", from: 60 })).toBe(`Move ${name} to 2.00s`);
      expect(row("removeClip", { clip: "box" })).toBe(`Remove ${name}`);
      // as the History and the Timeline say it
      expect(touchedName({ clip: "new", path: [] }, names)).toBe(`Clip “${name}”`);
      expect(clipName(added, components, [])).toBe(name);
    },
  );

  it("cuts a very long value", () => {
    const words = say("setProp", { clip, path: ["props", "text"], value: "word ".repeat(200) });
    expect(words.length).toBeLessThan(100);
    expect(words).toMatch(/…$/);
  });

  it("follows the time format and the frame rate", () => {
    const more = { format: "frames", fps: 60 };
    expect(say("moveClip", { clip, from: 60 }, more)).toBe("Move Text to 60");
    expect(say("moveClip", { clip, from: 60 }, { fps: 60 })).toBe("Move Text to 1.00s");
  });

  it("falls back to the plain name, never an id, for what no document has", () => {
    expect(say("moveClip", { clip: "c_9", from: 60 })).toBe("Move Clip");
    expect(say("removeClip", { clip: "c_9" })).toBe("Remove Clip");
    expect(say("removeModifier", { clip, modifier: "m_9" })).toBe("Remove Modifier");
    expect(say("setProp", { clip, path: ["props", "font"], value: "a_9" })).toBe(
      "Change Font of Text",
    );
    expect(say("moveClip", { clip, track: "t_9" })).toBe("Move Clip");
    expect(say("later", {})).toBe("Change");
    expect(say("moveClip", null as never)).toBe("Move Clip");
  });
});

/** Other values of a member, each with its own words; a text here: why its row needs no word. */
type Members = Record<string, { to: unknown[] } | string>;
const to = (...values: unknown[]) => ({ to: values });
const PLACE = "a place in a list that shows nowhere: clips of a track never overlap";
const LAYER = "said as History does, without the place, like reorderTracks";
const size = ["props", "size"];
/** Per public operation: a call, and for each member it takes another value of it. */
const CHANGES: Record<string, { call: object; members: Members } | string> = {
  reorderTracks: "only History's own name (agreed)",
  setProjectPref: {
    call: { id: "a.b.zoom", value: 2 },
    members: { id: "the test's one title; its own test names it", value: to(3) },
  },
  addClip: {
    call: { track: "main", clip: { component: "Rect", from: 200 } },
    members: {
      track: to("background"),
      clip: to({ name: "Badge", from: 200 }, { component: "Rect", from: 200, enabled: false }),
      index: PLACE,
    },
  },
  removeClip: { call: { clip }, members: { clip: to("box") } },
  moveClip: {
    call: { clip, from: 60, track: "main" },
    members: { clip: to("box"), from: to(30), track: to("background"), index: PLACE },
  },
  moveClips: {
    call: { clips: [clip], by: 30, tracks: 0 },
    members: { clips: to(["box"]), by: to(-30), tracks: to(1), indexes: PLACE },
  },
  trimClip: {
    call: { clip, edge: "end", frame: 60 },
    members: { clip: to("box"), edge: to("start"), frame: to(30) },
  },
  splitClip: { call: { clip, at: 45 }, members: { clip: to("box"), at: to(30) } },
  setProp: {
    call: { clip, path: ["transform", "x"], value: 5 },
    members: { clip: to("box"), path: to(["transform", "y"]), value: to(6) },
  },
  setKeyframe: {
    call: { clip, path: size, frame: 60, value: 80 },
    members: {
      clip: to("box"),
      path: to(["transform", "x"]),
      key: to("k_out"),
      frame: to(30),
      value: to(90),
      easing: to("hold"),
    },
  },
  removeKeyframe: {
    call: { clip, path: size, key: "k_out" },
    members: { clip: to("box"), path: to(["transform", "x"]), key: to("k_in") },
  },
  setAnimated: {
    call: { clip, path: size, animated: true, frame: 0 },
    members: {
      clip: to("box"),
      path: to(["transform", "x"]),
      animated: to(false),
      frame: to(30),
    },
  },
  setClipMeta: {
    call: { clip, name: "A" },
    members: { clip: to("box"), name: to("B"), label: to("red"), enabled: to(false) },
  },
  setAudioClip: {
    call: { clip: "song", volume: 1 },
    members: { clip: to("box"), volume: to(0.5), asset: to("logo") },
  },
  setClipGroup: {
    call: { clips: [clip], group: "g" },
    members: { clips: to(["box"]), group: to(null) },
  },
  addTrack: {
    call: { track: { name: "A", kind: "visual" } },
    members: {
      track: to(
        { name: "A", kind: "visual", clips: [{}] },
        { name: "A", kind: "visual", hidden: true },
        { name: "A", kind: "visual", locked: true },
        { name: "A", kind: "audio", muted: true },
      ),
      index: LAYER,
    },
  },
  removeTrack: { call: { track: "main" }, members: { track: to("background") } },
  setTrackMeta: {
    call: { track: "main", name: "A" },
    members: {
      track: to("background"),
      name: to("B"),
      locked: to(true),
      hidden: to(true),
      muted: to(true),
    },
  },
  addModifier: {
    call: { clip, modifier: { type: "Blur" } },
    members: {
      clip: to("box"),
      modifier: to({ type: "Shadow" }, { type: "Blur", enabled: false }),
      index: LAYER,
    },
  },
  removeModifier: {
    call: { clip, modifier: "blur" },
    members: { clip: "its modifier is not on another clip", modifier: to("shadow") },
  },
  moveModifier: {
    call: { clip, modifier: "blur", index: 0 },
    members: {
      clip: "its modifier is not on another clip",
      modifier: to("shadow"),
      index: LAYER,
    },
  },
  setModifierEnabled: {
    call: { clip, modifier: "blur", enabled: true },
    members: {
      clip: "its modifier is not on another clip",
      modifier: to("shadow"),
      enabled: to(false),
    },
  },
  addMarker: {
    call: { marker: { name: "Goal", frame: 60 } },
    members: { marker: to({ name: "Hit", frame: 60 }, { name: "Goal", frame: 90 }) },
  },
  setMarkerName: {
    call: { marker: "mk_drop", name: "Hit" },
    members: { marker: "its own test says one without a name by its time", name: to("End") },
  },
  moveMarker: {
    call: { marker: "mk_drop", frame: 60 },
    members: { marker: "its own test says one without a name by its time", frame: to(90) },
  },
  removeMarker: {
    call: { marker: "mk_drop" },
    members: { marker: "its own test says one without a name by its time" },
  },
  addAsset: {
    call: { asset: { type: "image", path: "a.png" } },
    members: { asset: to({ type: "image", path: "b.png" }), index: PLACE },
  },
  removeAsset: { call: { asset: "inter" }, members: { asset: to("logo") } },
  setAssetPath: {
    call: { asset: "logo", path: "images/a.png" },
    members: { asset: to("inter"), path: to("images/b.png") },
  },
  updateSettings: {
    call: { width: 640 },
    members: {
      width: to(800),
      height: to(800),
      fps: to(60),
      durationFrames: to("fit"),
      background: to("#000000"),
    },
  },
  muteCheck: {
    call: { check: "hidden-cuts", clip, reason: "r" },
    members: {
      check: to("literal-in-draw"),
      clip: to("box"),
      file: "not beside clip; its own test names it",
      reason: "a note for agents: it changes nothing that is drawn or checked",
    },
  },
  unmuteCheck: {
    call: { check: "hidden-cuts", clip },
    members: {
      check: to("literal-in-draw"),
      clip: to("box"),
      file: "not beside clip; its own test names it",
    },
  },
};

describe("every operation an agent can propose", () => {
  it.each(publicOperationTypes())("%s has words for each of its members", (type) => {
    const row = CHANGES[type];
    if (typeof row === "string") return;
    const fields = Object.keys(getOperation(type)?.about?.fields ?? {});
    expect(Object.keys(row?.members ?? {}).sort()).toEqual(fields.sort());
    if (!row) return;
    const words = say(type, row.call);
    // more than History's plain name
    expect(words).not.toBe(say(type, {}));
    expect(say(type, getOperation(type)?.about?.example as object)).not.toBe(say(type, {}));
    for (const [member, other] of Object.entries(row.members)) {
      if (typeof other === "string") continue;
      const all = other.to.map((value) => say(type, { ...row.call, [member]: value }));
      expect(new Set([words, ...all]).size, member).toBe(all.length + 1);
    }
  });

  it("says a marker without a name by its time, at the project's frame rate", () => {
    const names = { doc: { ...doc, markers: [{ id: "mk_1", frame: 45 }] } };
    expect(say("removeMarker", { marker: "mk_1" }, { names })).toBe("Remove Marker 1.50s");
    expect(say("moveMarker", { marker: "mk_1", frame: 60 }, { names })).toBe(
      "Move Marker 1.50s to 2.00s",
    );
  });

  it("says which component's file a check is muted for, and which setting changes", () => {
    const file = "components/Title.ts";
    for (const type of ["muteCheck", "unmuteCheck"])
      expect(say(type, { check: "literal-in-draw", file, reason: "r" })).toContain(` for ${file}`);
    const names = { settingTitle: (id: string) => id };
    expect(say("setProjectPref", { id: "a.b.grid", value: [] }, { names })).toContain("a.b.grid");
  });
});
