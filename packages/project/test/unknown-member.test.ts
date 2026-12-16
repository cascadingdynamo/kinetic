/** A member an operation doesn't have is refused in an agent's call, never dropped. */
import { describe, expect, it } from "vitest";
import {
  exampleProject,
  getOperation,
  publicOperationTypes,
  refusalLint,
  unknownMember,
} from "../src/index.js";

describe("unknownMember", () => {
  it.each(publicOperationTypes())("%s: takes its own members and no other", (type) => {
    const about = getOperation(type)?.about;
    const example = about?.example as Record<string, unknown>;
    const all = Object.fromEntries(Object.keys(about?.fields ?? {}).map((k) => [k, 1]));
    expect(unknownMember({ type, payload: example })).toBeNull();
    expect(unknownMember({ type, payload: all })).toBeNull();
    const r = unknownMember({ type, payload: { ...example, nonsense: 1 } });
    expect(r).toMatchObject({ code: `${type}.badPayload`, field: "nonsense" });
    for (const name of Object.keys(all)) expect(r?.message).toContain(name);
    if (r) expect(refusalLint(r, ["nonsense"])).toEqual({ hard: [], defaults: [] });
  });

  const modifier = { type: "Blur", props: { radius: 4 } };
  const clip = {
    component: "Rect",
    from: 0,
    duration: 5,
    props: { any: 1 },
    modifiers: [modifier],
  };
  const audio = { asset: "music", from: 0, duration: 5 };
  it.each<[string, string, object]>([
    ["clip.hidden", "addClip", { track: "t", clip: { ...clip, hidden: true } }],
    ["clip.props", "addClip", { track: "t", clip: { ...audio, props: {} } }],
    [
      "clip.modifiers.1.radius",
      "addClip",
      { track: "t", clip: { ...clip, modifiers: [modifier, { type: "Blur", radius: 4 }] } },
    ],
    ["track.position", "addTrack", { track: { name: "a", kind: "visual", position: 0 } }],
    [
      "track.clips.0.start",
      "addTrack",
      { track: { name: "a", kind: "audio", clips: [{ ...audio, start: 1 }] } },
    ],
    ["asset.name", "addAsset", { asset: { type: "image", path: "a.png", name: "a" } }],
    ["modifier.radius", "addModifier", { clip: "c", modifier: { type: "Blur", radius: 4 } }],
  ])("finds %s in what %s is given", (field, type, payload) => {
    const r = unknownMember({ type, payload });
    expect(r).toMatchObject({ code: `${type}.badPayload`, field });
    if (r)
      expect(refusalLint(r, [field.split(".")[0] as string])).toEqual({ hard: [], defaults: [] });
  });

  it("finds one named __proto__, and says an asset, not a asset", () => {
    const payload = JSON.parse('{ "asset": { "type": "image", "path": "a.png", "__proto__": 1 } }');
    const message = expect.stringContaining('no "__proto__" in an asset.');
    expect(unknownMember({ type: "addAsset", payload })).toMatchObject({ message });
  });

  it("takes every item of a project as it stands", () => {
    const { tracks, assets } = exampleProject() as {
      tracks: { clips: object[] }[];
      assets: object[];
    };
    expect(assets.length).toBeGreaterThan(0);
    for (const asset of assets)
      expect(unknownMember({ type: "addAsset", payload: { asset } })).toBeNull();
    for (const track of tracks) {
      expect(unknownMember({ type: "addTrack", payload: { track } })).toBeNull();
      for (const clip of track.clips)
        expect(unknownMember({ type: "addClip", payload: { track: "t", clip } })).toBeNull();
    }
  });

  it("leaves what isn't an object, and a setting's value, to the operation", () => {
    for (const payload of [null, "a", []])
      expect(unknownMember({ type: "addClip", payload })).toBeNull();
    expect(unknownMember({ type: "addClip", payload: { track: "t", clip: "a" } })).toBeNull();
    const payload = { id: "someone.ext.size", value: { clip: { any: 1 } } };
    expect(unknownMember({ type: "setProjectPref", payload })).toBeNull();
  });
});
