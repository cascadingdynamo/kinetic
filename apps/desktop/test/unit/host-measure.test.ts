/** The render page's `measure` job: its real mix and meter over sounds made here. Main's side:
    render-failures.test.ts. In the app: integration/measure-sound.test.ts. */
import {
  jsonBytes,
  mixSound,
  resolveSound,
  SOUND_RATE,
  SoundMeter,
  sampleAtFrame,
} from "@kinetic/engine";
import type { Project } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { packReading, soundCheck } from "../../src/shared/sound-check.js";
import { MAX_REPLY_BYTES } from "../../src/shared/worker-messages.js";
import { HEARTBEAT_INTERVAL_MS, type HostJob, type HostReply } from "../../src/worker/protocol.js";
import { pieceOf, soundWorker, wavFile, wavSample } from "../helpers/sound-bytes.js";

const FPS = 30;
const RATE = 44_100;
const files: Record<string, Buffer> = {
  a: wavFile(3 * RATE, { rate: RATE, channels: 2 }),
  // says 3 s and has 1
  cut: wavFile(3 * RATE, { rate: RATE }).subarray(0, 44 + 2 * RATE),
  junk: Buffer.from("this is no sound at all, whatever its name says"),
};
const assets = Object.keys({ ...files, gone: 0 }).map((id) => ({ id, path: `${id}.wav` }));
type Clip = { asset: string; from: number; duration: number; volume?: number };
const soundOf = (clips: Clip[], durationFrames: number) => {
  const project = {
    settings: { fps: FPS, durationFrames },
    tracks: clips.map((clip, i) => ({
      id: `t${i}`,
      kind: "audio",
      clips: [{ id: `c${i}`, ...clip }],
    })),
  };
  return {
    items: resolveSound(project as never),
    start: 0,
    length: sampleAtFrame(durationFrames, FPS),
  };
};
type Sound = ReturnType<typeof soundOf>;

let replies: HostReply[] = [];
let firstProgress: PromiseWithResolvers<void>;
let give: (job: HostJob) => void;
let started = 0;
let ended = 0;
let hangs = false;
const measure = (sound: Sound, stallTimeoutMs = 5000) =>
  give({ type: "measure", jobId: 1, sound, fps: FPS, assets, stallTimeoutMs });
const last = () => replies.at(-1);
const answer = async (sound: Sound, stallTimeoutMs?: number) => {
  measure(sound, stallTimeoutMs);
  await vi.waitFor(() => expect(last()?.type).toMatch(/measured|fatal/), 5000);
  // one answer, and its files are closed
  await new Promise((done) => setTimeout(done, 10));
  expect(replies.filter((r) => r.type === "measured" || r.type === "fatal")).toHaveLength(1);
  expect(ended).toBe(started);
  return last();
};
beforeEach(async () => {
  // Each import starts a heartbeat that would otherwise keep running in the next test.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  vi.resetModules();
  replies = [];
  firstProgress = Promise.withResolvers<void>();
  started = 0;
  ended = 0;
  hangs = false;
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        const worker = soundWorker();
        const { terminate } = worker;
        started++;
        if (hangs) worker.postMessage = () => {};
        worker.terminate = () => {
          ended++;
          terminate();
        };
        // biome-ignore lint/correctness/noConstructorReturn: it stands in for the page's Worker
        return worker;
      }
    },
  );
  vi.stubGlobal("window", {
    addEventListener: () => {},
    hostApi: {
      onJob: (cb: typeof give) => {
        give = cb;
      },
      reply: (m: HostReply) => {
        if (m.type !== "heartbeat") replies.push(m);
        if (m.type === "measuring") firstProgress.resolve();
      },
      sound: async (_: number, asset: string, at: number, length: number) => {
        await new Promise((go) => setImmediate(go));
        const file = files[asset];
        return file ? pieceOf(file, at, length, asset === "cut" ? 3 : 0) : { reason: "missing" };
      },
      diagnostics: vi.fn(),
    },
  });
  await import("../../src/host/host.js");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reads what the meter does of the whole mix at once, before it is cut off", async () => {
  const sound = soundOf(
    [
      { asset: "a", from: 0, duration: 60, volume: 1.5 },
      { asset: "a", from: 80, duration: 70, volume: 0.4 },
    ],
    160,
  );
  const sides = [0, 1].map((c) =>
    Float32Array.from({ length: 3 * RATE }, (_, i) => wavSample(i, c) / 32768),
  );
  const read = (from: number, to: number) => sides.map((side) => side.subarray(from, to));
  const readers = new Map([["a", { rate: RATE, read }]]);
  const { uncut } = mixSound(sound.items, readers, 0, sound.length);
  const meter = new SoundMeter(FPS);
  meter.add(uncut.left, uncut.right);
  const reading = meter.finish();
  expect(reading.clipped.length).toBeGreaterThan(0);
  expect(reading.silent).toHaveLength(1);
  expect(await answer(sound)).toEqual({
    type: "measured",
    jobId: 1,
    reading: packReading(reading),
    broken: [],
  });
});

it("reads digital silence", async () => {
  files.quiet = wavFile(RATE, { rate: RATE }).fill(0, 44);
  expect(await answer(soundOf([{ asset: "quiet", from: 0, duration: 30 }], 45))).toMatchObject({
    reading: { loudness: null, truePeak: null, silent: [0, 45], clipped: [] },
  });
});

it("fits three hours of alternate clipped frames at 240 fps in one reply", async () => {
  const durationFrames = 3 * 3600 * 240;
  const count = durationFrames / 2;
  // Run the real job and reply with a long reading, without mixing hours of audio.
  const { SoundMeter } = await import("@kinetic/engine");
  vi.spyOn(SoundMeter.prototype, "finish").mockReturnValue({
    loudness: null,
    truePeak: { level: 1, frame: 0 },
    silent: [],
    clipped: Array.from({ length: count }, (_, i) => ({ start: i * 2, end: i * 2 + 1 })),
  });
  const clip = { asset: "a", from: 0, duration: 1 };
  const reply = await answer(soundOf([clip], 1));
  expect.assert(reply?.type === "measured");
  expect(jsonBytes(reply, MAX_REPLY_BYTES)).toBeLessThanOrEqual(MAX_REPLY_BYTES);
  const project = {
    settings: { fps: 240, durationFrames },
    tracks: [{ kind: "audio", clips: [{ ...clip, id: "c0" }] }],
  } as Project;
  const found = soundCheck(project, reply).sound?.clipped;
  expect(found?.count).toBe(count);
  expect(found?.frames).toBe(count);
  expect(
    found?.stretches.every(
      ({ from_frame, to_frame }, i) => from_frame === i * 2 && to_frame === i * 2,
    ),
  ).toBe(true);
});

it("names every sound that can't be used, and gives no numbers", async () => {
  const clips = ["gone", "a", "junk"].map((asset) => ({ asset, from: 0, duration: 30 }));
  const told = await answer(soundOf(clips, 30));
  expect(told).toMatchObject({ type: "fatal", blocked: true, sounds: true });
  const { problems = [] } = told as { problems?: { message: string }[] };
  expect(problems).toMatchObject([
    { code: "unreadable-asset-file", path: ["assets", 2, "path"] },
    { code: "missing-asset-file", path: ["assets", 3, "path"] },
  ]);
  for (const { message } of problems) expect(message).not.toMatch(/export/i);
});

it("measures a sound that breaks off as an export plays it, and says where", async () => {
  expect(await answer(soundOf([{ asset: "cut", from: 0, duration: 90 }], 90))).toMatchObject({
    type: "measured",
    // its last sample is heard a little into frame 30, as every sound that is mixed from 44,100 Hz
    reading: { silent: [31, 90] },
    broken: [{ clipId: "c0", asset: "cut", frame: 30 }],
  });
});

/** A minute with a clip in its first second only, on a computer where each look at the clock is 30 ms
    after the one before. */
const mostlyEmpty = () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => {
    now += 30;
    return now;
  });
  return soundOf([{ asset: "a", from: 0, duration: 30 }], 60 * FPS);
};

it("lets the page breathe where no clip plays, and tells how far it is", async () => {
  vi.useRealTimers();
  const sound = mostlyEmpty();
  let turns = 0;
  const turn = setInterval(() => turns++, 0);
  onTestFinished(() => clearInterval(turn));
  await answer(sound);
  const told = replies.flatMap((r) => (r.type === "measuring" ? [r] : []));
  expect(told.length).toBeGreaterThan(10);
  expect(turns).toBeGreaterThan(10);
  expect(told.every(({ done, total }, i) => total === 60 && done > (told[i - 1]?.done ?? 0))).toBe(
    true,
  );
  expect(sound.length / SOUND_RATE).toBe(60);
});

it("hears a cancel where no clip plays, and says nothing more", async () => {
  const job = vi.spyOn(await import("../../src/host/measure.js"), "measureSound");
  measure(mostlyEmpty());
  await firstProgress.promise;
  give({ type: "cancel", jobId: 1 });
  vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
  await expect(job.mock.results[0]?.value).rejects.toMatchObject({ name: "AbortError" });
  expect(replies.map((r) => r.type)).toEqual(["ready", "measuring"]);
  expect(ended).toBe(started);
});

it("hears a cancel while it waits for a sound", async () => {
  hangs = true;
  measure(soundOf([{ asset: "a", from: 0, duration: 30 }], 30), 50);
  await vi.waitFor(() => expect(started).toBe(1));
  give({ type: "cancel", jobId: 1 });
  await new Promise((done) => setTimeout(done, 100));
  expect(ended).toBe(1);
  expect(last()).toEqual({ type: "ready" });
});

it("ends when a sound's worker does nothing", async () => {
  hangs = true;
  expect(await answer(soundOf([{ asset: "a", from: 0, duration: 30 }], 30), 50)).toEqual({
    type: "fatal",
    jobId: 1,
    message: "measuring made no progress for 50 ms while reading a sound",
  });
});
