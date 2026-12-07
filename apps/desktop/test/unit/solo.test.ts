/**
 * Solo (#55): the Preview's view of soloed tracks (`shared/solo.ts`), the Timeline headers'
 * reading of it, and its project-local setting. Solo never touches the document: an export reads
 * project.json, so it never has it.
 */
import { describe, expect, it } from "vitest";
import { coreSetting, TIMELINE_SOLO_ID } from "../../src/shared/settings/core.js";
import { silencedBy, soloedTracks, soloView, trackShown } from "../../src/shared/solo.js";
import { deepFreeze } from "./helpers/deep-freeze.js";

const doc = () =>
  deepFreeze({
    tracks: [
      { id: "v1", kind: "visual", clips: [] },
      { id: "v2", kind: "visual", clips: [] },
      { id: "v3", kind: "visual", hidden: true, clips: [] },
      { id: "a1", kind: "audio", clips: [] },
      { id: "a2", kind: "audio", clips: [] },
    ],
  });
const flags = (d: unknown) =>
  (d as { tracks: { id: string; hidden?: boolean; muted?: boolean }[] }).tracks.map((t) =>
    [t.id, t.hidden === true, t.muted === true].join(":"),
  );

describe("soloView", () => {
  it("is the same document with nothing soloed, or only ids no track has", () => {
    const d = doc();
    expect(soloView(d, [])).toBe(d);
    expect(soloView(d, ["gone"])).toBe(d);
  });
  it("hides the other tracks of a soloed track's kind, and leaves the other kind", () => {
    const d = doc();
    const v = soloView(d, ["v1"]);
    expect(flags(v)).toEqual([
      "v1:false:false",
      "v2:true:false",
      "v3:true:false",
      "a1:false:false",
      "a2:false:false",
    ]);
    // the document given is never changed (it is frozen)
    expect(flags(d)[1]).toBe("v2:false:false");
  });
  it("mutes the other audio tracks while one is soloed; both kinds solo on their own", () => {
    expect(flags(soloView(doc(), ["a2", "v2"]))).toEqual([
      "v1:true:false",
      "v2:false:false",
      "v3:true:false",
      "a1:false:true",
      "a2:false:false",
    ]);
  });
  it("keeps a soloed track that is hidden hidden", () => {
    expect(flags(soloView(doc(), ["v3"])).slice(0, 3)).toEqual([
      "v1:true:false",
      "v2:true:false",
      "v3:true:false",
    ]);
  });
});

describe("trackShown", () => {
  const all = doc().tracks;
  const shown = (solo: string[]) => all.filter((t) => trackShown(t, all, solo)).map((t) => t.id);
  it("is every track not hidden or muted with nothing soloed", () => {
    expect(shown([])).toEqual(["v1", "v2", "a1", "a2"]);
  });
  it("is the soloed tracks of a kind with a solo, and every track of the other kind", () => {
    expect(shown(["v2"])).toEqual(["v2", "a1", "a2"]);
    expect(shown(["v2", "a1"])).toEqual(["v2", "a1"]);
  });
  it("agrees with soloView: a track shows exactly when the view draws or plays it", () => {
    for (const solo of [[], ["v1"], ["a1"], ["v3"], ["v1", "a2"], ["gone"]]) {
      const view = soloView(doc(), solo) as {
        tracks: { id: string; hidden?: boolean; muted?: boolean }[];
      };
      const drawn = view.tracks.filter((t) => t.hidden !== true && t.muted !== true);
      expect(shown(solo)).toEqual(drawn.map((t) => t.id));
    }
  });
});

describe("soloedTracks", () => {
  const tracks = [
    { id: "v1", name: "Titles", kind: "visual" },
    { id: "v2", kind: "visual" },
    { id: "a1", name: "Music", kind: "audio" },
  ];
  it("is the soloed tracks that exist, in track order, each by its name (its id without one)", () => {
    expect(soloedTracks(tracks, ["a1", "gone", "v2"])).toEqual([
      { id: "v2", name: "v2" },
      { id: "a1", name: "Music" },
    ]);
    // a stale id alone solos nothing: no badge, nothing silenced
    expect(soloedTracks(tracks, ["gone"])).toEqual([]);
  });
});

describe("silencedBy", () => {
  const tracks = [
    { id: "v1", name: "Titles", kind: "visual" },
    { id: "v2", name: "Over", kind: "visual" },
    { id: "v3", name: "Back", kind: "visual" },
    { id: "a1", name: "Music", kind: "audio" },
  ];
  const by = (id: string, solo: string[], all: typeof tracks = tracks) =>
    silencedBy(all.find((t) => t.id === id) ?? {}, all, solo);
  it("names the soloed tracks of its kind that keep it out of the Preview", () => {
    expect(by("v2", ["v1"])).toEqual(["Titles"]);
    expect(by("v3", ["v1", "v2"])).toEqual(["Titles", "Over"]);
  });
  it("is empty for a soloed track, the other kind, or no solo", () => {
    expect(by("v1", ["v1"])).toEqual([]);
    expect(by("a1", ["v1"])).toEqual([]);
    expect(by("v2", [])).toEqual([]);
    expect(by("v2", ["gone"])).toEqual([]);
  });
  it("still names the solo when the only soloed track is hidden: the Preview then draws no visual track, and the reason is said (#55 minor 9)", () => {
    const hidden = tracks.map((t) => (t.id === "v1" ? { ...t, hidden: true } : t));
    expect(by("v2", ["v1"], hidden)).toEqual(["Titles"]);
    expect(trackShown(hidden[0] ?? {}, hidden, ["v1"])).toBe(false);
  });
});

describe("the solo setting", () => {
  const def = coreSetting(TIMELINE_SOLO_ID, "json");
  it("is project-local (never project.json, so never exported) and empty by default", () => {
    expect(def.scope).toBe("project-local");
    expect(def.default).toEqual([]);
  });
  it("takes a list of track ids and refuses anything else", () => {
    expect(def.schema.safeParse(["v1", "a2"]).success).toBe(true);
    expect(def.schema.safeParse([1]).success).toBe(false);
    expect(def.schema.safeParse("v1").success).toBe(false);
    expect(def.schema.safeParse([""]).success).toBe(false);
  });
});
