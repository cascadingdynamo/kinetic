/** What is unseen at the start, what a read takes out of it, and which writes meet the rest. */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  changedBetween,
  everyValue,
  exampleProject,
  type OperationCall,
  OWN,
  type ProjectDoc,
  type Touched,
  touchedValues,
  unseenConflicts,
  withoutShown,
} from "../src/index.js";
import { isShiftMarker } from "../src/touched.js";
import { testContext } from "./operation-kit.js";

const clip = (id: string, ...path: string[]): Touched => ({ clip: id, path });
const at = (...path: string[]): Touched => ({ path });
const doc = (o: object = {}): ProjectDoc =>
  ({
    schemaVersion: 3,
    settings: { width: 9, height: 9, fps: 30, durationFrames: "fit", background: "#000000" },
    assets: [{ id: "s", type: "image", path: "s.png" }],
    tracks: [
      {
        id: "t",
        name: "T",
        kind: "visual",
        clips: ["a", "b"].map((id, i) => ({
          id,
          component: "Text",
          from: i * 100,
          duration: 9,
          props: { size: 4 },
        })),
      },
      { id: "u", name: "U", kind: "visual", clips: [] },
    ],
    ...o,
  }) as unknown as ProjectDoc;

/** What a write of `calls` would replace for a chain that has been shown only `shown`. */
function meets(calls: OperationCall[], shown: Touched[] = [], from = doc()) {
  const done = applyBatch(from, calls, testContext());
  if ("problem" in done) throw new Error(done.problem);
  const planned = touchedValues(from, done.doc, Number.POSITIVE_INFINITY);
  return unseenConflicts(withoutShown(everyValue(from), shown), planned, from);
}
const set = (value: unknown, ...path: string[]): OperationCall => ({
  type: "setProp",
  payload: { clip: "a", path, value },
});

describe("a chain that has been shown nothing", () => {
  it.each([
    [set(5, "props", "size"), [{ clip: "a", path: ["props", "size"], now: 4 }]],
    // a new member: the one that was there may have been taken away
    [set(0.5, "transform", "opacity"), [{ clip: "a", path: ["transform"] }]],
    [{ type: "updateSettings", payload: { width: 10 } }, [{ path: ["settings", "width"], now: 9 }]],
    [
      { type: "setTrackMeta", payload: { track: "u", name: "V" } },
      [{ path: ["tracks", "u", "name"], now: "U" }],
    ],
    [
      { type: "setAssetPath", payload: { asset: "s", path: "n.png" } },
      [{ path: ["assets", "s", "path"], now: "s.png" }],
    ],
    [{ type: "reorderTracks", payload: { order: ["u", "t"] } }, [{ path: ["tracks", "#order"] }]],
  ])("has seen no value of what is there: %j", (call, conflicts) => {
    expect(meets([call as OperationCall])).toEqual(conflicts);
  });

  it("may add what is new", () => {
    const add: OperationCall[] = [
      { type: "addTrack", payload: { track: { id: "n", name: "N", kind: "visual", clips: [] } } },
      { type: "addAsset", payload: { asset: { id: "n2", type: "image", path: "n.png" } } },
      {
        type: "addClip",
        payload: {
          track: "u",
          clip: { id: "n3", component: "Text", from: 0, duration: 5, props: {} },
        },
      },
    ];
    expect(meets(add)).toEqual([]);
  });

  it("covers every value there is: a change of any one of them meets it", () => {
    const from = exampleProject() as unknown as ProjectDoc;
    const unseen = everyValue(from);
    const left: [Record<string, unknown>, string][] = [];
    const walk = (o: unknown) => {
      if (typeof o !== "object" || o === null) return;
      for (const [k, v] of Object.entries(o)) {
        if (!Array.isArray(o) && k !== "id" && k !== "schemaVersion" && typeof v !== "object")
          left.push([o as Record<string, unknown>, k]);
        walk(v);
      }
    };
    const now = structuredClone(from);
    walk(now);
    expect(left.length).toBeGreaterThan(40);
    for (const [o, k] of left) {
      const was = o[k];
      o[k] = typeof was === "number" ? was + 1 : typeof was === "boolean" ? !was : `${was}x`;
      const changed = touchedValues(from, now, Number.POSITIVE_INFINITY);
      expect(changed.length, k).toBeGreaterThan(0);
      expect(unseenConflicts(unseen, changed, from).length, k).toBeGreaterThan(0);
      o[k] = was;
    }
  });
});

describe("withoutShown", () => {
  it("takes out what was shown and nothing beside it", () => {
    const unseen = [clip("a", "props", "size"), clip("a", "from"), clip("b", "from"), at("prefs")];
    expect(withoutShown(unseen, [clip("a", "props", "size")])).toEqual(unseen.slice(1));
    expect(withoutShown(unseen, [clip("a")])).toEqual(unseen.slice(2));
    expect(withoutShown(unseen, [])).toEqual(unseen);
    // a key inside isn't the whole value
    expect(withoutShown(unseen, [clip("a", "props", "size", "keyframes", "k")])).toEqual(unseen);
  });

  it("leaves the rest of a whole item once a part was shown, and that there may be more", () => {
    const part = [clip("a", "#place"), clip("a", "from"), clip("a", "duration")];
    expect(meets([{ type: "moveClip", payload: { clip: "a", from: 20 } }], part)).toEqual([]);
    // its component is unseen too, which says what the prop is
    expect(meets([set(5, "props", "size")], part)).toEqual([
      expect.objectContaining({ path: ["component"] }),
      expect.objectContaining({ path: ["props", "size"] }),
    ]);
    expect(meets([{ type: "removeClip", payload: { clip: "a" } }], part).length).toBeGreaterThan(0);
    expect(meets([{ type: "removeClip", payload: { clip: "a" } }], [clip("a")])).toEqual([]);
  });

  it("a whole item isn't shown by its known members alone", () => {
    const gone: OperationCall = { type: "removeClip", payload: { clip: "a" } };
    const members = withoutShown([clip("a")], [clip("a", "from")]).filter(
      (t) => "path" in t && t.path[0] !== "#rest",
    );
    expect(members.length).toBeGreaterThan(5);
    expect(meets([gone], [clip("a", "from"), ...members])).toEqual([
      expect.objectContaining({ clip: "a", path: [] }),
    ]);
  });

  it("a whole-clip move is told by the clip's start, and by nothing else of it", () => {
    const call: OperationCall = { type: "moveClip", payload: { clip: "a", from: 20 } };
    const done = applyBatch(doc(), [call], testContext());
    if ("problem" in done) throw new Error(done.problem);
    const moved = (changedBetween(doc(), done.doc) ?? []).filter(isShiftMarker);
    expect(moved).toHaveLength(1);
    expect(withoutShown(moved, [clip("a", "props"), clip("a", "name")])).toEqual(moved);
    expect(withoutShown(moved, [clip("a", "from")])).toEqual([]);
  });

  it("OWN is all of a track or the project but its separate lists", () => {
    const gone: OperationCall = { type: "removeTrack", payload: { track: "t" } };
    const track = at("tracks", "t", OWN);
    expect(
      withoutShown([at("tracks", "t", "name"), at("tracks", "t", "clips", "#order")], [track]),
    ).toEqual([at("tracks", "t", "clips", "#order")]);
    expect(withoutShown([at("tracks", "u", "name")], [track])).toHaveLength(1);
    expect(
      withoutShown([at("prefs"), at("tracks", "t", "name"), at("assets", "s")], [at(OWN)]),
    ).toEqual([at("tracks", "t", "name"), at("assets", "s")]);
    const order = at("tracks", "t", "clips", "#order");
    expect(meets([gone], [track, order, clip("a")]).every((c) => c.clip === "b")).toBe(true);
    expect(meets([gone], [track, order, clip("a")]).length).toBeGreaterThan(0);
  });

  it("a clip's place tells that it came to a track or left it", () => {
    const came = [at("tracks", "t", "clips", "a")];
    expect(withoutShown(came, [clip("a", "#place")])).toEqual([]);
    expect(withoutShown(came, [clip("a", "from")])).toEqual(came);
    expect(withoutShown(came, [clip("b")])).toEqual(came);
  });
});

describe("markers", () => {
  const goal = { id: "mk_goal", name: "Goal", frame: 212 };
  const hit = { id: "mk_hit", frame: 90 };
  const marked = (...markers: object[]) => doc({ markers });
  const mk = (id: string, ...path: string[]) => at("markers", id, ...path);
  const to = (marker: string, frame: number): OperationCall => ({
    type: "moveMarker",
    payload: { marker, frame },
  });
  const name: OperationCall = { type: "setMarkerName", payload: { marker: "mk_goal", name: "G" } };
  const remove: OperationCall = { type: "removeMarker", payload: { marker: "mk_goal" } };
  const addOne: OperationCall = { type: "addMarker", payload: { marker: { frame: 5 } } };

  it("are unseen one by one, and each part is shown for itself", () => {
    const from = marked(goal, hit);
    expect(meets([to("mk_goal", 3)], [], from)).toEqual([
      { path: ["markers", "mk_goal", "frame"], now: 212 },
    ]);
    expect(meets([to("mk_goal", 3)], [mk("mk_goal", "frame")], from)).toEqual([]);
    expect(meets([to("mk_goal", 3)], [mk("mk_hit")], from)).toHaveLength(1);
    expect(meets([name], [mk("mk_goal", "frame")], from)).toHaveLength(1);
    expect(meets([remove], [mk("mk_goal", "frame"), mk("mk_goal", "name")], from)).toHaveLength(1);
    expect(meets([remove], [mk("mk_goal")], from)).toEqual([]);
  });

  it("hold back no new marker, and no edit of something else", () => {
    for (const from of [doc(), marked(), marked(goal, hit)])
      expect(meets([addOne], [], from)).toEqual([]);
    expect(meets([set(5, "props", "size")], [clip("a")], marked(goal))).toEqual([]);
  });

  it("aren't shown with the project's own values, but a list that comes or goes empty is", () => {
    expect(withoutShown([mk("mk_goal"), at("markers")], [at(OWN)])).toEqual([mk("mk_goal")]);
    expect(changedBetween(doc(), marked())).toEqual([at("markers")]);
  });

  it("have no order that counts as changed", () => {
    expect(changedBetween(marked(goal, hit), marked(hit, goal))).toEqual([]);
    expect(changedBetween(marked(goal, hit), marked({ ...hit, frame: 91 }, goal))).toEqual([
      mk("mk_hit", "frame"),
    ]);
  });
});

describe("changedBetween", () => {
  it("has no limit, and no order of names", () => {
    const many = (text: string) =>
      doc({
        tracks: [
          {
            id: "t",
            name: "T",
            kind: "visual",
            clips: Array.from({ length: 400 }, (_, i) => ({ id: `c${i}`, props: { text } })),
          },
        ],
      });
    expect(changedBetween(many("x"), many("y"))).toHaveLength(400);
    const named = (prefs: object) => doc({ prefs });
    expect(changedBetween(named({ "a.b": 1, "a.c": 2 }), named({ "a.c": 2, "a.b": 1 }))).toEqual(
      [],
    );
  });

  it("is null where two items share an id, or a list is missing", () => {
    const t = { id: "t", name: "T", kind: "visual", clips: [{ id: "a" }, { id: "a" }] };
    for (const bad of [
      doc({ tracks: [t] }),
      doc({ tracks: "no" }),
      doc({ tracks: [{ id: "t" }] }),
      doc({ markers: [{ id: "m" }, { id: "m" }] }),
      doc({ markers: "no" }),
    ]) {
      expect(changedBetween(doc(), bad)).toBeNull();
      expect(changedBetween(bad, doc())).toBeNull();
    }
  });
});
