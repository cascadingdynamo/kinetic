import { projectLength } from "../length.js";
import { audibleAudioClips } from "../resolve.js";

/** Samples a second of every mix, in the Preview and in an exported file. */
export const SOUND_RATE = 48_000;

/**
 * The sample a frame starts at. Always counted from frame 0, so rounding never adds up and clips
 * that touch share the same number.
 */
export function sampleAtFrame(frame: number, fps: number): number {
  return Math.round((frame * SOUND_RATE) / fps);
}

/** The frame a sample of the mix falls in. */
export function frameAtSample(sample: number, fps: number): number {
  const frame = Math.ceil((sample * fps) / SOUND_RATE);
  return sampleAtFrame(frame, fps) > sample ? frame - 1 : frame;
}

/** One audio clip as the mix plays it. Every position is a sample of the mix. */
export interface SoundItem {
  clipId: string;
  asset: string;
  start: number;
  /** The first sample after it. */
  end: number;
  /** Where the sound's own beginning falls: before `start` when the clip skips some of it. */
  contentStart: number;
  volume: number;
}

/**
 * What a project sounds like, in track order. The Preview passes its solo copy, an export the
 * project itself. Clips at volume 0 are left out, and nothing sounds past the project's end.
 */
export function resolveSound(
  project: Parameters<typeof audibleAudioClips>[0] & { settings: { fps: number } },
): SoundItem[] {
  const { fps } = project.settings;
  const length = projectLength(project);
  return audibleAudioClips(project)
    .filter((clip) => clip.volume !== 0 && clip.from < length)
    .map((clip) => ({
      clipId: clip.id,
      asset: clip.asset,
      start: sampleAtFrame(clip.from, fps),
      end: sampleAtFrame(Math.min(clip.from + clip.duration, length), fps),
      // a split keeps from - offset, so both halves count from the same sample
      contentStart: sampleAtFrame(clip.from - (clip.offset ?? 0), fps),
      volume: clip.volume ?? 1,
    }));
}
