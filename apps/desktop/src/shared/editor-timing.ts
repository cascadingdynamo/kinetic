import { checkedProjectLength, projectSchema } from "@kinetic/project";
import type { LoadPayload } from "../worker/protocol.js";

const timing = projectSchema.shape.settings.pick({ fps: true, durationFrames: true });

/** Check the timing the editor needs before switching projects. A broken clip can still be repaired. */
export function editorTiming(
  load: Pick<LoadPayload, "project" | "readOnly">,
): { fps: number; length: number } | null {
  // A newer project has no settings we can use. The timeline needs a positive
  // frame rate for its ruler, but there is nothing to play or edit.
  if (load.readOnly) return { fps: 30, length: 0 };
  const project: unknown = load.project;
  const settings =
    typeof project === "object" && project !== null && "settings" in project
      ? project.settings
      : null;
  const parsed = timing.safeParse(settings);
  if (!parsed.success) return null;
  const length = checkedProjectLength(project);
  return typeof length === "number" ? { fps: parsed.data.fps, length } : null;
}
