import { FIT_TO_CLIPS, projectLength } from "@kinetic/engine";
import type { LoadPayload } from "../worker/protocol.js";

/** Check the timing the editor needs before switching projects. A broken clip can still be repaired. */
export function editorTiming(load: LoadPayload): { fps: number; length: number } | null {
  // A newer project has no settings we can use. The timeline needs a positive
  // frame rate for its ruler, but there is nothing to play or edit.
  if (load.readOnly) return { fps: 30, length: 0 };
  const project: unknown = load.project;
  const settings =
    typeof project === "object" && project !== null && "settings" in project
      ? project.settings
      : null;
  if (typeof settings !== "object" || settings === null) return null;
  const fps = "fps" in settings ? settings.fps : null;
  const durationFrames = "durationFrames" in settings ? settings.durationFrames : null;
  if (typeof fps !== "number" || !(fps > 0)) return null;
  const set = Number.isInteger(durationFrames) && (durationFrames as number) >= 1;
  if (!set && durationFrames !== FIT_TO_CLIPS) return null;
  return { fps, length: projectLength(project) };
}
