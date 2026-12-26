/**
 * Measuring a project's sound in the real render page: the same reading as the engine's meter gives
 * of the same mix made here. The page's job by itself: unit/host-measure.test.ts. Nothing is played.
 */
import {
  appendFileSync,
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { mixSound, resolveSound, SOUND_RATE, SoundMeter, sampleAtFrame } from "@kinetic/engine";
import type { Project } from "@kinetic/project";
import { afterAll, beforeAll, expect, it } from "vitest";
import { packReading, type SoundCheck, soundCheck } from "../../src/shared/sound-check.js";
import { beats } from "../helpers/beats.js";
import { type Driver, removeTestDir, startDriver } from "./electron-harness.js";

const root = mkdtempSync(join(tmpdir(), "kinetic-measure-sound-"));
const FPS = 30;
let driver: Driver;
beforeAll(async () => {
  driver = await startDriver();
});
afterAll(async () => {
  await driver?.quit();
  removeTestDir(root);
});

type Clip = { asset: string; from: number; duration: number; volume?: number };
interface Measured {
  check?: SoundCheck;
  error?: { name: string; message: string };
  problems?: { code: string; path: unknown[] }[];
  ms: number;
  progress: [number, number][];
  initial: number;
  peak: number;
}
function projectOf(clips: Clip[], durationFrames: number, more: object[] = []) {
  const dir = mkdtempSync(join(root, "p-"));
  mkdirSync(join(dir, "assets"));
  const ids = [...new Set(clips.map(({ asset }) => asset))];
  const json = {
    schemaVersion: 3,
    settings: { width: 64, height: 64, fps: FPS, durationFrames, background: "#204060" },
    assets: [...more, ...ids.map((id) => ({ id, type: "audio", path: `assets/${id}.wav` }))],
    tracks: clips.map((clip, i) => ({
      id: `t${i}`,
      name: `Sound ${i}`,
      kind: "audio",
      clips: [{ id: `c${i}`, ...clip }],
    })),
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify(json));
  return {
    dir,
    json: json as unknown as Project,
    file: (id: string) => join(dir, "assets", `${id}.wav`),
  };
}
const measure = (dir: string, more: object = {}) =>
  driver.call<Measured>({ cmd: "measure-sound", dir, ...more });

it("reads what the engine's meter does, with a picture missing, and names a sound that is gone", async () => {
  const { file, samples, rate } = beats(4, 44_100, 2, 0.2);
  const picture = { id: "i", type: "image", path: "assets/gone.png" };
  // clips in its first two seconds, silent in the third
  const clips = [
    { asset: "beat", from: 0, duration: 60, volume: 2 },
    { asset: "beat", from: 90, duration: 30, volume: 0.5 },
  ];
  const made = projectOf(clips, 120, [picture]);
  writeFileSync(made.file("beat"), file);
  const read = (from: number, to: number) => {
    const side = Float32Array.from(
      { length: to - from },
      (_, i) => samples[(from + i) % rate] ?? 0,
    );
    return [side, side];
  };
  const { uncut } = mixSound(
    resolveSound(made.json as never),
    new Map([["beat", { rate, read }]]),
    0,
    sampleAtFrame(120, FPS),
  );
  const meter = new SoundMeter(FPS);
  meter.add(uncut.left, uncut.right);
  const want = soundCheck(made.json, { reading: packReading(meter.finish()), broken: [] });
  expect(want.sound?.clipped.count).toBeGreaterThan(0);
  expect(want.sound?.silent.stretches).toEqual([{ from_frame: 60, to_frame: 89 }]);
  const got = await measure(made.dir);
  expect(got.check, JSON.stringify(got)).toEqual(want);

  rmSync(made.file("beat"));
  expect(await measure(made.dir)).toMatchObject({
    error: { name: "RenderBlockedError" },
    problems: [{ code: "missing-asset-file", path: ["assets", 1, "path"] }],
  });
});

it("names a damaged sound even when another file is missing", async () => {
  const clips = ["gone", "bad"].map((asset) => ({ asset, from: 0, duration: 1 }));
  const made = projectOf(clips, 1);
  writeFileSync(made.file("bad"), "not a sound");
  expect(await measure(made.dir)).toMatchObject({
    error: { name: "RenderBlockedError" },
    problems: [
      { code: "missing-asset-file", path: ["assets", 0, "path"] },
      { code: "unreadable-asset-file", path: ["assets", 1, "path"] },
    ],
  });
});

function withOutside(...ids: string[]) {
  const clips = ["outside", ...ids].map((asset) => ({ asset, from: 0, duration: 1 }));
  const made = projectOf(clips, 1);
  const assets = made.json.assets.map((a) =>
    a.id === "outside" ? { ...a, path: "../outside.wav" } : a,
  );
  writeFileSync(join(made.dir, "project.json"), JSON.stringify({ ...made.json, assets }));
  return made;
}

it("keeps the path refusal and lists the other unusable sounds just once", async () => {
  const made = withOutside("bad", "gone");
  writeFileSync(made.file("bad"), "not a sound");
  const got = await measure(made.dir);
  expect(got.check).toBeUndefined();
  expect(got.problems).toMatchObject([
    { code: "schema", message: expect.stringMatching(/inside.*outside\.wav/) },
    { code: "missing-asset-file", message: expect.stringContaining("gone.wav") },
    { code: "unreadable-asset-file", message: expect.stringContaining("bad.wav") },
  ]);
  expect(JSON.stringify(got)).not.toContain(made.dir);
});

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "names a sound it can stat but can't open, and measures once access returns",
  async () => {
    const made = projectOf([{ asset: "beat", from: 0, duration: 30 }], 30);
    const file = made.file("beat");
    writeFileSync(file, beats(1, SOUND_RATE).file);
    chmodSync(file, 0o000);
    try {
      const got = await measure(made.dir);
      expect(got.check).toBeUndefined();
      expect(got).toMatchObject({
        error: { name: "RenderBlockedError" },
        problems: [
          {
            code: "unreadable-asset-file",
            message: expect.stringMatching(/beat\.wav.*permission denied.*measure again/i),
          },
        ],
      });
      expect(JSON.stringify(got)).not.toContain(made.dir);
      const mixed = withOutside("beat");
      linkSync(file, mixed.file("beat"));
      expect((await measure(mixed.dir)).problems).toMatchObject([
        { code: "schema", message: expect.stringMatching(/inside.*outside\.wav/) },
        {
          code: "unreadable-asset-file",
          message: expect.stringMatching(/beat\.wav.*permission denied/i),
        },
      ]);
    } finally {
      chmodSync(file, 0o600);
    }
    expect((await measure(made.dir)).check?.sound?.clips).toBe(1);
  },
);

it("tells how far it is where no clip plays, stops at once, and then measures again", async () => {
  const made = projectOf([{ asset: "beat", from: 0, duration: 30 }], 3600 * FPS);
  writeFileSync(made.file("beat"), beats(1, SOUND_RATE).file);
  const stopped = await measure(made.dir, { abort: true });
  expect(stopped, JSON.stringify(stopped)).toMatchObject({
    error: { name: "AbortError" },
    progress: [[expect.any(Number), 3600]],
  });
  const { check, progress, ms } = await measure(made.dir);
  expect(check?.sound?.silent).toMatchObject({ count: 1 });
  expect(progress.length).toBeGreaterThan(1);
  expect(progress.length).toBeLessThanOrEqual(ms / 100);
});

/** By hand, for the numbers in docs/guide/rendering.md: `KINETIC_SOUND_STRESS=1`. */
it.skipIf(!process.env.KINETIC_SOUND_STRESS).each([1, 8])(
  "measures an hour with %i clips at once",
  async (count) => {
    // a fresh app: one that has worked before uses that memory again
    await driver.quit();
    driver = await startDriver();
    const seconds = 3600;
    const clips = Array.from({ length: count }, (_, i) => ({
      asset: `s${i}`,
      from: 0,
      duration: seconds * FPS,
      volume: 1 / count,
    }));
    const made = projectOf(clips, seconds * FPS);
    const { file } = beats(60, 44_100, 2, 0.2);
    const first = made.file("s0");
    file.writeUInt32LE(36 + (file.length - 44) * (seconds / 60), 4);
    file.writeUInt32LE((file.length - 44) * (seconds / 60), 40);
    writeFileSync(first, file);
    for (let minute = 1; minute < seconds / 60; minute++) appendFileSync(first, file.subarray(44));
    // files of their own to Kinetic, once on the disk
    for (let i = 1; i < count; i++) linkSync(first, made.file(`s${i}`));
    const load = loadavg()[0];
    const r = await measure(made.dir, { memory: true });
    truncateSync(first);
    expect(r.check?.sound, JSON.stringify(r).slice(0, 2000)).toMatchObject({ clips: count });
    const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
    console.info(
      `sound check, ${seconds} s, ${count} clips: ${r.ms} ms, page ${mb(r.initial)} MB before, ${mb(r.peak)} MB at the peak, load ${load?.toFixed(1)} before and ${loadavg()[0]?.toFixed(1)} after, ${JSON.stringify(r.check?.sound?.loudness_lufs)} LUFS`,
    );
  },
  30 * 60_000,
);
