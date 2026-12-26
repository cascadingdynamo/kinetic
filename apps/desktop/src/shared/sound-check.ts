/** What measuring a project's sound tells: one answer for the app, agents and the command line. */
import { type FrameStretch, projectLength, resolveSound, type SoundReading } from "@kinetic/engine";
import type { Project } from "@kinetic/project";
import { z } from "zod";
import type { BrokenSound, PackedReading } from "../worker/protocol.js";
import { clipName } from "./clip-name.js";

const frame = z.int().nonnegative();
/** All of them, in time order. `count` and `frames` are of all, also where someone shows a part.
    `to_frame` is the last frame of the stretch. */
const stretches = z.strictObject({
  count: frame,
  frames: frame,
  stretches: z.array(z.strictObject({ from_frame: frame, to_frame: frame })),
});

export const soundCheckSchema = z.strictObject({
  /** The project's length. */
  frames: frame,
  fps: z.int().positive(),
  /** Null: nothing is heard. */
  sound: z
    .strictObject({
      /** Audio clips that are heard. */
      clips: z.int().positive(),
      /** In LUFS, over the whole project; null: under 0.4 s of sound, or below -70 LUFS. */
      loudness_lufs: z.number().nullable(),
      /** Null: digital silence. */
      true_peak: z.strictObject({ dbtp: z.number(), frame }).nullable(),
      silent: stretches,
      clipped: stretches,
      /** Clips that are silent from a frame on, because no more of their sound could be read. */
      broken: z
        .array(z.strictObject({ clip_id: z.string(), clip_name: z.string(), from_frame: frame }))
        .optional(),
    })
    .nullable(),
});
export type SoundCheck = z.infer<typeof soundCheckSchema>;

/** To one decimal, and never -0. */
const tenths = (x: number) => Math.round(x * 10) / 10 + 0;

/** Keep even dense clipping reports small on the render channel, without narrowing frame numbers. */
export function packReading({ silent, clipped, ...levels }: SoundReading): PackedReading {
  const pairs = (found: FrameStretch[]) => {
    const frames = new Array<number>(2 * found.length);
    let i = 0;
    for (const { start, end } of found) {
      frames[i++] = start;
      frames[i++] = end;
    }
    return frames;
  };
  return { ...levels, silent: pairs(silent), clipped: pairs(clipped) };
}

function told(pairs: number[], length: number) {
  const invalid = "The render host sent an invalid sound stretch";
  if (!Array.isArray(pairs) || pairs.length % 2) throw new Error(invalid);
  const stretches = [];
  let frames = 0;
  let last = -1;
  for (let i = 0; i < pairs.length; i += 2) {
    const start = pairs[i] as number;
    const end = pairs[i + 1] as number;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start <= last ||
      end <= start ||
      end > length
    )
      throw new Error(invalid);
    stretches.push({ from_frame: start, to_frame: end - 1 });
    frames += end - start;
    last = end;
  }
  return { count: stretches.length, frames, stretches };
}

/** The answer for `project`. `measured`: what the meter read of its mix, and the sounds that broke
    off in it; null when nothing is heard. */
export function soundCheck(
  project: Project,
  measured: { reading: PackedReading; broken: readonly BrokenSound[] } | null,
): SoundCheck {
  const about = { frames: projectLength(project), fps: project.settings.fps };
  if (!measured) return { ...about, sound: null };
  const { reading, broken } = measured;
  const { loudness, truePeak } = reading;
  const clips = project.tracks.flatMap((track): { id: string }[] => track.clips);
  const nameOf = (id: string) =>
    clipName(clips.find((clip) => clip.id === id) ?? { id }, null, project.assets);
  return {
    ...about,
    sound: {
      clips: resolveSound(project).length,
      loudness_lufs: loudness === null ? null : tenths(loudness),
      true_peak: truePeak && { dbtp: tenths(truePeak.level), frame: truePeak.frame },
      silent: told(reading.silent, about.frames),
      clipped: told(reading.clipped, about.frames),
      ...(broken.length > 0
        ? {
            broken: broken.map(({ clipId, frame }) => ({
              clip_id: clipId,
              clip_name: nameOf(clipId),
              from_frame: frame,
            })),
          }
        : {}),
    },
  };
}

/** What a reading of `project` depends on: the same key, the same reading. `tokens`: the version of
    each sound file by asset id, as main gives them (`WaveformFiles.refresh`). */
export function soundKey(
  project: Parameters<typeof resolveSound>[0],
  tokens: Readonly<Record<string, string>>,
): string {
  const heard = resolveSound(project).map((item) => [item, tokens[item.asset] ?? null]);
  return JSON.stringify([project.settings.fps, projectLength(project), heard]);
}
