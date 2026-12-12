/**
 * The preview engine's playback loop with a fake worker, a fake clock and hand-stepped animation
 * frames: loop wraps and seeks are not "dropping frames", turning loop off keeps playing from where
 * it is, and one failed frame does not stop drawing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAY_RANGE_ID } from "../../src/shared/settings/core.js";
import { setLocalValues } from "../../src/ui/settings/registry.js";

interface Pending {
  frame: number;
  resolve: () => void;
  reject: (e: Error) => void;
}
const pending: Pending[] = [];
/** What the fake worker's next load answers (or the error it fails with). */
let loadAnswer: () => Promise<unknown> = () => Promise.resolve({ problems: [], components: {} });
/** What the page published to main: [dir, components]. */
const published: unknown[][] = [];

vi.mock("../../src/ui/preview/worker-client.js", () => ({
  isSuperseded: () => false,
  PreviewWorker: class {
    load() {
      return loadAnswer();
    }
    frame(n: number) {
      return new Promise((resolve, reject) => {
        pending.push({
          frame: n,
          resolve: () =>
            resolve({ bitmap: { width: 1080, height: 1920, close() {} }, clipErrors: [] }),
          reject,
        });
      });
    }
    dispose() {}
  },
}));

const { useStore } = await import("../../src/ui/store.js");
const { attachCanvas, startPlayback } = await import("../../src/ui/panels/preview/playback.js");

let now = 0;
let rafs: (() => void)[] = [];
let stop: () => void = () => {};
const st = () => useStore.getState();
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Answers whatever is in flight (draws it), then lets the engine ask for the next frame. */
async function answer() {
  while (pending.length > 0) {
    pending.shift()?.resolve();
    await flush();
  }
}
/** Moves time on by `ms` and runs one animation frame. */
async function step(ms: number) {
  now += ms;
  const due = rafs;
  rafs = [];
  for (const f of due) f();
  await flush();
}

beforeEach(async () => {
  loadAnswer = () => Promise.resolve({ problems: [], components: {} });
  published.length = 0;
  vi.stubGlobal("window", {
    kinetic: { project: { publishComponents: (...a: unknown[]) => published.push(a) } },
  });
  now = 1000;
  rafs = [];
  pending.length = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => {
    rafs.push(f);
    return rafs.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    rafs = [];
  });
  st().applyPayload({
    dir: "/p",
    name: "p",
    load: {
      project: { settings: { fps: 30, durationFrames: 450 } },
      componentCode: "",
      assets: [],
    },
    problems: [],
    changed: [],
    reason: "open",
  });
  stop = startPlayback();
  attachCanvas({
    width: 0,
    height: 0,
    dataset: {},
    getContext: () => ({ transferFromImageBitmap() {} }),
  } as unknown as HTMLCanvasElement);
  await flush();
  await answer();
});

afterEach(() => {
  stop();
  setLocalValues({});
  st().closeProject();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("preview playback engine", () => {
  it("a loop wrap is not counted as dropping frames", async () => {
    st().setLoop(true);
    st().setFrame(440);
    await answer();
    st().play();
    // 60 Hz, each frame drawn before the next animation frame: never behind.
    for (let i = 0; i < 60; i++) {
      await step(1000 / 60);
      await answer();
      expect(st().playback.dropping).toBe(false);
    }
    expect(st().playback.frame).toBeLessThan(440); // it wrapped
    expect(st().playback.playing).toBe(true);
  });

  it("a seek while a frame is being drawn is not counted as dropping frames", async () => {
    st().play();
    await step(1000 / 30);
    expect(pending.length).toBe(1);
    st().setFrame(300); // Home/End/G/scrub while playing
    await answer();
    expect(st().playback.dropping).toBe(false);
  });

  it.each([
    { dir: 1, seek: 0, edge: 300 },
    { dir: -1, seek: 449, edge: 360 },
  ] as const)(
    "a running seek to $seek continues from $edge without waiting",
    async ({ dir, seek, edge }) => {
      setLocalValues({ [PLAY_RANGE_ID]: { in: 300, out: 360 } });
      st().setLoop(false);
      st().setFrame(330);
      st().shuttle(dir);
      st().setFrame(seek);
      expect(st().playback.frame).toBe(edge);
      await step(1000 / 30);
      expect(st().playback).toMatchObject({ frame: edge + dir, playing: true });
    },
  );

  it.each([
    { change: "clearing", range: null, next: 121 },
    { change: "widening", range: { in: 100, out: 170 }, next: 121 },
    { change: "moving", range: { in: 300, out: 360 }, next: 301 },
  ])(
    "$change a range after a wrap counts from the visible frame or the new in point",
    async ({ range, next }) => {
      setLocalValues({ [PLAY_RANGE_ID]: { in: 100, out: 129 } });
      st().setLoop(true);
      st().setFrame(120);
      st().play();
      await step(1000);
      expect(st().playback.frame).toBe(120); // unwrapped clock is at 150
      setLocalValues({ [PLAY_RANGE_ID]: range });
      await step(1000 / 30);
      expect(st().playback.frame).toBe(next);
    },
  );

  it("an unchanged range keeps partial frame time and marking Out stops at that frame", async () => {
    const range = { in: 100, out: 129 };
    setLocalValues({ [PLAY_RANGE_ID]: range });
    st().setLoop(false);
    st().setFrame(120);
    st().play();
    await step(20);
    setLocalValues({ [PLAY_RANGE_ID]: { ...range } });
    await step(20);
    expect(st().playback.frame).toBe(121);
    setLocalValues({ [PLAY_RANGE_ID]: { ...range, out: 121 } });
    await step(1000 / 30);
    expect(st().playback).toMatchObject({ frame: 121, playing: false });
  });

  it("a slow frame is counted as dropping frames", async () => {
    st().play();
    await step(1000 / 30);
    expect(pending.length).toBe(1);
    for (let i = 0; i < 6; i++) await step(1000 / 30); // the clock moves on 6 frames
    await answer();
    expect(st().playback.dropping).toBe(true);
  });

  it("turning loop off after a wrap keeps playing from the current frame", async () => {
    st().setLoop(true);
    st().setFrame(440);
    await answer();
    st().play();
    for (let i = 0; i < 30; i++) {
      await step(1000 / 30);
      await answer();
    }
    const at = st().playback.frame;
    expect(at).toBeLessThan(440);
    st().setLoop(false);
    await step(1000 / 30);
    await answer();
    expect(st().playback.playing).toBe(true);
    expect(st().playback.frame).toBeGreaterThanOrEqual(at);
    expect(st().playback.frame).toBeLessThan(at + 3);
  });

  it("one failed frame does not stop drawing during playback", async () => {
    st().play();
    await step(1000 / 30);
    pending.shift()?.reject(new Error("boom"));
    await flush();
    await step(1000 / 30);
    expect(pending.length).toBe(1); // the next frame is asked for
    const want = pending[0]?.frame;
    await answer();
    expect(want).toBeGreaterThan(1);
  });
});

describe("the component table the Preview publishes to main (spec §4.1)", () => {
  const box = { Box: { source: "project", props: {} } };
  const reload = async () => {
    st().applyPayload({
      dir: "/p",
      name: "p",
      load: {
        project: { settings: { fps: 30, durationFrames: 450 } },
        componentCode: "// changed",
        assets: [],
      },
      problems: [],
      changed: ["components/Box.ts"],
      reason: "reload",
    });
    await flush();
  };

  it("publishes each load's component descriptions for the open project", async () => {
    loadAnswer = () => Promise.resolve({ problems: [], components: box });
    await reload();
    expect(published.at(-1)).toEqual(["/p", box]);
  });

  it("publishes none after a load with a component build error", async () => {
    const problem = { severity: "error", code: "component-build", message: "x", path: [] };
    loadAnswer = () => Promise.resolve({ problems: [problem], components: box });
    await reload();
    expect(published.at(-1)).toEqual(["/p", null]);
  });

  it("publishes none when the load fails", async () => {
    loadAnswer = () => Promise.reject(new Error("stalled"));
    await reload();
    expect(published.at(-1)).toEqual(["/p", null]);
  });
});
