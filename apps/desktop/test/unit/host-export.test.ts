import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { layoutOf } from "../../src/main/frame-strip.js";
import { PRINT_BYTES, PRINT_CANVAS } from "../../src/shared/frame-prints.js";
import { SoundPrinter } from "../../src/shared/sound-prints.js";
import type { HostJob, HostReply, ToWorker } from "../../src/worker/protocol.js";

const encoder = vi.hoisted(() => ({
  start: vi.fn(async () => {}),
  addFrame: vi.fn(async () => {}),
  addSound: vi.fn(async (_left: Float32Array, _right: Float32Array) => {}),
  finish: vi.fn(async () => ({ delay: 2112 })),
  cancel: vi.fn(async () => {}),
}));
vi.mock("../../src/host/encoder.js", () => ({
  WebCodecsMp4Encoder: class {
    constructor() {
      Object.assign(this, encoder);
    }
  },
}));

const made = vi.hoisted(() => ({ files: undefined as unknown }));
/** The mix by itself: export-mix.test.ts. */
const mix = vi.hoisted(() => ({
  bad: undefined as [string, string][] | undefined,
  broken: [] as object[],
  silent: false,
  closed: 0,
  /** Milliseconds that each of the sounds takes to open and to read. */
  opens: [] as number[],
  reads: [] as number[],
  /** Set: each sound also asks main for a piece when it opens, and main takes this long. */
  asks: undefined as number | undefined,
}));
vi.mock("../../src/host/export-mix.js", async (original) => {
  const real = await original<typeof import("../../src/host/export-mix.js")>();
  return {
    ...real,
    ExportMix: class {
      cut = 7;
      print = { bytes: Uint8Array.of(1, 2), silent: mix.silent };
      private done = 0;
      constructor(
        readonly sound: { length: number },
        readonly files: unknown,
        readonly reading: () => void,
      ) {
        made.files = files;
      }
      private async take(times: number[]) {
        for (const ms of times) {
          this.reading();
          if (mix.asks !== undefined)
            await (this.files as { ask(...of: unknown[]): Promise<unknown> }).ask("s", 0, 1);
          await new Promise((go) => setTimeout(go, ms));
        }
      }
      async open() {
        await this.take(mix.opens);
        if (mix.bad) throw new real.BadSoundsError(new Map(mix.bad) as never);
      }
      async next(until: number) {
        if (this.done >= until) return null;
        await this.take(mix.reads);
        this.done += 1600;
        return { left: new Float32Array(1600).fill(1), right: new Float32Array(1600) };
      }
      brokenOff = () => mix.broken;
      close() {
        mix.closed++;
      }
    },
  };
});

const exportSamples = vi.hoisted(() => vi.fn());
const exportSound = vi.hoisted(() => vi.fn());
vi.mock("../../src/host/export-comparison.js", async (original) => ({
  ...(await original<object>()),
  exportSamples,
  exportSound,
}));

class Picture {
  readonly close = vi.fn();
  constructor(
    readonly width = 32,
    readonly height = 16,
  ) {}
}
class Worker {
  onmessage?: (e: { data: unknown }) => void;
  terminate = vi.fn();
  sent: ToWorker[] = [];
  constructor() {
    workers.push(this);
  }
  postMessage(m: ToWorker) {
    this.sent.push(m);
  }
  say(data: unknown) {
    this.onmessage?.({ data });
  }
  loaded() {
    this.say({ type: "loaded", components: {}, problems: [] });
  }
  frame(frame: number, bitmap = new Picture()) {
    this.say({ type: "drew", frame });
    this.say({ type: "bitmap", frame, bitmap, clipErrors: [], clips: [] });
    return bitmap;
  }
}
let workers: Worker[] = [];
let replies: HostReply[] = [];
let give: (job: HostJob) => void;
const video = { width: 32, height: 16, fps: 30, total: 2 };
const limits = {
  files: ["components/A.ts"],
  skip: [],
  frameTimeoutMs: 100,
  loadTimeoutMs: 500,
  stallTimeoutMs: 1000,
};
const load = {
  componentCode: "",
  assets: [],
  project: {
    schemaVersion: 3,
    settings: { ...video, durationFrames: 2, background: "#000000" },
    tracks: [],
    assets: [],
  },
};
function start() {
  give({ type: "export", jobId: 1, load, first: 0, video, ...limits });
  return workers.at(-1) as Worker;
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.resetModules();
  workers = [];
  replies = [];
  vi.stubGlobal("ImageBitmap", Picture);
  vi.stubGlobal("Worker", Worker);
  vi.stubGlobal("window", {
    addEventListener: () => {},
    hostApi: {
      onJob: (cb: typeof give) => {
        give = cb;
      },
      reply: (m: HostReply) => replies.push(m),
      sound: () => new Promise((go) => setTimeout(go, mix.asks)),
      diagnostics: vi.fn(),
    },
  });
  await import("../../src/host/host.js");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("tries the encoder without a worker, and exports in software when main says so", async () => {
  // no OffscreenCanvas here: the answer stays open
  give({ type: "try-encoder", jobId: 7, video });
  await vi.advanceTimersByTimeAsync(0);
  expect(workers).toEqual([]);
  expect(replies.at(-1)).toMatchObject({ type: "encoder", jobId: 7, software: false });
  expect(replies.at(-1)).not.toHaveProperty("failed");
  give({ type: "export", jobId: 1, load, first: 0, video, software: true, ...limits });
  workers[0]?.loaded();
  await vi.advanceTimersByTimeAsync(0);
  expect(encoder.start).toHaveBeenLastCalledWith(video, { software: true });
});

it("reports malformed dimensions through project validation and finishes inspection", () => {
  const settings = { ...load.project.settings, width: { toString: "bad" }, height: "16" };
  const project = { ...load.project, settings };
  give({ type: "inspect", jobId: 1, load: { ...load, project }, ...limits });
  workers[0]?.loaded();
  expect(replies).toContainEqual(
    expect.objectContaining({
      type: "loaded",
      problems: expect.arrayContaining([
        expect.objectContaining({ severity: "error", path: ["settings", "width"] }),
        expect.objectContaining({ severity: "error", path: ["settings", "height"] }),
      ]),
    }),
  );
  expect(replies.at(-1)).toMatchObject({ type: "inspected" });
});

const item = { clipId: "a", asset: "s", start: 0, end: 4800, contentStart: 0, volume: 1 };
const sound = { items: [item], start: 1600, length: 3200 };
const assets = [
  { id: "ok", type: "audio", path: "ok.wav" },
  { id: "s", type: "audio", path: "s.wav" },
];
const heard = (times: { opens?: number[]; reads?: number[]; asks?: number } = {}) => {
  Object.assign(mix, { closed: 0, opens: [], reads: [], asks: undefined, ...times });
  const loaded = { ...load, project: { ...load.project, assets } };
  const soundAddOn = true;
  give({ type: "export", jobId: 1, load: loaded, first: 1, video, sound, soundAddOn, ...limits });
  return workers.at(-1) as Worker;
};

it.each([true, false])(
  "feeds the sound of each picture right after it, and says what was mixed",
  async (silent) => {
    mix.silent = silent;
    mix.broken = [{ clipId: "a", asset: "s", frame: 2 }];
    const w = heard();
    w.loaded();
    await vi.advanceTimersByTimeAsync(0);
    expect(encoder.start).toHaveBeenLastCalledWith(video, { samples: 3200, soundAddOn: true });
    expect(encoder.addSound).not.toHaveBeenCalled();
    for (const frame of [1, 2]) {
      const given: unknown[] = [];
      encoder.addSound.mockImplementationOnce(async (...sides) => {
        await new Promise((go) => setTimeout(go, 100));
        given.push(...sides.map(([first]) => first));
      });
      w.frame(frame);
      await vi.advanceTimersByTimeAsync(100);
      expect(encoder.addFrame).toHaveBeenCalledTimes(frame);
      expect(encoder.addSound).toHaveBeenCalledTimes(frame);
      expect(given).toEqual([1, 0]);
      // their memory is given back once the encoder has taken them, not before
      expect(encoder.addSound.mock.lastCall?.map(({ length }) => length)).toEqual([0, 0]);
    }
    expect(replies.at(-1)).toMatchObject({
      type: "done",
      sound: { delay: 2112, cut: 7, silent, broken: mix.broken },
      mixed: Uint8Array.of(1, 2),
    });
    expect(mix.closed).toBe(1);
  },
);

it("hears a finished file: what is silent, what isn't as mixed, and nothing after a cancel", async () => {
  const samples = 48_000;
  const tone = Float32Array.from({ length: samples }, (_, i) => 0.5 * Math.sin(i / 20));
  const none = new Float32Array(samples);
  const print = new SoundPrinter(samples);
  print.add(tone, tone);
  const listen = async (left: Float32Array, right: Float32Array) => {
    exportSound.mockImplementation(async (_: object, visit: (...sides: object[]) => void) => {
      visit(left, right);
    });
    give({ type: "listen", jobId: 3, size: 5, samples, mixed: print.bytes });
    await vi.advanceTimersByTimeAsync(0);
    return replies.at(-1);
  };
  const all = Array.from({ length: 10 }, (_, i) => i);
  expect(await listen(tone, tone)).toEqual({ type: "heard", jobId: 3, silent: false, unlike: [] });
  expect(await listen(tone, none)).toMatchObject({ silent: false, unlike: all });
  expect(await listen(none, none)).toMatchObject({ silent: true, unlike: all });
  exportSound.mockRejectedValue(new Error("no decoder"));
  give({ type: "listen", jobId: 4, size: 5, samples, mixed: print.bytes });
  await vi.advanceTimersByTimeAsync(0);
  expect(replies.at(-1)).toMatchObject({ type: "fatal", jobId: 4, message: "no decoder" });
  const before = replies.length;
  let signal: AbortSignal | undefined;
  exportSound.mockImplementation(async (o: { signal: AbortSignal }) => {
    signal = o.signal;
    await new Promise((_, fail) => o.signal.addEventListener("abort", () => fail(new Error("x"))));
  });
  give({ type: "listen", jobId: 5, size: 5, samples, mixed: print.bytes });
  give({ type: "cancel", jobId: 5 });
  await vi.advanceTimersByTimeAsync(0);
  expect(signal?.aborted).toBe(true);
  expect(replies).toHaveLength(before);
});

it("stops before the first picture when a sound can't be opened, and names it", async () => {
  mix.bad = [["s", "unreadable"]];
  const w = heard();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  mix.bad = undefined;
  expect(encoder.start).not.toHaveBeenCalled();
  expect(w.sent.some((m) => m.type === "bitmap")).toBe(false);
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    blocked: true,
    sounds: true,
    problems: [
      {
        severity: "error",
        code: "unreadable-asset-file",
        path: ["assets", 1, "path"],
        message: expect.stringContaining("s.wav"),
      },
    ],
  });
  expect(mix.closed).toBe(1);
});

const last = () => replies.filter((r) => r.type !== "heartbeat").at(-1);
it("limits the wait for each sound alone, not for all of them", async () => {
  const slow = [900, 900, 900];
  const w = heard({ opens: slow, reads: slow });
  w.loaded();
  await vi.advanceTimersByTimeAsync(2700);
  for (const frame of [1, 2]) {
    w.frame(frame);
    await vi.advanceTimersByTimeAsync(2700);
  }
  expect(last()).toMatchObject({ type: "done", frames: 2 });
});

it("waits for main as long as it takes: main limits each read from the disk", async () => {
  const w = heard({ opens: [10, 10], reads: [10], asks: 60_000 });
  w.loaded();
  await vi.advanceTimersByTimeAsync(120_100);
  expect(encoder.start).toHaveBeenCalledOnce();
  for (const frame of [1, 2]) {
    w.frame(frame);
    await vi.advanceTimersByTimeAsync(60_100);
  }
  expect(last()).toMatchObject({ type: "done", frames: 2 });
});

it.each([
  ["opened", { opens: [10, 5000] }],
  ["opened, once main has answered", { opens: [5000], asks: 3000 }],
  ["read", { reads: [5000] }],
])("stops when a sound's worker does nothing while it is %s", async (_, times) => {
  const w = heard(times);
  w.loaded();
  await vi.advanceTimersByTimeAsync(20);
  if ("reads" in times) w.frame(1);
  await vi.advanceTimersByTimeAsync("asks" in times ? 3900 : 900);
  expect(last()?.type).not.toBe("fatal");
  await vi.advanceTimersByTimeAsync(200);
  expect(last()).toMatchObject({
    type: "fatal",
    message: "rendering made no progress for 1000 ms while reading a sound",
  });
  expect(mix.closed).toBe(1);
});

it("doesn't blame the last sound for an encoder that doesn't start", async () => {
  const w = heard({ opens: [10], asks: 10 });
  encoder.start.mockImplementationOnce(() => new Promise(() => {}));
  w.loaded();
  await vi.advanceTimersByTimeAsync(1100);
  expect(last()).toMatchObject({
    type: "fatal",
    message: "rendering made no progress for 1000 ms while starting the encoder",
  });
});

it("keeps the limit of what comes next when an answer for a sound comes late", async () => {
  const w = heard({ asks: 500 });
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  // read ahead by a sound that nobody waits for any more
  void (made.files as { ask(...of: unknown[]): Promise<unknown> }).ask("s", 0, 1);
  await vi.advanceTimersByTimeAsync(1100);
  expect(last()).toMatchObject({
    type: "fatal",
    message: "rendering made no progress for 1000 ms while starting the frame",
  });
});

it("doesn't blame a sound for an encoder that hangs", async () => {
  const w = heard({ reads: [10] });
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  encoder.addSound.mockImplementationOnce(() => new Promise(() => {}));
  w.frame(1);
  await vi.advanceTimersByTimeAsync(1100);
  expect(last()).toMatchObject({
    type: "fatal",
    message: "rendering made no progress for 1000 ms while encoding the sound",
  });
});

it("can be cancelled while a sound is opened", async () => {
  const w = heard({ opens: [900] });
  w.loaded();
  await vi.advanceTimersByTimeAsync(100);
  give({ type: "cancel", jobId: 1 });
  expect(mix.closed).toBe(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(replies.some((r) => r.type === "fatal" || r.type === "done")).toBe(false);
});

it("reports the current component file to main while it loads", () => {
  const w = start();
  w.say({ type: "loading", file: "components/A.ts" });
  expect(replies.at(-1)).toEqual({ type: "loading", jobId: 1, file: "components/A.ts" });
  w.say({ type: "loading" });
  expect(replies.at(-1)).toMatchObject({ type: "loading", file: null });
});

it("asks for exactly one frame at a time and counts only encoded frames", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  expect(w.sent.at(-1)).toMatchObject({ type: "bitmap", frame: 0, measure: false });
  const a = w.frame(0);
  expect(w.sent).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(w.sent.at(-1)).toMatchObject({ type: "bitmap", frame: 1 });
  expect(a.close).toHaveBeenCalledOnce();
  const b = w.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(b.close).toHaveBeenCalledOnce();
  expect(encoder.addFrame).toHaveBeenCalledTimes(2);
  expect(encoder.finish).toHaveBeenCalledOnce();
  expect(replies.slice(-3)).toMatchObject([
    { type: "progress", done: 1, total: 2 },
    { type: "progress", done: 2, total: 2 },
    { type: "done", frames: 2 },
  ]);
});

/** What the worker is asked to draw, and which picture is encoded as which frame of the file. */
async function exported(first: number, total: number) {
  encoder.addFrame.mockClear();
  give({ type: "export", jobId: 1, load, first, video: { ...video, total }, ...limits });
  const w = workers.at(-1) as Worker;
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  const pictures: Picture[] = [];
  while (replies.at(-1)?.type !== "done") {
    const asked = w.sent.at(-1);
    expect.assert(asked?.type === "bitmap");
    pictures.push(w.frame(asked.frame));
    await vi.advanceTimersByTimeAsync(0);
  }
  const files = (encoder.addFrame.mock.calls as unknown as [Picture, number][]).map(
    ([picture, at]) => {
      expect(picture).toBe(pictures[at]);
      return at;
    },
  );
  const told = replies.splice(0);
  return { loads: w.sent[0], draws: w.sent.slice(1), files, told };
}

it.each([
  [0, 5],
  [0, 0],
  [2, 4],
  [3, 3],
  [5, 5],
])(
  "asks the worker for frames %i to %i exactly as the full export does, and numbers them from 0",
  async (first, last) => {
    const full = await exported(0, 6);
    const total = last - first + 1;
    const part = await exported(first, total);
    // the worker draws from the load and this message alone, so the pictures are the same
    expect(part.loads).toEqual(full.loads);
    expect(part.draws).toEqual(full.draws.slice(first, last + 1));
    expect(part.files).toEqual(Array.from({ length: total }, (_, i) => i));
    expect(part.told.filter((r) => r.type === "progress")).toEqual(
      part.files.map((i) => ({ type: "progress", jobId: 1, done: i + 1, total })),
    );
    expect(part.told.at(-1)).toMatchObject({ type: "done", frames: total });
  },
);

it("goes on at the same frame after a clip freezes in a range", async () => {
  const clip = { id: "c", component: "Rect", from: 0, duration: 9, props: { w: 1, h: 1 } };
  const tracks = [{ id: "t", name: "T", kind: "visual", clips: [clip] }];
  const project = { ...load.project, tracks };
  give({
    type: "export",
    jobId: 1,
    load: { ...load, project },
    first: 1,
    video: { ...video, total: 1 },
    ...limits,
  });
  const w = workers[0] as Worker;
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.say({ type: "drawing", clipId: "c", component: "Rect", frame: 1 });
  await vi.advanceTimersByTimeAsync(limits.frameTimeoutMs);
  const next = workers[1] as Worker;
  next.loaded();
  await vi.advanceTimersByTimeAsync(0);
  expect(next.sent.at(-1)).toMatchObject({ type: "bitmap", frame: 1, skip: ["c"] });
  next.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(encoder.addFrame).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0);
  expect(replies.at(-1)).toMatchObject({ type: "done", frames: 1, clipErrors: [{ frame: 1 }] });
});

/** The page's canvases: `own` is each one of the video's size, `ctx` the strip. */
function canvases(layout: { width: number; height: number }) {
  const data = new Uint8ClampedArray(layout.width * layout.height * 4);
  data[0] = 17;
  const blob = (png: Uint8Array) => ({ arrayBuffer: async () => png.buffer });
  const ctx = {
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    measureText: () => ({ width: 60 }),
    fillText: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => ({ data }),
    putImageData: vi.fn(),
    isContextLost: () => false,
    canvas: { width: layout.width, convertToBlob: async () => blob(Uint8Array.of(9)) },
  };
  const bytes = Uint8Array.of(5, 6);
  const own = {
    drawImage: vi.fn(),
    isContextLost: () => false,
    canvas: { convertToBlob: vi.fn(async () => blob(bytes)) },
  };
  const getContext = vi.fn();
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext(...args: unknown[]) {
        if (this.width === PRINT_CANVAS) return printContext();
        if (this.width !== video.width || this.height !== video.height) return ctx;
        getContext(...args);
        return own;
      }
    },
  );
  return { ctx, own, bytes, getContext };
}

it("captures only the selected bitmap before encoding and closing it", async () => {
  const layout = layoutOf(2, video, 2);
  const pairs = { ...layout, frames: [1] };
  const { ctx, own, bytes, getContext } = canvases(layout);
  give({ type: "export", jobId: 1, load, first: 0, video, pairs, ...limits });
  const w = workers[0] as Worker;
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(0);
  await vi.advanceTimersByTimeAsync(0);
  const picked = w.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.drawImage).toHaveBeenCalledOnce();
  expect(ctx.drawImage.mock.calls[0]?.[0]).toBe(picked);
  expect(ctx.drawImage.mock.invocationCallOrder[0]).toBeLessThan(
    encoder.addFrame.mock.invocationCallOrder[1] as number,
  );
  expect(ctx.drawImage).toHaveBeenCalledBefore(picked.close);
  const result = replies.at(-1);
  expect(result?.type === "done" && result.drawn?.[0]).toBe(17);
  // and once at the video's own size, over black as the encoder flattens it
  expect(getContext).toHaveBeenCalledExactlyOnceWith("2d", { alpha: false });
  expect(own.drawImage).toHaveBeenCalledExactlyOnceWith(picked, 0, 0);
  expect(own.drawImage).toHaveBeenCalledBefore(picked.close);
  expect(replies.filter((r) => r.type === "full")).toEqual([
    { type: "full", jobId: 1, frame: 1, png: bytes },
  ]);
});

/** Gives the page a comparison of frame 1 and the decoded frames 0 and 1; resolves to what it draws. */
async function decode(layout: ReturnType<typeof layoutOf>) {
  const samples = [{ draw: vi.fn() }, { draw: vi.fn() }] as const;
  exportSamples.mockImplementation(async (_: unknown, visit: (f: number, s: object) => unknown) => {
    for (const [frame, sample] of samples.entries()) await visit(frame, sample);
  });
  vi.stubGlobal("ImageData", class {});
  const drawn = new Uint8Array(layout.width * layout.height * 4);
  const pairs = { ...layout, frames: [1] };
  give({ type: "compare", jobId: 2, every: false, first: 0, video, size: 5, pairs, drawn });
  await vi.advanceTimersByTimeAsync(0);
  return samples;
}

it("captures the decoded side of a chosen frame at the video's own size", async () => {
  const layout = layoutOf(2, video, 2);
  const { ctx, own, bytes, getContext } = canvases(layout);
  const [other, sample] = await decode(layout);
  expect(other.draw).not.toHaveBeenCalled();
  expect(getContext).toHaveBeenCalledExactlyOnceWith("2d", { alpha: false });
  const { x, y, width, height } = layout.cells[1] as (typeof layout.cells)[number];
  // the second without a size: pixel for pixel
  expect(sample.draw.mock.calls).toEqual([
    [ctx, x, y, width, height],
    [own, 0, 0],
  ]);
  expect(replies.slice(-2)).toEqual([
    { type: "full", jobId: 2, frame: 1, png: bytes },
    { type: "strip", jobId: 2, png: Uint8Array.of(9) },
  ]);
});

it("compares a range by the project's frame numbers, on both sides", async () => {
  const layout = layoutOf(2, video, 2);
  const { ctx, own } = canvases(layout);
  const pairs = { ...layout, frames: [8] };
  give({ type: "export", jobId: 1, load, first: 7, video, pairs, ...limits });
  const w = workers[0] as Worker;
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(7);
  await vi.advanceTimersByTimeAsync(0);
  const picked = w.frame(8);
  await vi.advanceTimersByTimeAsync(0);
  expect(own.drawImage).toHaveBeenCalledExactlyOnceWith(picked, 0, 0);
  const sample = { draw: vi.fn() };
  exportSamples.mockImplementation(
    async ({ frames }: { frames: number[] }, visit: (f: number, s: object) => unknown) => {
      expect(frames).toEqual([1]);
      await visit(1, sample);
    },
  );
  vi.stubGlobal("ImageData", class {});
  const drawn = new Uint8Array(layout.width * layout.height * 4);
  give({ type: "compare", jobId: 2, every: false, first: 7, video, size: 5, pairs, drawn });
  await vi.advanceTimersByTimeAsync(0);
  expect(ctx.fillText.mock.calls.map(([label]) => label)).toEqual(["8 drawn", "8 MP4"]);
  expect(replies.filter((r) => r.type === "full")).toMatchObject([{ frame: 8 }, { frame: 8 }]);
});

it("ends neither the export nor the comparison when a capture at full size fails", async () => {
  const layout = layoutOf(2, video, 2);
  const { own } = canvases(layout);
  own.canvas.convertToBlob.mockRejectedValue(new Error("no memory"));
  give({
    type: "export",
    jobId: 1,
    load,
    first: 0,
    video,
    pairs: { ...layout, frames: [0] },
    ...limits,
  });
  const w = workers[0] as Worker;
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(0);
  await vi.advanceTimersByTimeAsync(0);
  w.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(replies.at(-1)).toMatchObject({ type: "done", jobId: 1, frames: 2 });
  await decode(layout);
  expect(own.canvas.convertToBlob).toHaveBeenCalledTimes(2);
  expect(replies.at(-1)).toEqual({ type: "strip", jobId: 2, png: Uint8Array.of(9) });
  expect(replies.some((r) => r.type === "full")).toBe(false);
});

/** A print canvas whose every pixel has the brightness of the number of frames drawn into it. */
function printContext() {
  const ctx = {
    fillStyle: "",
    imageSmoothingQuality: "",
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => ({
      data: new Uint8ClampedArray(PRINT_CANVAS * PRINT_CANVAS * 4).fill(
        ctx.drawImage.mock.calls.length,
      ),
    }),
    isContextLost: () => false,
  };
  return ctx;
}

it("prints every frame before encoding it, for main's check of the file", async () => {
  const print = printContext();
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext() {
        return print;
      }
    },
  );
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  const first = w.frame(0);
  await vi.advanceTimersByTimeAsync(0);
  w.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(print.drawImage).toHaveBeenNthCalledWith(1, first, 0, 0, PRINT_CANVAS, PRINT_CANVAS);
  expect(print.drawImage).toHaveBeenCalledBefore(encoder.addFrame);
  expect(print.drawImage).toHaveBeenCalledBefore(first.close);
  const done = replies.at(-1);
  expect.assert(done?.type === "done" && done.prints instanceof Uint8Array);
  expect(done.prints.length).toBe(2 * PRINT_BYTES);
  expect([done.prints[0], done.prints[PRINT_BYTES]]).toEqual([1, 2]);
});

it("prints the frames of a range from the file's frame 0 on, on both sides", async () => {
  canvases(layoutOf(2, video, 2));
  give({ type: "export", jobId: 1, load, first: 7, video, ...limits });
  const w = workers[0] as Worker;
  w.loaded();
  for (const frame of [7, 8]) {
    await vi.advanceTimersByTimeAsync(0);
    w.frame(frame);
  }
  await vi.advanceTimersByTimeAsync(0);
  exportSamples.mockImplementation(
    async ({ frames }: { frames: number[] }, visit: (f: number, s: object) => unknown) => {
      const draw = (c: { drawImage(): void }) => c.drawImage();
      for (const frame of frames) await visit(frame, { draw });
    },
  );
  give({ type: "compare", jobId: 2, every: true, first: 7, video, size: 5 });
  await vi.advanceTimersByTimeAsync(0);
  const printed = replies.flatMap((r) =>
    (r.type === "done" || r.type === "strip") && r.prints ? [r.prints] : [],
  );
  expect(printed.map((p) => [p.length, p[0], p[PRINT_BYTES]])).toEqual([
    [2 * PRINT_BYTES, 1, 2],
    [2 * PRINT_BYTES, 1, 2],
  ]);
});

it("prints no frame of a video too long for main to check frame by frame", async () => {
  const print = printContext();
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext() {
        return print;
      }
    },
  );
  // the instance host.js got after resetModules
  const { EXPORT_READS } = await import("../../src/worker/protocol.js");
  const reads = EXPORT_READS.reads;
  EXPORT_READS.reads = 2;
  try {
    const w = start();
    w.loaded();
    await vi.advanceTimersByTimeAsync(0);
    w.frame(0);
    await vi.advanceTimersByTimeAsync(0);
    w.frame(1);
    await vi.advanceTimersByTimeAsync(0);
  } finally {
    EXPORT_READS.reads = reads;
  }
  expect(print.drawImage).not.toHaveBeenCalled();
  expect(replies.at(-1)).toEqual({ type: "done", jobId: 1, frames: 2, clipErrors: [] });
});

it("keeps encoding if the optional comparison surface fails", async () => {
  const pairs = { ...layoutOf(2, video, 2), frames: [0] };
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext() {
        return null;
      }
    },
  );
  give({ type: "export", jobId: 1, load, first: 0, video, pairs, ...limits });
  const w = workers[0] as Worker;
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(0);
  await vi.advanceTimersByTimeAsync(0);
  w.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(replies.at(-1)).toEqual({ type: "done", jobId: 1, frames: 2, clipErrors: [] });
});

it.each([
  { type: "progress", done: 1, total: 2 },
  { type: "done", frames: 2 },
  { type: "fatal", blocked: true, message: "wrong" },
  { type: "loading", file: "other.ts" },
  { type: "drawing", clipId: "absent", component: "A", frame: 0 },
  { type: "loaded", components: [], problems: [] },
  { type: "irrelevant" },
  {
    type: "loaded",
    components: { A: { source: "project", props: {}, file: "other.ts" } },
    problems: [],
  },
  { type: "diag", msg: { type: "log", payload: { msg: "x".repeat(65536) } } },
])("stops a job on invalid $type data", (message) => {
  const w = start();
  w.say(message);
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: expect.stringContaining("invalid message"),
  });
  expect(replies.at(-1)).not.toHaveProperty("blocked");
  expect(w.terminate).toHaveBeenCalledOnce();
});
it("keeps worker error text inside quotes", () => {
  const w = start();
  w.say({ type: "fatal", message: "line\ntwo" });
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: expect.stringContaining('"line two"'),
  });
});
it("refuses a second load and a response for a different frame", async () => {
  const w = start();
  w.loaded();
  w.loaded();
  expect(replies.at(-1)).toMatchObject({ type: "fatal" });
  const next = start();
  next.loaded();
  await vi.advanceTimersByTimeAsync(0);
  const pic = new Picture();
  next.say({ type: "drew", frame: 0 });
  next.say({ type: "bitmap", frame: 1, bitmap: pic, clipErrors: [], clips: [] });
  expect(pic.close).toHaveBeenCalledOnce();
  expect(encoder.addFrame).not.toHaveBeenCalled();
  expect(replies.at(-1)).toMatchObject({ type: "fatal" });
});
it("checks clip membership even in the right draw phase", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.say({ type: "drawing", frame: 0, clipId: "other", component: "Other" });
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: expect.stringContaining("invalid message"),
  });
  expect(encoder.addFrame).not.toHaveBeenCalled();
});

it("refuses a duplicate bitmap while the previous frame is being encoded", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(0);
  const bitmap = new Picture();
  w.say({ type: "bitmap", frame: 0, bitmap, clipErrors: [], clips: [] });
  await vi.advanceTimersByTimeAsync(0);
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(encoder.addFrame).toHaveBeenCalledOnce();
  expect(replies.at(-1)).toMatchObject({ type: "fatal" });
});

it("closes a wrong-size frame without encoding", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  const pic = w.frame(0, new Picture(10, 20));
  expect(pic.close).toHaveBeenCalledOnce();
  expect(encoder.addFrame).not.toHaveBeenCalled();
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: expect.stringContaining("10x20"),
  });
});
it("does not finish if a frame is missing", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(0);
  await vi.advanceTimersByTimeAsync(1000);
  expect(encoder.finish).not.toHaveBeenCalled();
  expect(encoder.cancel).toHaveBeenCalledOnce();
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: expect.stringContaining("no progress"),
  });
});
it("closes a bitmap on encoder failure", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  encoder.addFrame.mockRejectedValueOnce(new Error("no codec"));
  const pic = w.frame(0);
  await vi.advanceTimersByTimeAsync(0);
  expect(pic.close).toHaveBeenCalledOnce();
  expect(encoder.cancel).toHaveBeenCalledOnce();
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: 'The video file couldn\'t be encoded ("no codec"). Try the export again.',
  });
});
it("doesn't blame the picture's encoder when the file can't be finished", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(0);
  await vi.advanceTimersByTimeAsync(0);
  // the sound's encoder can fail here too, and nothing says which it was
  encoder.finish.mockRejectedValueOnce(new Error("Flushing error."));
  w.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: 'The video file couldn\'t be encoded ("Flushing error."). Try the export again.',
  });
});
it("cancels while finalizing without publishing a late reply", async () => {
  const w = start();
  w.loaded();
  await vi.advanceTimersByTimeAsync(0);
  w.frame(0);
  await vi.advanceTimersByTimeAsync(0);
  let finish = () => {};
  encoder.finish.mockImplementationOnce(
    () =>
      new Promise<{ delay: number }>((r) => {
        finish = () => r({ delay: 0 });
      }),
  );
  w.frame(1);
  await vi.advanceTimersByTimeAsync(0);
  give({ type: "cancel", jobId: 1 });
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(encoder.cancel).toHaveBeenCalledOnce();
  expect(replies.some((m) => m.type === "done")).toBe(false);
});
it.each([
  new Uint8Array(),
  new Uint8Array(32 * 1024 * 1024 + 1),
  new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 32, 0, 0, 0, 16,
  ]),
])("refuses an undecodable PNG", async (png) => {
  vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("invalid")));
  give({ type: "render", jobId: 1, load, frame: 0, ...limits });
  const w = workers[0] as Worker;
  w.loaded();
  w.say({ type: "drew", frame: 0 });
  w.say({ type: "frame", frame: 0, png, bounds: {}, clipErrors: [] });
  await vi.advanceTimersByTimeAsync(0);
  expect(replies.at(-1)).toMatchObject({
    type: "fatal",
    message: expect.stringContaining("invalid picture"),
  });
});
