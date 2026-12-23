/**
 * The one place that knows that exports have no sound. Delete this file once they do (#435): the
 * compiler then names every text and answer that still says so.
 */
import { projectLength } from "./length.js";
import { type Sentence, say } from "./quote.js";
import { audibleAudioClips } from "./resolve.js";

/** The start of a sentence, or one by itself with a full stop. */
export const NO_SOUND_YET = "Exports have no sound yet";

type Exported = [
  project: Parameters<typeof audibleAudioClips>[0],
  /** The frames exported, both included; left out, all of them. */
  range?: { first: number; last: number },
];

/** How many audio clips an export leaves out that would be heard. */
export function soundsLeftOut(...[project, range]: Exported): number {
  const { first, last } = range ?? { first: 0, last: projectLength(project) - 1 };
  return audibleAudioClips(project).filter(
    (c) => c.volume !== 0 && c.from <= last && c.from + c.duration > first,
  ).length;
}

/** What an export of `project` says beside its video: nothing about a project that is silent anyway.
    Never a problem of the project, so `check` and Live Checks don't have it. */
export function exportWarnings(...exported: Exported): Sentence[] {
  const n = soundsLeftOut(...exported);
  if (n === 0) return [];
  return [say`${NO_SOUND_YET}: ${n} audio clip${n === 1 ? " is" : "s are"} left out of the video.`];
}
