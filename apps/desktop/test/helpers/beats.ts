/** A sound with a beat every second, and where those beats are in a video that was made with it. */
import {
  mixSound,
  resolveSound,
  SOUND_RATE,
  type SoundReader,
  sampleAtFrame,
} from "@kinetic/engine";
import { wavFile } from "./sound-bytes.js";

/** A sound with a short click at the start of every second, on each channel, over a tone as loud as
    `tone`. `samples`: one second. */
export function beats(seconds: number, rate: number, channels = 1, tone = 0) {
  const n = Math.round(rate / 2000);
  const samples = Float32Array.from({ length: rate }, (_, i) => {
    const click = i < n ? 0.5 * Math.sin((Math.PI * i) / n) : 0;
    // whole waves, so that every second goes on where the one before it ended
    const under = tone * Math.sin((2 * Math.PI * 440 * i) / rate);
    return Math.round((click + under) * 32768) / 32768;
  });
  const one = wavFile(rate, { rate, channels });
  for (const [i, x] of samples.entries())
    for (let c = 0; c < channels; c++) one.writeInt16LE(x * 32768, 44 + 2 * (i * channels + c));
  const file = Buffer.concat([one.subarray(0, 44), ...Array(seconds).fill(one.subarray(44))]);
  file.writeUInt32LE(file.length - 8, 4);
  file.writeUInt32LE(file.length - 44, 40);
  return { file, samples, rate };
}

const [AROUND, LENGTH] = [2100, 200];
/** The samples to decode, from where and how many, to look for the beat at sample `at`. */
export const around = (at: number): [from: number, length: number] => [
  at - AROUND,
  2 * AROUND + LENGTH,
];

/** A beat of a video, on one side: how many samples it is from where the engine's mix has it, and
    how loud it is (1: as mixed). */
export interface Beat {
  at: number;
  side: number;
  off: number;
  level: number;
}

/** The beats at the samples `places` of a video that starts at the project's frame `first`.
    `sounds`: a second of each sound, repeated. `decoded`: both sides `around` each place. */
export function findBeats(
  project: Parameters<typeof resolveSound>[0],
  sounds: Record<string, { samples?: Float32Array; rate?: number }>,
  first: number,
  places: readonly number[],
  decoded: readonly (readonly number[][])[],
): Beat[] {
  const readers = new Map(
    Object.entries(sounds).map(([id, { samples = new Float32Array(), rate = 0 }]) => [
      id,
      {
        rate,
        read: (a, b) => [
          Float32Array.from({ length: Math.max(0, b - a) }, (_, i) => samples[(a + i) % rate] ?? 0),
        ],
      } satisfies SoundReader,
    ]),
  );
  const start = sampleAtFrame(first, project.settings.fps);
  return places.flatMap((at, n) => {
    const mix = mixSound(resolveSound(project), readers, start + at - 20, LENGTH);
    return [mix.left, mix.right].map((want, side) => {
      const got = decoded[n]?.[side] ?? [];
      const power = want.reduce((sum, x) => sum + x * x, 0);
      if (power <= 0.1) throw new Error(`the mix has no beat at ${at}, side ${side}`);
      let [off, most] = [Number.NaN, 0];
      for (let by = 0; by <= 2 * AROUND; by++) {
        const sum = want.reduce((s, x, i) => s + x * (got[by + i] ?? 0), 0);
        if (sum > most) [off, most] = [by - AROUND + 20, sum];
      }
      return { at, side, off, level: most / power };
    });
  });
}
export const inPlace = ({ off, level }: Pick<Beat, "off" | "level">) =>
  Math.abs(off) <= 1 && level > 0.9 && level < 1.1;

/** Whether the sound lasts as long as the picture, both in seconds: up to two packets more. */
export const lastsAs = (sound: number, picture: number) =>
  sound >= picture - 1.5 / SOUND_RATE && sound - picture <= 2048 / SOUND_RATE;
