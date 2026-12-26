import { audioTrackSchema } from "@kinetic/project";
import { isObj } from "../../../shared/names-before.js";
import { soundKey } from "../../../shared/sound-check.js";
import type { ProjectState } from "../../store.js";

// An edit replaces only changed tracks. An unchanged audio track never needs checking again.
const checked = new WeakMap<object, boolean>();

/** Compare what's shown with the version actually measured. Undo can restore that same mix. */
export function isOutdated(project: ProjectState | null, key: string): boolean {
  if (!project) return true;
  const doc = project.load.project;
  if (!isObj(doc) || !isObj(doc.settings) || !Array.isArray(doc.tracks)) return true;
  for (const raw of doc.tracks) {
    if (!isObj(raw)) return true;
    if (raw.kind !== "audio") continue;
    let valid = checked.get(raw);
    if (valid === undefined) {
      valid = audioTrackSchema.safeParse(raw).success;
      checked.set(raw, valid);
    }
    if (!valid) return true;
  }
  // Like editorTiming, let the engine fit the length to every track, including pictures.
  const settings = { ...doc.settings, fps: project.fps };
  return key !== soundKey({ settings, tracks: doc.tracks }, project.waveSources ?? {});
}
