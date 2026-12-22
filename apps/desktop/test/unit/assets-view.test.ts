/** What the Assets panel lists (`panels/assets/assets-view.ts`). */
import type { Problem } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import {
  assetLabel,
  assetRows,
  matching,
  placeable,
  rowForKey,
  rowsInView,
} from "../../src/ui/panels/assets/assets-view.js";

const picture = (id: string, asset: string) => ({
  id,
  component: "Image",
  from: 0,
  duration: 10,
  props: { asset, w: 10, h: 10 },
});
const doc = {
  schemaVersion: 3,
  settings: { width: 100, height: 200, fps: 30, durationFrames: "fit", background: "#000000" },
  assets: [
    { id: "pic", type: "image", path: "assets/images/Photo.png" },
    { id: "song", type: "audio", path: "assets/audio/song.wav" },
    { id: "font", type: "font", path: "assets/fonts/f.ttf" },
    { id: "copy", type: "image", path: "old/Photo.png" },
  ],
  tracks: [
    { id: "v", name: "V", kind: "visual", clips: [picture("a", "pic"), picture("b", "pic")] },
  ],
};
const problem = (code: string, index: number): Problem =>
  ({ severity: "error", code, message: "x", path: ["assets", index, "path"] }) as Problem;
const rows = (over: Partial<Parameters<typeof assetRows>[0]> = {}) =>
  assetRows({ doc, components: null, problems: [], workerProblems: [], awaited: [], ...over });

describe("the Assets panel's rows", () => {
  it("lists every asset by its file's name, its kind and the clips using it", () => {
    expect(rows().map((r) => [r.id, r.kind, r.name, r.uses, r.file])).toEqual([
      ["pic", "image", "Photo.png", 2, "ok"],
      ["song", "audio", "song.wav", 0, "ok"],
      ["font", "font", "f.ttf", 0, "ok"],
      ["copy", "image", "Photo.png", 0, "ok"],
    ]);
  });

  it("says all of it in words, two files of one name by their paths", () => {
    expect(rows().map((r) => String(assetLabel(r)))).toEqual([
      "assets/images/Photo.png, Picture, Used by 2 Clips",
      "song.wav, Sound, Not Used",
      "f.ttf, Font, Not Used",
      "old/Photo.png, Picture, Not Used",
    ]);
  });

  it("tells a missing file from an unreadable one, and from one still on its way", () => {
    const now = rows({
      problems: [problem("missing-asset-file", 0), problem("unreadable-asset-file", 1)],
      // the worker's own code for a picture that is none
      workerProblems: [problem("missing-asset-file", 3)],
      awaited: ["font"],
    });
    expect(now.map((r) => r.file)).toEqual(["missing", "unreadable", "arriving", "unreadable"]);
    expect(String(assetLabel(now[1] as (typeof now)[0]))).toBe(
      "song.wav, Sound, Not Used, File Unreadable",
    );
    expect(now.some(placeable)).toBe(false);
  });

  it("only pictures and sounds become clips", () => {
    expect(
      rows()
        .filter(placeable)
        .map((r) => r.id),
    ).toEqual(["pic", "song", "copy"]);
  });

  it("keeps rows apart when a file lists one id twice, and survives a broken document", () => {
    const twice = { ...doc, assets: [doc.assets[0], null, doc.assets[0]] };
    expect(new Set(rows({ doc: twice }).map((r) => r.key)).size).toBe(2);
    expect(rows({ doc: undefined })).toEqual([]);
    expect(rows({ doc: { assets: "no" } })).toEqual([]);
  });

  it("finds by name, whatever the case", () => {
    expect(matching(rows(), " photo ").map((r) => r.id)).toEqual(["pic", "copy"]);
    expect(matching(rows(), "")).toHaveLength(4);
    // a Mac writes é as two characters
    const assets = [{ id: "e", type: "image", path: "assets/images/Cafe\u0301.png" }];
    expect(matching(rows({ doc: { ...doc, assets } }), "café")).toHaveLength(1);
  });
});

describe("the list's window and keys", () => {
  it("draws the rows in view and a few beside them, however many there are", () => {
    const o = { height: 360, rowHeight: 36, count: 1000 };
    expect(rowsInView({ ...o, top: 0 })).toEqual({ from: 0, to: 14 });
    expect(rowsInView({ ...o, top: 3600 })).toEqual({ from: 96, to: 114 });
    expect(rowsInView({ ...o, top: 1000 * 36 - 360 })).toEqual({ from: 986, to: 1000 });
    // a search that leaves three rows while the list was scrolled down
    expect(rowsInView({ ...o, top: 3600, count: 3 })).toEqual({ from: 3, to: 3 });
  });

  it("arrows, Home and End move and stop at the ends", () => {
    expect(rowForKey("ArrowDown", 1, 3)).toBe(2);
    expect(rowForKey("ArrowDown", 2, 3)).toBe(2);
    expect(rowForKey("ArrowUp", 0, 3)).toBe(0);
    expect(rowForKey("End", 0, 3)).toBe(2);
    expect(rowForKey("Home", 2, 3)).toBe(0);
    expect(rowForKey("a", 2, 3)).toBeUndefined();
  });
});
