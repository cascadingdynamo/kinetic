/**
 * What the render worker does for a `check`, with a stand-in for the canvas (node has none). The
 * watchdog that stops a clip is the host page's: host-check.test.ts; all of it for real:
 * integration/render-host.test.ts.
 */
import { BUILTIN_COMPONENTS, type ComponentDef, defineComponent } from "@kinetic/engine";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { DrawCost, FromWorker, ToWorker } from "../../src/worker/protocol.js";

const said: string[] = [];
let costs: (DrawCost | undefined)[] = [];
let moved: unknown[] = [];
/** The shade of each picture the worker reads, in turn; `reads`: how many it read. */
let shades: number[] = [];
let reads = 0;
/** The options of each canvas context the worker made. */
const contexts: (object | undefined)[] = [];
/** A stand-in clock, set before the engine is loaded: its sandbox puts back the one it found. */
const clock = vi.hoisted(() => {
  const clock = { now: 0 };
  vi.spyOn(performance, "now").mockImplementation(() => clock.now);
  return clock;
});
/** What drawing the clip takes, in ms. */
let slow = 0;
const toPng = vi.fn(async () => new Blob());
let give: (m: ToWorker) => void = () => {};

// what the worker starts from; a project's own component would need a blob: import, which node lacks
const components = BUILTIN_COMPONENTS as Map<string, ComponentDef<object>>;
const measured = defineComponent({
  name: "Measured",
  props: {},
  draw: () => {
    said.push("draw");
    clock.now += slow;
  },
  bounds: () => {
    said.push("bounds");
    clock.now += 500;
    return { x: 0, y: 0, width: 1, height: 1 };
  },
});

beforeAll(async () => {
  components.set("Measured", measured);
  const ctx = new Proxy(
    {},
    {
      get: (_, key) =>
        key === "getImageData"
          ? (_x: number, _y: number, w: number, h: number) => ({
              data: new Uint8ClampedArray(w * h * 4).fill(shades[reads++] ?? 0),
            })
          : () => {},
      set: () => true,
    },
  );
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = (_kind: string, options?: object) => {
        contexts.push(options);
        return ctx;
      };
      convertToBlob = toPng;
    },
  );
  vi.stubGlobal("self", {
    fonts: new Set(),
    addEventListener: (type: string, f: (e: { data: ToWorker }) => void) => {
      if (type === "message") give = (data) => f({ data });
    },
    postMessage: (m: FromWorker) => {
      if (m.type === "checked") costs.push(m.cost);
      if (m.type === "checked") moved.push("moved" in m ? m.moved : "none");
      said.push("frame" in m ? `${m.type} ${m.frame}` : m.type === "fatal" ? m.message : m.type);
    },
  });
  await import("../../src/worker/render-worker.js");
  const settings = { width: 10, height: 10, fps: 30, durationFrames: 40, background: "#000000" };
  const clip = { id: "c", name: "C", component: "Measured", from: 0, duration: 40, props: {} };
  const tracks = [{ id: "t", name: "T", kind: "visual", clips: [clip] }];
  const project = { schemaVersion: 3, settings, assets: [], tracks };
  give({ type: "load", project, componentCode: "", assets: [] });
  await vi.waitFor(() => expect(said).toContain("loaded"));
});
afterAll(() => {
  components.delete("Measured");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
beforeEach(() => {
  said.length = 0;
  costs = [];
  moved = [];
  reads = 0;
  slow = 0;
  toPng.mockClear();
});
const check = () => give({ type: "check", first: 2, last: 4, skip: [], frameTimeoutMs: 3000 });

it("runs bounds() of each clip too, while the watchdog still waits for that clip", async () => {
  check();
  await vi.waitFor(() => expect(said).toContain("checked 4"));
  expect(said).toEqual(
    [2, 3, 4].flatMap((f) => [`drawing ${f}`, "draw", "bounds", `drew ${f}`, `checked ${f}`]),
  );
});

it("makes one picture, of the first frame, and fails when the canvas can't give it", async () => {
  check();
  await vi.waitFor(() => expect(said).toContain("checked 4"));
  expect(toPng).toHaveBeenCalledOnce();
  said.length = 0;
  toPng.mockRejectedValueOnce(new Error("no picture"));
  check();
  await vi.waitFor(() => expect(said).toContain("no picture"));
  expect(said).not.toContain("checked 2");
});

it("times the drawing alone, marks the first frames, and each clip only where a frame is too slow", async () => {
  const range: ToWorker = {
    type: "check",
    first: 2,
    last: 13,
    skip: [],
    frameTimeoutMs: 3000,
  };
  slow = 20;
  give(range);
  await vi.waitFor(() => expect(costs).toHaveLength(12));
  // bounds() takes 500 ms here, and isn't drawing
  const first = Array.from({ length: 10 }, () => ({ ms: 20, clips: [], warmUp: true }));
  expect(costs).toEqual([...first, { ms: 20, clips: [] }, { ms: 20, clips: [] }]);
  costs = [];
  slow = 40;
  give(range);
  await vi.waitFor(() => expect(costs).toHaveLength(12));
  expect(costs.at(-1)).toEqual({ ms: 40, clips: [["c", 40]] });
});

it("with motion, says which part of each frame changed since the one before", async () => {
  shades = [0, 0, 9, 9, 0];
  give({ type: "check", first: 0, last: 4, skip: [], frameTimeoutMs: 3000, motion: true });
  await vi.waitFor(() => expect(moved).toHaveLength(5));
  const whole = { x: 0, y: 0, width: 10, height: 10 };
  // the first has none before it in this job
  expect(moved).toEqual(["none", null, whole, null, whole]);
  moved = [];
  reads = 0;
  check();
  await vi.waitFor(() => expect(moved).toHaveLength(3));
  expect(moved).toEqual(["none", "none", "none"]);
  expect(reads).toBe(0);
});

it("makes a canvas that is read often only for a job that reads it", async () => {
  const load = (readsPixels?: true) => {
    said.length = 0;
    const settings = { width: 10, height: 10, fps: 30, durationFrames: 40, background: "#000000" };
    const clip = { id: "c", name: "C", component: "Measured", from: 0, duration: 40, props: {} };
    const tracks = [{ id: "t", name: "T", kind: "visual", clips: [clip] }];
    const project = { schemaVersion: 3, settings, assets: [], tracks };
    give({
      type: "load",
      project,
      componentCode: "",
      assets: [],
      ...(readsPixels ? { readsPixels } : {}),
    });
  };
  contexts.length = 0;
  load(true);
  await vi.waitFor(() => expect(said).toContain("loaded"));
  expect(contexts[0]).toEqual({ willReadFrequently: true });
  contexts.length = 0;
  load();
  await vi.waitFor(() => expect(said).toContain("loaded"));
  expect(contexts[0]).toBeUndefined();
});
