import type { SoundReading } from "@kinetic/engine";
import type { Project } from "@kinetic/project";
import { expect, it } from "vitest";
import {
  packReading,
  soundCheck,
  soundCheckSchema,
  soundKey,
} from "../../src/shared/sound-check.js";

const clip = { id: "c", asset: "s", from: 0, duration: 60, volume: 0.5 };
const project = (o: { clip?: object; track?: object; settings?: object; tracks?: object[] } = {}) =>
  ({
    schemaVersion: 3,
    settings: {
      width: 16,
      height: 16,
      fps: 30,
      durationFrames: 90,
      background: "#000",
      ...o.settings,
    },
    assets: [
      { id: "s", type: "audio", path: "assets/song.wav" },
      { id: "other", type: "audio", path: "other.wav" },
    ],
    tracks: [
      { id: "a", name: "A", kind: "audio", clips: [{ ...clip, ...o.clip }], ...o.track },
      ...(o.tracks ?? []),
    ],
  }) as unknown as Project;
const reading = (o: Partial<SoundReading> = {}) =>
  packReading({
    loudness: -15.849,
    truePeak: { level: -0.35001, frame: 12 },
    silent: [],
    clipped: [],
    ...o,
  });
const answer = (o?: Partial<SoundReading>, durationFrames = 90) => {
  const check = soundCheck(project({ settings: { durationFrames } }), {
    reading: reading(o),
    broken: [],
  });
  expect(soundCheckSchema.parse(check)).toEqual(check);
  return check;
};

it("rounds to one decimal, and never to -0", () => {
  expect(answer()).toEqual({
    frames: 90,
    fps: 30,
    sound: {
      clips: 1,
      loudness_lufs: -15.8,
      true_peak: { dbtp: -0.4, frame: 12 },
      silent: { count: 0, frames: 0, stretches: [] },
      clipped: { count: 0, frames: 0, stretches: [] },
    },
  });
  expect(answer({ truePeak: { level: -0.04, frame: 0 } }).sound?.true_peak?.dbtp).toBe(0);
});

it("gives every stretch in time order, each with its last frame", () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ start: 3 * i, end: 3 * i + 2 }));
  const { sound } = answer({ silent: [{ start: 5, end: 6 }], clipped: many }, 150);
  expect(sound?.silent).toEqual({
    count: 1,
    frames: 1,
    stretches: [{ from_frame: 5, to_frame: 5 }],
  });
  expect(sound?.clipped).toMatchObject({ count: 50, frames: 100 });
  expect(sound?.clipped.stretches).toEqual(
    many.map(({ start }) => ({ from_frame: start, to_frame: start + 1 })),
  );
});

it("tells no sound from digital silence", () => {
  const none = soundCheck(project({ track: { muted: true } }), null);
  expect(soundCheckSchema.parse(none)).toEqual({ frames: 90, fps: 30, sound: null });
  const silent = [{ start: 0, end: 90 }];
  expect(answer({ loudness: null, truePeak: null, silent }).sound).toMatchObject({
    clips: 1,
    loudness_lufs: null,
    true_peak: null,
    silent: { count: 1, frames: 90 },
  });
});

it("keeps exact frame numbers for sparse readings past 32 bits", () => {
  const start = 2 ** 33 + 1;
  const measured = {
    reading: reading({ silent: [{ start: 0, end: start }], clipped: [{ start, end: start + 4 }] }),
    broken: [],
  };
  const { sound } = soundCheck(project({ settings: { durationFrames: start + 4 } }), measured);
  expect(sound?.silent.stretches).toEqual([{ from_frame: 0, to_frame: start - 1 }]);
  expect(sound?.clipped.stretches).toEqual([{ from_frame: start, to_frame: start + 3 }]);
});

it("names a clip whose sound broke off, by its own name or its file's", () => {
  const broken = [{ clipId: "c", asset: "s", frame: 30 }];
  const named = (name?: string) =>
    soundCheck(project({ clip: { name } }), { reading: reading(), broken }).sound?.broken;
  expect(named()).toEqual([{ clip_id: "c", clip_name: "song.wav", from_frame: 30 }]);
  expect(named("Intro")).toEqual([{ clip_id: "c", clip_name: "Intro", from_frame: 30 }]);
});

it("has a key that changes with what is heard, and with nothing else", () => {
  const tokens = { s: "1", other: "1" };
  const key = soundKey(project(), tokens);
  const picture = { id: "v", name: "V", kind: "visual", clips: [] };
  for (const same of [
    soundKey(project({ clip: { name: "Renamed" } }), tokens),
    soundKey(project({ track: { name: "Renamed", locked: true } }), tokens),
    soundKey(project({ tracks: [picture], settings: { width: 32 } }), tokens),
    soundKey(project(), { ...tokens, other: "2" }),
  ])
    expect(same).toBe(key);
  const others = [
    soundKey(project({ clip: { volume: 1 } }), tokens),
    soundKey(project({ clip: { from: 1 } }), tokens),
    soundKey(project({ clip: { offset: 1 } }), tokens),
    soundKey(project({ clip: { duration: 59 } }), tokens),
    soundKey(project({ clip: { asset: "other" } }), tokens),
    soundKey(project({ track: { muted: true } }), tokens),
    soundKey(project({ settings: { fps: 25 } }), tokens),
    soundKey(project({ settings: { durationFrames: 91 } }), tokens),
    soundKey(project(), { ...tokens, s: "2" }),
  ];
  expect(new Set([key, ...others]).size).toBe(others.length + 1);
});
