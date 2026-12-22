/**
 * When the render worker decodes a picture and when it lets one go, with stand-ins for the canvas
 * and the decoder (node has neither). The same in the real window:
 * integration/app-reload.test.ts.
 */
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

const components = BUILTIN_COMPONENTS as Map<string, ComponentDef<object>>;
const shows = defineComponent({
  name: "Shows",
  props: {},
  draw: (_ctx, _props, _time, h) => {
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
      getContext = () => ctx;
      transferToImageBitmap = () => new Picture("frame");
    },
  );
  vi.stubGlobal("createImageBitmap", async (file: Blob) => {
    await gate;
    const words = await file.text();
    if (words === "damaged") throw new Error("can't be decoded");
    const picture = new Picture(words);
    decoded.push(picture);
    return picture;
  });
  vi.stubGlobal("self", {
    fonts: new Set(),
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
const load = (assets: LoadAsset[], doc: object = {}) =>
  give({
    type: "load",
    project: {
      schemaVersion: 3,
      settings,
      assets: assets.map(({ id }) => ({ id, type: "image", path: `${id}.png` })),
      tracks,
      ...doc,
    },
    componentCode: "",
    assets,
  });
const frame = () => give({ type: "bitmap", frame: 0, skip: [], frameTimeoutMs: 3000 });
/** Waits until the worker has answered everything asked since the test began. */
const answered = (loads: number, frames = 0) =>
  vi.waitFor(() => {
    expect(answers.filter((m) => m.type === "loaded")).toHaveLength(loads);
    expect(answers.filter((m) => m.type === "bitmap")).toHaveLength(frames);
  });
const closes = () => decoded.map((p) => p.closes);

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

it("decodes again after a component closed the picture", async () => {
  own = (p) => p.close();
  load([picture("cat")]);
  frame();
  load([picture("cat")]);
  frame();
  await answered(2, 2);
  expect(drawn).toEqual(["cat", "cat"]);
  expect(decoded).toHaveLength(2);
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
