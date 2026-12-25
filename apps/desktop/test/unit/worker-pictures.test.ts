/**
 * What the render worker keeps from load to load, and when it lets it go: pictures, fonts, the
 * components' code and the canvas, with stand-ins for all of them (node has none). The same in the
 * real window: integration/app-reload.test.ts.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { BUILTIN_COMPONENTS, type ComponentDef, defineComponent } from "@kinetic/engine";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { FromWorker, LoadAsset, ToWorker } from "../../src/worker/protocol.js";

/** A decoded picture that knows what it shows; as a real one, it has no size once closed. */
class Picture {
  width = 4;
  height = 4;
  closes = 0;
  constructor(readonly shows: string) {}
  close() {
    this.closes++;
    this.width = this.height = 0;
  }
}
let decoded: Picture[] = [];
/** What each frame drew: the picture's words, or that it was closed. */
let drawn: string[] = [];
/** Runs in the clip's draw, as a component's own code. */
let own: (picture: Picture) => void = () => {};
/** Decoding waits for this. */
let gate: Promise<void> = Promise.resolve();
let answers: FromWorker[] = [];
let give: (m: ToWorker) => void = () => {};

/** A font that knows its bytes, and how often it was loaded. */
class Face {
  loads = 0;
  readonly holds: string;
  constructor(
    readonly family: string,
    bytes: ArrayBuffer,
  ) {
    this.holds = new TextDecoder().decode(bytes);
    faces.push(this);
  }
  async load() {
    await gate;
    this.loads++;
    if (this.holds === "damaged") throw new Error("can't be read");
  }
}
let faces: Face[] = [];
const registered = new Set<Face>();
/** The sizes of the canvases made, and how often code was imported (which fails here: node imports no
    `blob:`, and that problem must come with every answer). */
let canvases: string[] = [];
let imports = 0;
/** The fonts registered as each frame is drawn. */
let fontsDrawn: string[][] = [];

const components = BUILTIN_COMPONENTS as Map<string, ComponentDef<object>>;
const shows = defineComponent({
  name: "Shows",
  props: {},
  draw: (_ctx, _props, _time, h) => {
    fontsDrawn.push([...registered].map((f) => f.holds));
    const picture = h.image("pic") as unknown as Picture;
    drawn.push(picture.width ? picture.shows : "closed");
    own(picture);
  },
});

beforeAll(async () => {
  components.set("Shows", shows);
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {
        canvases.push(`${width}x${height}`);
      }
      getContext = () => ctx;
      transferToImageBitmap = () => new Picture("frame");
    },
  );
  vi.stubGlobal("FontFace", Face);
  vi.stubGlobal("ImageBitmap", Picture);
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:kinetic/${++imports}`);
  vi.stubGlobal("createImageBitmap", async (file: Blob) => {
    await gate;
    const words = await file.text();
    if (words === "damaged") throw new Error("can't be decoded");
    const picture = new Picture(words);
    decoded.push(picture);
    return picture;
  });
  vi.stubGlobal("self", {
    fonts: registered,
    addEventListener: (type: string, f: (e: { data: ToWorker }) => void) => {
      if (type === "message") give = (data) => f({ data });
    },
    postMessage: (m: FromWorker) => void answers.push(m),
  });
  await import("../../src/worker/render-worker.js");
});
afterAll(() => {
  components.delete("Shows");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Main names bytes by their hash; here the words do. */
const picture = (words: string, id = "pic"): LoadAsset => ({
  id,
  kind: "image",
  bytes: new TextEncoder().encode(words),
  contentHash: words,
});
const settings = { width: 10, height: 10, fps: 30, durationFrames: 40, background: "#000000" };
const clip = { id: "c", name: "C", component: "Shows", from: 0, duration: 40, props: {} };
const tracks = [{ id: "t", name: "T", kind: "visual", clips: [clip] }];
const font = (words: string, id = "brand"): LoadAsset => ({ ...picture(words, id), kind: "font" });
const projectOf = (assets: LoadAsset[], doc: object = {}) => ({
  schemaVersion: 3,
  settings,
  assets: assets.map(({ id, kind }) => ({ id, type: kind, path: `${id}.png` })),
  tracks,
  ...doc,
});
const load = (assets: LoadAsset[], doc: object = {}) =>
  give({ type: "load", project: projectOf(assets, doc), componentCode: "", assets });
/** The project alone, with the code and the files of the load before. */
const change = (assets: LoadAsset[], doc: object = {}) =>
  give({ type: "project", project: projectOf(assets, doc) });
const frame = () => give({ type: "bitmap", frame: 0, skip: [], frameTimeoutMs: 3000 });
/** Waits until the worker has answered everything asked since the test began. */
const answered = (loads: number, frames = 0) =>
  vi.waitFor(() => {
    expect(answers.filter((m) => m.type === "loaded")).toHaveLength(loads);
    expect(answers.filter((m) => m.type === "bitmap")).toHaveLength(frames);
  });
const closes = () => decoded.map((p) => p.closes);
/** The problems of each load's answer that are of this form. */
const problems = (form: string) =>
  answers.flatMap((m) => (m.type === "loaded" ? [m.problems.filter((p) => p.form === form)] : []));

beforeEach(async () => {
  // the worker lives as long as the file: each test begins with no picture kept
  answers = [];
  load([]);
  await answered(1);
  answers = [];
  decoded = [];
  drawn = [];
  own = () => {};
  gate = Promise.resolve();
  faces = [];
  canvases = [];
  imports = 0;
  fontsDrawn = [];
});

it("a drag imports no code, loads no file, takes no canvas, and still says what is wrong", async () => {
  const assets = [picture("cat"), font("sans"), font("damaged", "bad")];
  load(assets);
  for (let i = 0; i < 20; i++) {
    change(assets, { tracks: [{ ...tracks[0], name: `T${i}` }] });
    frame();
  }
  await answered(21, 20);
  expect(imports).toBe(1);
  expect(drawn).toEqual(Array(20).fill("cat"));
  expect(closes()).toEqual([0]);
  expect(faces.map((f) => [f.holds, f.loads])).toEqual([
    ["sans", 1],
    ["damaged", 1],
  ]);
  expect(fontsDrawn).toEqual(Array(20).fill(["sans"]));
  expect(canvases.length).toBeLessThanOrEqual(1);
  expect(problems("load-failed").map((p) => p.length)).toEqual(Array(21).fill(1));
  // the same code has the same props: they are told once
  expect(answers.flatMap((m) => (m.type === "loaded" ? ["components" in m] : []))).toEqual([
    true,
    ...Array(20).fill(false),
  ]);
  expect(problems("asset-failed")).toEqual(
    Array(21).fill([expect.objectContaining({ id: "bad", as: "a font", index: 2 })]),
  );
});

it("says with every edit that the components' props couldn't be told", async () => {
  components.set("Odd", {
    ...shows,
    get props(): never {
      throw new Error("no props");
    },
  } as ComponentDef<object>);
  load([]);
  change([]);
  change([]);
  await answered(3);
  components.delete("Odd");
  expect(problems("describe-failed")).toEqual(
    Array(3).fill([{ form: "describe-failed", thrown: "no props" }]),
  );
});

it("a failed file's problem follows its place in the new project", async () => {
  const [cat, bad] = [picture("cat"), picture("damaged", "bad")];
  load([cat, bad]);
  change([bad, cat]);
  change([cat]);
  await answered(3);
  expect(problems("asset-failed").map((of) => of.map((p) => "index" in p && p.index))).toEqual([
    [1],
    [0],
    [-1],
  ]);
});

it("a project of another size gets a canvas of its own", async () => {
  load([picture("cat")]);
  await answered(1);
  canvases = [];
  change([picture("cat")], { settings: { ...settings, width: 20 } });
  change([picture("cat")], { settings: { ...settings, width: 20, fps: 60 } });
  await answered(3);
  expect(canvases).toEqual(["20x10"]);
});

it("a project that can't be drawn leaves the last one, and the one after it is drawn", async () => {
  load([picture("cat"), font("sans")]);
  change([], { settings: "broken" });
  frame();
  change([picture("cat"), font("sans")]);
  frame();
  await answered(3, 2);
  expect(drawn).toEqual(["cat", "cat"]);
  expect(fontsDrawn).toEqual([["sans"], ["sans"]]);
  expect([imports, closes(), faces.length]).toEqual([1, [0], 1]);
});

it("keeps a font over loads with the same bytes, and lets a replaced one go once nothing draws it", async () => {
  load([picture("cat"), font("sans")]);
  load([picture("cat"), font("sans")]);
  await answered(2);
  expect(faces.map((f) => f.loads)).toEqual([1]);
  let open = () => {};
  gate = new Promise((r) => {
    open = r;
  });
  frame();
  load([picture("cat"), font("serif")]);
  frame();
  await answered(2, 1);
  open();
  await answered(3, 2);
  expect(fontsDrawn).toEqual([["sans"], ["serif"]]);
  // a worker keeps what it once found under a family, so other bytes need another
  expect(new Set(faces.map((f) => f.family)).size).toBe(2);
  load([picture("cat"), font("serif", "other"), font("serif")]);
  await answered(4, 2);
  expect([...registered]).toEqual([faces[1]]);
  load([picture("cat")]);
  await answered(5, 2);
  expect([faces.length, registered.size]).toEqual([2, 0]);
});

it("a font whose replacement can't be read is gone, not drawn on", async () => {
  load([picture("cat"), font("sans")]);
  load([picture("cat"), font("damaged")]);
  frame();
  await answered(2, 1);
  expect(fontsDrawn).toEqual([[]]);
  expect(problems("asset-failed")[1]).toHaveLength(1);
});

it("decodes a picture once over a fast series of edits, and closes nothing", async () => {
  for (let i = 0; i < 20; i++) {
    load([picture("cat")], { tracks: [{ ...tracks[0], name: `T${i}` }] });
    frame();
  }
  await answered(20, 20);
  expect(drawn).toEqual(Array(20).fill("cat"));
  expect(closes()).toEqual([0]);
});

it("draws the last picture until its replacement is decoded, then closes it", async () => {
  load([picture("cat")]);
  await answered(1);
  let open = () => {};
  gate = new Promise((r) => {
    open = r;
  });
  frame();
  load([picture("dog")]);
  frame();
  await answered(1, 1);
  expect([drawn, closes()]).toEqual([["cat"], [0]]);
  open();
  await answered(2, 2);
  expect(drawn).toEqual(["cat", "dog"]);
  expect(closes()).toEqual([1, 0]);
});

it("ends with the newest picture when loads overtake each other, each other one closed once", async () => {
  for (const words of ["cat", "dog", "cat", "cow", "cow"]) load([picture(words)]);
  frame();
  await answered(5, 1);
  expect(drawn).toEqual(["cow"]);
  expect(decoded.map((p) => [p.shows, p.closes])).toEqual([
    ["cat", 1],
    ["dog", 1],
    ["cat", 1],
    ["cow", 0],
  ]);
});

it("keeps the last good picture through a load whose project can't be drawn", async () => {
  load([picture("cat")]);
  load([picture("dog")], { settings: "broken" });
  frame();
  load([picture("cat")]);
  frame();
  await answered(3, 2);
  expect(drawn).toEqual(["cat", "cat"]);
  expect(closes()).toEqual([0]);
});

it("closes a removed picture, and decodes it again when it comes back", async () => {
  load([picture("cat")]);
  load([]);
  await answered(2);
  expect(closes()).toEqual([1]);
  load([picture("cat")]);
  frame();
  await answered(3, 1);
  expect(drawn).toEqual(["cat"]);
  expect(closes()).toEqual([1, 0]);
});

it("a component that closes its picture takes it from no other draw", async () => {
  own = (p) => p.close();
  load([picture("cat")]);
  frame();
  frame();
  change([picture("cat")]);
  frame();
  load([picture("cat")]);
  frame();
  await answered(3, 4);
  expect(drawn).toEqual(Array(4).fill("cat"));
  expect(closes()).toEqual([0]);
  load([]);
  await answered(4, 4);
  expect(closes()).toEqual([1]);
});

it("decodes a picture again that a component gave away, once the files are sent again", async () => {
  own = (p) => Picture.prototype.close.call(p);
  load([picture("cat")]);
  frame();
  load([picture("cat")]);
  frame();
  await answered(2, 2);
  expect(drawn).toEqual(["cat", "cat"]);
  expect(decoded).toHaveLength(2);
});

it("holds no file's bytes once it has read them, whether it could or not", async () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  // in a function of its own, so that nothing here holds the files
  const bytes = (() => {
    const files = [
      picture("cat"),
      font("sans"),
      font("damaged", "bad"),
      picture("damaged", "bad2"),
    ];
    load(files);
    change(files);
    return files.map((f) => new WeakRef(f.bytes));
  })();
  await answered(2);
  await vi.waitFor(() => {
    collect();
    expect(bytes.filter((b) => b.deref() !== undefined).length).toBe(0);
  });
});

it("reads files that came with a project it couldn't draw once it can draw one", async () => {
  load([picture("cat"), font("sans")], { settings: "broken" });
  change([picture("cat"), font("sans")]);
  frame();
  await answered(2, 1);
  expect([drawn, fontsDrawn]).toEqual([["cat"], [["sans"]]]);
});

it("decodes two assets with the same bytes once, and keeps it while one of them is left", async () => {
  load([picture("cat"), picture("cat", "copy")]);
  load([picture("cat")]);
  frame();
  await answered(2, 1);
  expect(drawn).toEqual(["cat"]);
  expect(closes()).toEqual([0]);
});

it("names a replacement that can't be decoded, and draws the picture again once it is back", async () => {
  load([picture("cat")]);
  load([picture("damaged")]);
  load([picture("cat")]);
  frame();
  await answered(3, 1);
  expect(answers.flatMap((m) => (m.type === "loaded" ? [m.problems] : []))).toEqual([
    expect.not.arrayContaining([expect.objectContaining({ form: "asset-failed" })]),
    expect.arrayContaining([expect.objectContaining({ form: "asset-failed", id: "pic" })]),
    expect.not.arrayContaining([expect.objectContaining({ form: "asset-failed" })]),
  ]);
  expect(drawn).toEqual(["cat"]);
  expect(closes()).toEqual([1, 0]);
});
