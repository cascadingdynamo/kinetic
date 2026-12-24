import { BUILTIN_MODIFIERS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { parseProjectText, serializeProject, validateProject } from "../src/index.js";
import { minimal, registry } from "./fixtures.js";

function load(text: string) {
  const parsed = parseProjectText(text);
  if (!("json" in parsed)) throw new Error("parse failed");
  const r = validateProject(parsed.json, registry, BUILTIN_MODIFIERS);
  if (!r.project) throw new Error("validate failed");
  return r.project;
}

describe("serializeProject", () => {
  const messy = {
    tracks: [
      {
        clips: [
          {
            transform: {
              y: 1,
              x: { keyframes: [{ easing: "linear", value: 0, frame: 0, id: "k1" }] },
            },
            props: { size: 5, label: "hi", fill: "#ffffff" },
            duration: 10,
            from: 0,
            component: "Box",
            id: "c1",
          },
        ],
        kind: "visual",
        name: "Main",
        id: "t1",
      },
    ],
    assets: [{ path: "a.png", type: "image", id: "a" }],
    settings: { background: "#000000", durationFrames: 100, fps: 30, height: 10, width: 10 },
    schemaVersion: 3,
  };

  it("orders keys, indents and ends with a newline", () => {
    const out = serializeProject(load(JSON.stringify(messy)));
    expect(out.endsWith("}\n")).toBe(true);
    const o = JSON.parse(out);
    expect(Object.keys(o)).toEqual(["schemaVersion", "settings", "assets", "tracks"]);
    expect(Object.keys(o.settings)).toEqual([
      "width",
      "height",
      "fps",
      "durationFrames",
      "background",
    ]);
    expect(Object.keys(o.assets[0])).toEqual(["id", "type", "path"]);
    expect(Object.keys(o.tracks[0])).toEqual(["id", "name", "kind", "clips"]);
    const c = o.tracks[0].clips[0];
    expect(Object.keys(c)).toEqual(["id", "component", "from", "duration", "props", "transform"]);
    expect(Object.keys(c.props)).toEqual(["fill", "label", "size"]);
    expect(Object.keys(c.transform)).toEqual(["x", "y"]);
    expect(Object.keys(c.transform.x.keyframes[0])).toEqual(["id", "frame", "value", "easing"]);
    expect(out).toContain('\n  "schemaVersion": 3,\n');
  });

  it("orders audio clip keys and puts unknown keys last", () => {
    const j = minimal();
    j.assets = [{ id: "s", type: "audio", path: "a.mp3" }];
    (j.tracks as unknown[]).push({
      id: "t2",
      name: "A",
      kind: "audio",
      clips: [{ zeta: 1, volume: 1, duration: 5, from: 0, asset: "s", id: "a1", alpha: 2 }],
    });
    const o = JSON.parse(serializeProject(load(JSON.stringify(j))));
    expect(Object.keys(o.tracks[1].clips[0])).toEqual([
      "id",
      "asset",
      "from",
      "duration",
      "volume",
      "alpha",
      "zeta",
    ]);
  });

  it("writes prefs after tracks, keys sorted", () => {
    const j = { prefs: { "acme.z.z": { b: 1, a: 2 }, "acme.a.a": true }, ...minimal() };
    const out = serializeProject(load(JSON.stringify(j)));
    const o = JSON.parse(out);
    expect(Object.keys(o)).toEqual(["schemaVersion", "settings", "assets", "tracks", "prefs"]);
    expect(Object.keys(o.prefs)).toEqual(["acme.a.a", "acme.z.z"]);
    expect(Object.keys(o.prefs["acme.z.z"])).toEqual(["a", "b"]);
  });

  it("writes markers between tracks and prefs, each one's keys in order", () => {
    const j = {
      prefs: { "acme.a.a": true },
      markers: [{ note: 1, frame: 3, name: "Goal", id: "mk_1" }],
      ...minimal(),
    };
    const o = JSON.parse(serializeProject(load(JSON.stringify(j))));
    expect(Object.keys(o).slice(-3)).toEqual(["tracks", "markers", "prefs"]);
    expect(Object.keys(o.markers[0])).toEqual(["id", "name", "frame", "note"]);
  });

  it("keeps an own __proto__ key in prefs", () => {
    const text = JSON.stringify(minimal()).replace(
      /}$/,
      ',"prefs":{"__proto__":{"a":1},"acme.a.b":2}}',
    );
    const o = JSON.parse(serializeProject(load(text)));
    expect(Object.keys(o.prefs)).toEqual(["__proto__", "acme.a.b"]);
    expect(Object.hasOwn(o.prefs, "__proto__")).toBe(true);
  });

  it("round-trips byte-identically", () => {
    const once = serializeProject(load(JSON.stringify(messy)));
    expect(serializeProject(load(once))).toBe(once);
  });
});
