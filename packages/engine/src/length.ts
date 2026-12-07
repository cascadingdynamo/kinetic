/**
 * The project's length (#273, owner 2026-12-06): the one place it is worked out. Preview,
 * Timeline, export, the `kinetic` CLI and agents all ask `projectLength`, never
 * `settings.durationFrames` (a guard test keeps it so).
 *
 * `settings.durationFrames` is either a frame count (a set length: exact lengths, held endings) or
 * `"fit"`: the length matches the final clip ("Match Length to Final Clip" in Settings, the default
 * for new projects), the end of the last clip over every track, audio too, and 0 for a project
 * with no clips: nothing to play.
 */

/** `settings.durationFrames` for "Match Length to Final Clip". */
export const FIT_TO_CLIPS = "fit";

export type LengthSetting = number | typeof FIT_TO_CLIPS;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Where the last clip ends (0 with none), over every track; a clip without numbers counts for
    nothing. */
export function lastClipEnd(project: unknown): number {
  const tracks = isObj(project) && Array.isArray(project.tracks) ? project.tracks : [];
  let end = 0;
  for (const t of tracks) {
    const clips = isObj(t) && Array.isArray(t.clips) ? t.clips : [];
    for (const c of clips)
      if (isObj(c) && typeof c.from === "number" && typeof c.duration === "number")
        end = Math.max(end, c.from + c.duration);
  }
  return end;
}

/**
 * The project's length in frames. Reads a loaded, unchecked document too: a malformed length
 * counts as 0 (validation reports it).
 */
export function projectLength(project: unknown): number {
  const setting = isObj(project) && isObj(project.settings) ? project.settings.durationFrames : 0;
  if (setting === FIT_TO_CLIPS) return lastClipEnd(project);
  return typeof setting === "number" && Number.isInteger(setting) && setting > 0 ? setting : 0;
}
