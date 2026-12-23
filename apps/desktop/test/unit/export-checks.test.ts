/** Room for an export and its words (#442). When they are asked: render-failures.test.ts. */
import { truncateSync, writeFileSync } from "node:fs";
import { rm, statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { QUALITY_HIGH } from "mediabunny";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkSpace,
  checkWarnings,
  estimatedBytes,
  framesAt,
  type HeardSound,
  noEncoder,
  soundFacts,
  soundLine,
  soundOf,
} from "../../src/main/export-checks.js";
import { PARTIAL_TAG } from "../../src/main/export-partial.js";
import { freeBytes } from "../../src/main/free-space.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  statfs: vi.fn(),
}));
const disk = (bavail: number, bsize = 1000, blocks = 1e9) =>
  vi.mocked(statfs).mockResolvedValue({ bavail, bsize, blocks } as never);

const video = { width: 1080, height: 1920, fps: 30, total: 1800 };
let out: string;
beforeEach(() => {
  out = join(realTempDir("kinetic-export-checks-"), "a.mp4");
});
afterEach(() => rm(dirname(out), { recursive: true, force: true }));

it("estimates as Mediabunny's own bitrate does", () => {
  const its = QUALITY_HIGH as unknown as {
    _toVideoBitrate(codec: string, width: number, height: number): number;
  };
  for (const [width, height, megabytes] of [
    [1080, 1920, 46],
    [1280, 720, 21],
    [3840, 2160, 171],
  ] as const) {
    const bytes = estimatedBytes({ ...video, width, height });
    expect(Math.round(bytes / 1e6)).toBe(megabytes);
    // it rounds up to a whole kilobit
    expect(Math.abs((bytes * 8) / 60 - its._toVideoBitrate("avc", width, height))).toBeLessThan(
      1001,
    );
  }
  expect(estimatedBytes({ ...video, total: 180 })).toBeCloseTo(estimatedBytes(video) / 10, -1);
});

it("refuses under the reserve, warns under the estimate, asking the target's own drive", async () => {
  disk(499_999);
  await expect(checkSpace(out, video)).rejects.toMatchObject({
    refusal: { code: "export.noSpace", field: "out_file" },
  });
  expect(statfs).toHaveBeenLastCalledWith(dirname(out));
  disk(500_000);
  const space = await checkSpace(out, video);
  expect(space).toEqual({ free: 500e6, estimate: estimatedBytes(video) });
  expect(space && checkWarnings({ space })).toEqual([
    expect.stringMatching(/500 MB free.*about 45 MB/),
  ]);
  disk(600_000);
  expect(await checkSpace(out, video)).toBeUndefined();
});

it("counts the leftover the export removes first, never the video it replaces", async () => {
  disk(499_000);
  writeFileSync(out, Buffer.alloc(3e6));
  await expect(checkSpace(out, video)).rejects.toThrow("499 MB");
  // a user's file of that name is not removed, so it is no room
  writeFileSync(`${out}.partial`, Buffer.alloc(3e6, 1));
  await expect(checkSpace(out, video)).rejects.toThrow("499 MB");
  // no process has that id
  writeFileSync(`${out}.partial`, `${"x".repeat(3e6)}\n${PARTIAL_TAG}4294967295\n`);
  expect(await checkSpace(out, video)).toMatchObject({ free: expect.any(Number) });
  truncateSync(`${out}.partial`, 0);
});

it("takes no answer, or one that makes no sense, for unknown", async () => {
  for (const [bavail, bsize, blocks] of [
    [0, 1000, 0],
    [0, 0, 1e9],
    [-1, 1000, 1e9],
    [Number.NaN, 1000, 1e9],
    [Number.POSITIVE_INFINITY, 1000, 1e9],
  ] as const) {
    disk(bavail, bsize, blocks);
    expect(await freeBytes("/x")).toBeUndefined();
    expect(await checkSpace(out, video)).toBeUndefined();
  }
  vi.mocked(statfs).mockRejectedValue(new Error("ENOSYS"));
  expect(await checkSpace(out, video)).toBeUndefined();
  disk(0);
  expect(await freeBytes("/x")).toBe(0);
});

it("says that an odd size is the project's, not the computer's", () => {
  expect(noEncoder({ ...video, width: 1081 }).refusal.message).toContain("1081 × 1920");
  const both = noEncoder({ ...video, width: 1081, height: 1921 }).refusal;
  expect(both.fix).toBe("Make the project's width and height even numbers. Then export again.");
  expect(noEncoder(video).refusal.message).toContain("1080 × 1920 px at 30 fps");
});

it("counts the sound's own bytes: 1.4 MB a minute", () => {
  expect(estimatedBytes(video, true) - estimatedBytes(video)).toBeCloseTo(1.44e6, -1);
});

const heard = (clips: object[], track: object = {}, durationFrames: number | "fit" = 30) =>
  ({
    settings: { fps: 30, durationFrames },
    tracks: [{ kind: "audio", clips, ...track }],
  }) as never;
const clip = (extra: object = {}) => ({ id: "a", asset: "x", from: 0, duration: 5, ...extra });

it("gives an export the clips heard in its frames, from the first frame's sample", () => {
  const sounds = heard([clip(), clip({ id: "b", from: 9 })]);
  const ids = (first: number, last: number) =>
    soundOf(sounds, { first, last })?.items.map((i) => i.clipId);
  expect(soundOf(sounds)).toMatchObject({ start: 0, length: 48_000, items: [{}, {}] });
  expect(soundOf(sounds, { first: 4, last: 6 })).toMatchObject({ start: 6400, length: 4800 });
  expect([ids(0, 8), ids(4, 4), ids(4, 9), ids(13, 29)]).toEqual([["a"], ["a"], ["a", "b"], ["b"]]);
  expect([ids(5, 8), ids(14, 29)]).toEqual([undefined, undefined]);
});

it.each([
  ["without clips", heard([])],
  ["with its sound muted", heard([clip()], { muted: true })],
  ["with its sound disabled", heard([clip({ enabled: false })])],
  ["with its volume at 0", heard([clip({ volume: 0 })])],
  ["with its sound after the end", heard([clip({ from: 30 })])],
])("gives a project %s no sound track", (_, silent) => {
  expect(soundOf(silent)).toBeUndefined();
});

const AS_MIXED: HeardSound = { silent: false, wronglySilent: false, unlike: [] };

it("says what went into the sound, and names what broke", () => {
  const broken = [{ clipId: "a", asset: "x", frame: 75 }];
  const sound = { clips: 2, cut: 1, broken, heard: AS_MIXED };
  expect(soundFacts(sound)).toEqual({ clips: 2, cut_samples: 1, silent: false, unlike_mix: [] });
  expect(soundLine(soundFacts(sound))).toBe(
    "It has the sound of 2 audio clips. 1 sample was too loud and cut off at full level. Read back from the file, nothing unlike the mix was found.",
  );
  expect(soundLine(soundFacts({ ...sound, clips: 1, cut: 0, heard: null }))).toBe(
    "It has the sound of 1 audio clip.",
  );
  expect(soundFacts(null)).toBeNull();
  expect(soundLine(null)).toContain("no sound track");
  const [told, ...more] = checkWarnings({ sound });
  expect(more).toEqual([]);
  for (const word of ['"a"', '"x"', "frame 75"]) expect(told).toContain(word);
});

it("says what was read back of the sound, and that it wasn't", () => {
  const told = (heard: HeardSound | null, more: object = {}) => {
    const sound = { clips: 1, cut: 0, broken: [], heard };
    return { ...soundFacts(sound), says: checkWarnings({ sound, ...more }) };
  };
  const wrong = {
    ...AS_MIXED,
    unlike: [
      { first: 30, last: 59 },
      { first: 90, last: 92 },
    ],
  };
  expect(told(wrong)).toMatchObject({
    silent: false,
    unlike_mix: [
      { from_frame: 30, to_frame: 59 },
      { from_frame: 90, to_frame: 92 },
    ],
    says: [expect.stringMatching(/isn't what was mixed in 2 places, first at frame 30/)],
  });
  // agents and the command line hear of a silence in the same words, wrong or as in the project
  for (const wronglySilent of [true, false])
    expect(told({ silent: true, wronglySilent, unlike: [] })).toEqual({
      ...{ clips: 1, cut_samples: 0, silent: true, unlike_mix: [] },
      says: [expect.stringContaining("Nothing can be heard")],
    });
  expect(told(null)).toMatchObject({
    silent: null,
    unlike_mix: null,
    says: [expect.stringContaining("couldn't be read back")],
  });
  // one warning, and none about the encoder's test once the file itself was heard
  expect(told(null, { soundUnchecked: true }).says).toHaveLength(1);
  expect(told(AS_MIXED, { soundUnchecked: true }).says).toEqual([]);
});

it.each([
  [
    30,
    100,
    40,
    [0, 1, 5],
    [
      [40, 45],
      [55, 57],
    ],
  ],
  // a frame longer than a moment, one shorter, and a last moment that ends with the video
  [1, 3, 0, [12, 13, 25], [[1, 2]]],
  [
    240,
    100,
    0,
    [1, 4],
    [
      [24, 47],
      [96, 99],
    ],
  ],
  [7, 10, 5, [13], [[14, 14]]],
])("gives moments as the project's frames at %i fps", (fps, total, first, moments, spans) => {
  const found = framesAt(moments, first, { ...video, fps, total });
  expect(found.map((s) => [s.first, s.last])).toEqual(spans);
});
