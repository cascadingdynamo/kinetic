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
  sorted,
  whyNotPlaceable,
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
/** Of the file of `asset`; its place in the path is what it was when it was found. */
const problem = (code: string, asset: string, severity = "error"): Problem =>
  ({ severity, code, message: "x", path: ["assets", 0, "path"], asset }) as Problem;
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
    // the worker's own code for a picture that is none
    const workerProblems = [problem("missing-asset-file", "copy")];
    const now = rows({
      problems: [
        problem("missing-asset-file", "pic"),
        problem("unreadable-asset-file", "song"),
        problem("missing-asset-file", "font"), // from before its path changed
        ...workerProblems,
      ],
      workerProblems,
      awaited: ["font"],
    });
    expect(now.map((r) => r.file)).toEqual(["missing", "unreadable", "arriving", "unreadable"]);
    expect(String(assetLabel(now[1] as (typeof now)[0]))).toBe(
      "song.wav, Sound, Not Used, File Unreadable",
    );
    expect(now.some(placeable)).toBe(false);
  });

  it("leaves each problem with its file when one before it goes", () => {
    const o = { problems: [problem("missing-asset-file", "song")] };
    expect(rows(o).map((r) => r.file)).toEqual(["ok", "missing", "ok", "ok"]);
    const assets = doc.assets.slice(1);
    expect(rows({ ...o, doc: { ...doc, assets } }).map((r) => r.file)).toEqual([
      "missing",
      "ok",
      "ok",
    ]);
  });

  it("a sound the Preview can't play is unreadable; a slow or changed one, a warning, isn't", () => {
    const of = (severity: string) =>
      rows({ problems: [problem("unreadable-asset-file", "song", severity)] })[1];
    expect(of("error")?.file).toBe("unreadable");
    expect(of("warning")?.file).toBe("ok");
  });

  it("says why it can't become a clip", () => {
    const why = (over: Partial<ReturnType<typeof rows>[0]>) =>
      whyNotPlaceable({ ...(rows()[0] as ReturnType<typeof rows>[0]), ...over });
    expect(why({})).toBeUndefined();
    expect(why({ kind: "font" })).toBe("Only pictures and sounds can be clips");
    expect(why({ file: "missing" })).toBe("Its file is missing");
    expect(why({ file: "unreadable" })).toBe("Its file can't be read");
    expect(why({ file: "arriving" })).toBe("Its file is being read");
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

describe("the order", () => {
  const list = (...files: [type: string, name: string][]) =>
    rows({
      doc: {
        assets: files.map(([type, name]) => ({ id: name, type, path: `assets/x/${name}` })),
        tracks: [],
      },
    });
  const some = list(
    ["audio", "b.wav"],
    ["image", "p10.png"],
    ["font", "a.ttf"],
    ["image", "P9.png"],
  );
  const names = (by: Parameters<typeof sorted>[1]) => sorted(some, by).map((r) => r.name);

  it("is what came in last first, or by name as a person counts, or by kind and then name", () => {
    expect(names("newest")).toEqual(["P9.png", "a.ttf", "p10.png", "b.wav"]);
    expect(names("name")).toEqual(["a.ttf", "b.wav", "P9.png", "p10.png"]);
    expect(names("kind")).toEqual(["P9.png", "p10.png", "b.wav", "a.ttf"]);
    // the project's own list stays as it is
    expect(some.map((r) => r.name)).toEqual(["b.wav", "p10.png", "a.ttf", "P9.png"]);
  });

  it("of two files with one name puts the newer first", () => {
    const twins = rows().filter((r) => r.name === "Photo.png");
    expect(sorted(twins, "name").map((r) => r.id)).toEqual(["copy", "pic"]);
  });

  it("of 1,000 assets with a clip each is whole", () => {
    const ids = Array.from({ length: 1000 }, (_, n) => `photo-${(n * 7919) % 1000}`);
    const many = {
      ...doc,
      assets: ids.map((id) => ({ id, type: "image", path: `assets/images/${id}.png` })),
      tracks: [{ id: "v", name: "V", kind: "visual", clips: ids.map((id) => picture(id, id)) }],
    };
    const names = sorted(rows({ doc: many }), "kind").map((r) => r.id);
    expect([names[0], names[2], names[999]]).toEqual(["photo-0", "photo-2", "photo-999"]);
  });
});

describe("the list's window and keys", () => {
  it("knows the rows in view, however many there are", () => {
    const o = { height: 360, rowHeight: 36, count: 1000 };
    expect(rowsInView({ ...o, top: 0 })).toEqual({ from: 0, to: 10 });
    expect(rowsInView({ ...o, top: 3600 })).toEqual({ from: 100, to: 110 });
    expect(rowsInView({ ...o, top: 1000 * 36 - 360 })).toEqual({ from: 990, to: 1000 });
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
