/**
 * The clip meta, track and modifier operations (spec §4.1): setClipMeta, setClipGroup, addTrack,
 * removeTrack, reorderTracks, setTrackMeta, addModifier, removeModifier, moveModifier,
 * setModifierEnabled, setAudioClip and their internal undo restoreMembers, each through the operation kit
 * (apply, refuse, undo byte for byte).
 */
import { describe, expect, it } from "vitest";
import {
  addModifier,
  addTrack,
  applyOperation,
  moveModifier,
  type ProjectDoc,
  removeModifier,
  removeTrack,
  reorderTracks,
  restoreMembers,
  setAudioClip,
  setClipGroup,
  setClipMeta,
  setModifierEnabled,
  setTrackMeta,
} from "../src/index.js";
import { editingDoc as doc } from "./fixtures.js";
import { describeOperation, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;

const tracksOf = (d: ProjectDoc) => d.tracks as (Obj & { clips: Obj[] })[];
const trackIn = (d: ProjectDoc, id: string) => tracksOf(d).find((t) => t.id === id) as Obj;
const clipIn = (d: ProjectDoc, id: string): Obj => {
  for (const t of tracksOf(d)) {
    const c = t.clips.find((x) => x.id === id);
    if (c) return c;
  }
  throw new Error(`no clip ${id}`);
};
const modsOf = (d: ProjectDoc, id: string) => clipIn(d, id).modifiers as Obj[] | undefined;

/** The fixture with one change to clip `id`. */
const withClip = (id: string, change: (c: Obj) => void) => (): ProjectDoc => {
  const d = doc();
  change(clipIn(d, id));
  return d;
};

describeOperation(setClipMeta, {
  applies: [
    {
      name: "names a clip (a new member goes last)",
      doc,
      payload: { clip: "c2", name: "Logo" },
      check: (after) => expect(Object.keys(clipIn(after, "c2")).at(-1)).toBe("name"),
    },
    {
      name: "renames a clip in place",
      doc,
      payload: { clip: "c1", name: "Opening" },
      check: (after, before) =>
        expect(Object.keys(clipIn(after, "c1"))).toEqual(Object.keys(clipIn(before, "c1"))),
    },
    {
      name: "null takes the name and the label out",
      doc,
      payload: { clip: "c1", name: null, label: null },
      check: (after) => {
        expect(clipIn(after, "c1")).not.toHaveProperty("name");
        expect(clipIn(after, "c1")).not.toHaveProperty("label");
      },
    },
    {
      name: "a colour label",
      doc,
      payload: { clip: "s1", label: "blue" },
      check: (after) => expect(clipIn(after, "s1").label).toBe("blue"),
    },
    {
      name: "disables a clip",
      doc,
      payload: { clip: "c1", enabled: false },
      check: (after) => expect(clipIn(after, "c1").enabled).toBe(false),
    },
    {
      name: "enabling takes the member out (absent means enabled)",
      doc: withClip("c1", (c) => {
        c.enabled = false;
      }),
      payload: { clip: "c1", enabled: true },
      check: (after) => expect(clipIn(after, "c1")).not.toHaveProperty("enabled"),
    },
  ],
  refuses: [
    { name: "nothing to change", doc, payload: { clip: "c1" }, problem: /name, label or enabled/ },
    { name: "an unknown clip", doc, payload: { clip: "zz", name: "x" }, problem: /clip "zz"/ },
    {
      name: "a label not in the list",
      doc,
      payload: { clip: "c1", label: "violet" },
      problem: /label/,
    },
    { name: "a name that isn't text", doc, payload: { clip: "c1", name: 3 }, problem: /name/ },
  ],
});

describeOperation(setAudioClip, {
  applies: [
    {
      name: "sets an audio clip's volume (a new member goes last)",
      doc,
      payload: { clip: "s1", volume: 0.5 },
      check: (after) => {
        expect(clipIn(after, "s1").volume).toBe(0.5);
        expect(Object.keys(clipIn(after, "s1")).at(-1)).toBe("volume");
      },
    },
    {
      name: "null takes the volume out (absent means full)",
      doc: withClip("s1", (c) => {
        c.volume = 1.5;
      }),
      payload: { clip: "s1", volume: null },
      check: (after) => expect(clipIn(after, "s1")).not.toHaveProperty("volume"),
    },
    {
      name: "points the clip at another audio asset, in place",
      doc: () => {
        const d = doc();
        (d.assets as Obj[]).push({ id: "snd2", type: "audio", path: "b.wav" });
        return d;
      },
      payload: { clip: "s1", asset: "snd2" },
      check: (after, before) => {
        expect(clipIn(after, "s1").asset).toBe("snd2");
        expect(Object.keys(clipIn(after, "s1"))).toEqual(Object.keys(clipIn(before, "s1")));
      },
    },
  ],
  refuses: [
    { name: "nothing to change", doc, payload: { clip: "s1" }, problem: /volume or asset/ },
    { name: "an unknown clip", doc, payload: { clip: "zz", volume: 1 }, problem: /clip "zz"/ },
    {
      name: "a visual clip",
      doc,
      payload: { clip: "c1", volume: 1 },
      problem: /not an audio clip/,
    },
    { name: "a volume past 2", doc, payload: { clip: "s1", volume: 3 }, problem: /volume/ },
    {
      name: "an asset that isn't audio",
      doc,
      payload: { clip: "s1", asset: "pic" },
      problem: /audio asset/,
    },
    {
      name: "an asset the project doesn't have",
      doc,
      payload: { clip: "s1", asset: "nope" },
      problem: /nope/,
    },
  ],
});

describeOperation(setClipGroup, {
  applies: [
    {
      name: "groups two clips",
      doc,
      payload: { clips: ["c1", "s1"], group: "g1" },
      check: (after) => {
        expect(clipIn(after, "c1").group).toBe("g1");
        expect(clipIn(after, "s1").group).toBe("g1");
      },
    },
    {
      name: "null takes the clips out of their group",
      doc: () => {
        const d = doc();
        clipIn(d, "c1").group = "g1";
        clipIn(d, "c2").group = "g1";
        return d;
      },
      payload: { clips: ["c1", "c2"], group: null },
      check: (after) => expect(clipIn(after, "c2")).not.toHaveProperty("group"),
    },
  ],
  refuses: [
    { name: "no clips", doc, payload: { clips: [], group: "g" }, problem: /at least one clip/ },
    {
      name: "a clip named twice",
      doc,
      payload: { clips: ["c1", "c1"], group: "g" },
      problem: /twice/,
    },
    { name: "an unknown clip", doc, payload: { clips: ["c1", "zz"], group: "g" }, problem: /zz/ },
    { name: "an empty group id", doc, payload: { clips: ["c1"], group: "" }, problem: /group/ },
  ],
});

describeOperation(addTrack, {
  applies: [
    {
      name: "a visual track on top, with a new id and no clips",
      doc,
      payload: { track: { name: "New", kind: "visual" } },
      check: (after) => {
        const t = tracksOf(after).at(-1);
        expect(t).toEqual({ id: "t_1", name: "New", kind: "visual", clips: [] });
      },
    },
    {
      name: "an audio track at the bottom",
      doc,
      payload: { track: { id: "a9", name: "Voice", kind: "audio", clips: [] }, index: 0 },
      check: (after) => expect(tracksOf(after)[0]?.id).toBe("a9"),
    },
    {
      name: "a track with its clips (removeTrack's undo)",
      doc,
      payload: {
        track: {
          id: "t9",
          name: "More",
          kind: "visual",
          clips: [{ id: "c9", component: "Box", from: 0, duration: 5, props: {} }],
        },
      },
    },
  ],
  refuses: [
    {
      name: "a kind that isn't visual or audio",
      doc,
      payload: { track: { name: "X", kind: "video" } },
      problem: /visual or audio/,
    },
    {
      name: "a track without a name",
      doc,
      payload: { track: { kind: "visual" } },
      problem: /name/,
    },
    {
      name: "an id in use",
      doc,
      payload: { track: { id: "c1", name: "X", kind: "visual" } },
      problem: /"c1" is already used/,
    },
    {
      name: "a flag of the other kind",
      doc,
      payload: { track: { name: "X", kind: "visual", muted: true } },
      problem: /Only an audio track can be muted/,
    },
    {
      name: "an index past the end",
      doc,
      payload: { track: { name: "X", kind: "visual" }, index: 4 },
      problem: /index 4/,
    },
  ],
});

describeOperation(removeTrack, {
  applies: [
    {
      name: "a track with clips",
      doc,
      payload: { track: "t1" },
      check: (after) => expect(tracksOf(after).map((t) => t.id)).toEqual(["t2", "a3"]),
    },
    { name: "an audio track", doc, payload: { track: "a3" } },
  ],
  refuses: [
    { name: "an unknown track", doc, payload: { track: "zz" }, problem: /track "zz"/ },
    { name: "a locked track", doc, payload: { track: "t2" }, problem: /locked/ },
  ],
});

describeOperation(reorderTracks, {
  applies: [
    {
      name: "a new layer order",
      doc,
      payload: { order: ["a3", "t1", "t2"] },
      check: (after) => expect(tracksOf(after).map((t) => t.id)).toEqual(["a3", "t1", "t2"]),
    },
  ],
  refuses: [
    {
      name: "a track left out",
      doc,
      payload: { order: ["a3", "t1"] },
      problem: /every track once/,
    },
    {
      name: "a track twice",
      doc,
      payload: { order: ["a3", "t1", "t1"] },
      problem: /every track once/,
    },
    {
      name: "an unknown track",
      doc,
      payload: { order: ["a3", "t1", "zz"] },
      problem: /every track once/,
    },
  ],
});

describeOperation(setTrackMeta, {
  applies: [
    {
      name: "locks a track",
      doc,
      payload: { track: "t1", locked: true },
      check: (after) => expect(trackIn(after, "t1").locked).toBe(true),
    },
    {
      name: "unlocks a locked track (the flag goes: absent means unlocked)",
      doc,
      payload: { track: "t2", locked: false },
      check: (after) => expect(trackIn(after, "t2")).not.toHaveProperty("locked"),
    },
    {
      name: "renames a locked track",
      doc,
      payload: { track: "t2", name: "Background" },
      check: (after) => expect(trackIn(after, "t2").name).toBe("Background"),
    },
    { name: "hides a visual track", doc, payload: { track: "t1", hidden: true } },
    { name: "mutes an audio track", doc, payload: { track: "a3", muted: true } },
  ],
  refuses: [
    {
      name: "hiding an audio track",
      doc,
      payload: { track: "a3", hidden: true },
      problem: /Only a visual track can be hidden/,
    },
    {
      name: "muting a visual track",
      doc,
      payload: { track: "t1", muted: true },
      problem: /Only an audio track can be muted/,
    },
    {
      name: "nothing to change",
      doc,
      payload: { track: "t1" },
      problem: /name, locked, hidden or muted/,
    },
    { name: "an unknown track", doc, payload: { track: "zz", locked: true }, problem: /"zz"/ },
    { name: "a name that isn't text", doc, payload: { track: "t1", name: 1 }, problem: /name/ },
  ],
});

describeOperation(addModifier, {
  applies: [
    {
      name: "the first modifier of a clip, with a new id and empty props",
      doc,
      payload: { clip: "c1", modifier: { type: "Shadow" } },
      check: (after) => {
        expect(modsOf(after, "c1")).toEqual([{ id: "m_1", type: "Shadow", props: {} }]);
        expect(Object.keys(clipIn(after, "c1")).at(-1)).toBe("modifiers");
      },
    },
    {
      name: "a modifier at a place, with props",
      doc,
      payload: { clip: "c2", modifier: { type: "Blur", props: { radius: 3 } }, index: 0 },
      check: (after) => expect(modsOf(after, "c2")?.map((m) => m.id)).toEqual(["m_1", "m1", "m2"]),
    },
    {
      name: "a modifier with keys (new key ids)",
      doc,
      payload: {
        clip: "c2",
        modifier: {
          type: "Blur",
          props: {
            radius: {
              keyframes: [
                { frame: 60, value: 1 },
                { frame: 70, value: 5 },
              ],
            },
          },
        },
      },
      check: (after) => {
        const m = modsOf(after, "c2")?.at(-1) as { props: { radius: { keyframes: Obj[] } } };
        expect(m.props.radius.keyframes.map((k) => k.id)).toEqual(["k_2", "k_3"]);
      },
    },
    {
      name: "to a clip with an empty modifiers list",
      doc: withClip("c1", (c) => {
        c.modifiers = [];
      }),
      payload: { clip: "c1", modifier: { type: "Blur" } },
    },
  ],
  refuses: [
    {
      name: "a type Kinetic doesn't know",
      doc,
      payload: { clip: "c1", modifier: { type: "Glow" } },
      problem: /modifier "Glow"/,
    },
    {
      name: "an audio clip",
      doc,
      payload: { clip: "s1", modifier: { type: "Blur" } },
      problem: /audio clip/,
    },
    {
      name: "a prop value the modifier refuses",
      doc,
      payload: { clip: "c1", modifier: { type: "Blur", props: { radius: -1 } } },
      problem: /radius/,
    },
    {
      name: "an id in use",
      doc,
      payload: { clip: "c1", modifier: { id: "m1", type: "Blur" } },
      problem: /"m1" is already used/,
    },
    {
      name: "an index past the end",
      doc,
      payload: { clip: "c2", modifier: { type: "Blur" }, index: 3 },
      problem: /index 3/,
    },
    {
      name: "an unknown clip",
      doc,
      payload: { clip: "zz", modifier: { type: "Blur" } },
      problem: /clip "zz"/,
    },
  ],
});

describeOperation(removeModifier, {
  applies: [
    {
      name: "one of two",
      doc,
      payload: { clip: "c2", modifier: "m1" },
      check: (after) => expect(modsOf(after, "c2")?.map((m) => m.id)).toEqual(["m2"]),
    },
    {
      name: "the last one (the list goes too)",
      doc: withClip("c2", (c) => {
        c.modifiers = [(c.modifiers as Obj[])[0]];
      }),
      payload: { clip: "c2", modifier: "m1" },
      check: (after) => expect(clipIn(after, "c2")).not.toHaveProperty("modifiers"),
    },
    {
      name: "the last one, from a list in the middle of the clip",
      doc: withClip("c1", (c) => {
        const { id, ...rest } = c;
        for (const k of Object.keys(c)) delete c[k];
        Object.assign(c, { id, modifiers: [{ id: "m7", type: "Blur", props: {} }], ...rest });
      }),
      payload: { clip: "c1", modifier: "m7" },
    },
  ],
  refuses: [
    {
      name: "an unknown modifier",
      doc,
      payload: { clip: "c2", modifier: "zz" },
      problem: /no modifier "zz"/,
    },
    { name: "an unknown clip", doc, payload: { clip: "zz", modifier: "m1" }, problem: /"zz"/ },
  ],
});

describeOperation(moveModifier, {
  applies: [
    {
      name: "later in the list",
      doc,
      payload: { clip: "c2", modifier: "m1", index: 1 },
      check: (after) => expect(modsOf(after, "c2")?.map((m) => m.id)).toEqual(["m2", "m1"]),
    },
    {
      name: "earlier in the list",
      doc,
      payload: { clip: "c2", modifier: "m2", index: 0 },
    },
  ],
  refuses: [
    {
      name: "an index past the end",
      doc,
      payload: { clip: "c2", modifier: "m1", index: 2 },
      problem: /index 2/,
    },
    {
      name: "an unknown modifier",
      doc,
      payload: { clip: "c2", modifier: "zz", index: 0 },
      problem: /no modifier "zz"/,
    },
  ],
});

describeOperation(setModifierEnabled, {
  applies: [
    {
      name: "turns a modifier off",
      doc,
      payload: { clip: "c2", modifier: "m1", enabled: false },
      check: (after) => expect(modsOf(after, "c2")?.[0]?.enabled).toBe(false),
    },
    {
      name: "turns one on (the flag goes: absent means on)",
      doc,
      payload: { clip: "c2", modifier: "m2", enabled: true },
      check: (after) => expect(modsOf(after, "c2")?.[1]).not.toHaveProperty("enabled"),
    },
  ],
  refuses: [
    {
      name: "an unknown modifier",
      doc,
      payload: { clip: "c2", modifier: "zz", enabled: false },
      problem: /no modifier "zz"/,
    },
    {
      name: "enabled that isn't true or false",
      doc,
      payload: { clip: "c2", modifier: "m1", enabled: "no" },
      problem: /enabled/,
    },
  ],
});

describeOperation(restoreMembers, {
  applies: [
    {
      name: "puts a clip's name back at its place",
      doc: withClip("c1", (c) => {
        delete c.name;
      }),
      payload: {
        restore: [
          { target: { clip: "c1" }, members: [{ name: "name", value: "Intro", index: 1 }] },
        ],
      },
      check: (after) => expect(Object.keys(clipIn(after, "c1"))[1]).toBe("name"),
    },
    {
      name: "takes members of several objects out",
      doc,
      payload: {
        restore: [
          { target: { clip: "c1" }, members: [{ name: "label", index: 0 }] },
          { target: { track: "t1" }, members: [{ name: "name", value: "Top", index: 1 }] },
          { target: { clip: "c2", modifier: "m2" }, members: [{ name: "enabled", index: 0 }] },
          { target: "settings", members: [{ name: "fps", value: 60, index: 2 }] },
          { target: "project", members: [{ name: "checks", index: 0 }] },
        ],
      },
    },
    {
      name: "puts an asset's path back, also one the rule for a new path refuses (#206)",
      doc,
      payload: {
        restore: [
          {
            target: { asset: "pic" },
            members: [{ name: "path", value: "/home/me/p.png", index: 1 }],
          },
        ],
      },
      check: (after) =>
        expect((after.assets as Obj[])[1]).toEqual({
          id: "pic",
          path: "/home/me/p.png",
          type: "image",
        }),
    },
  ],
  refuses: [
    {
      name: "an unknown asset",
      doc,
      payload: {
        restore: [{ target: { asset: "zz" }, members: [{ name: "path", value: "z", index: 2 }] }],
      },
      problem: /asset "zz"/,
    },
    {
      name: "a member the target doesn't take",
      doc,
      payload: {
        restore: [{ target: { clip: "c1" }, members: [{ name: "props", value: {}, index: 0 }] }],
      },
      problem: /"props" can't be restored/,
    },
    {
      name: "an unknown clip",
      doc,
      payload: { restore: [{ target: { clip: "zz" }, members: [{ name: "name", index: 0 }] }] },
      problem: /clip "zz"/,
    },
    {
      name: "an index past the end",
      doc,
      payload: {
        restore: [{ target: { clip: "c1" }, members: [{ name: "group", value: "g", index: 9 }] }],
      },
      problem: /index 9/,
    },
    {
      name: "a value that breaks the format",
      doc,
      payload: {
        restore: [{ target: "settings", members: [{ name: "fps", value: 0, index: 2 }] }],
      },
      problem: /fps/,
    },
  ],
});

describe("track flags and locks (Task 16 review)", () => {
  it("setTrackMeta takes hidden: false on an audio track and muted: false on a visual one", () => {
    const ctx = testContext();
    for (const payload of [
      { track: "a3", hidden: false },
      { track: "t1", muted: false },
    ])
      expect(applyOperation(doc(), { type: "setTrackMeta", payload }, ctx)).not.toHaveProperty(
        "problem",
      );
  });

  it("takes a stray hidden flag off an audio track: its undo gives back what the file held (#259)", () => {
    const d = doc();
    trackIn(d, "a3").hidden = true;
    const r = applyOperation(
      d,
      { type: "setTrackMeta", payload: { track: "a3", hidden: false } },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(trackIn(r.doc, "a3").hidden).toBeUndefined();
  });

  it("addTrack takes a new locked track without clips, and its undo removes it", () => {
    const track = { name: "Locked new", kind: "visual", locked: true };
    const r = applyOperation(doc(), { type: "addTrack", payload: { track } }, testContext());
    if ("problem" in r) throw new Error(r.problem);
    const u = applyOperation(r.doc, r.inverse, testContext());
    if ("problem" in u) throw new Error(u.problem);
    expect(u.doc).toEqual(doc());
  });

  it("addTrack refuses a new locked track with clips, with a plain reason (its undo would change them)", () => {
    const track = {
      name: "Locked new",
      kind: "visual",
      locked: true,
      clips: [{ id: "q1", component: "Box", from: 0, duration: 5, props: {} }],
    };
    const r = applyOperation(doc(), { type: "addTrack", payload: { track } }, testContext());
    expect(r).toMatchObject({
      problem: "A new track can't be locked with clips on it. Add it unlocked, then lock it.",
    });
  });
});
