/** The `generated` template source (Blank): a minimal project.json at the chosen size. */
import { join } from "node:path";
import { CURRENT_SCHEMA_VERSION, type Project, serializeProject } from "@kinetic/project";
import { NEW_PROJECT_FPS } from "../../shared/templates/index.js";
import type { FileIo } from "../atomic-file.js";
import type { Made } from "./make-resource.js";

/** A Blank project's length in frames (5 s at 30 fps). */
const BLANK_FRAMES = 150;

/** The text of a Blank project at `width` × `height`: one empty visual track, the current format. */
export function blankProjectText(width: number, height: number): string {
  const project: Project = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    settings: {
      width,
      height,
      fps: NEW_PROJECT_FPS,
      durationFrames: BLANK_FRAMES,
      background: "#000000",
    },
    assets: [],
    tracks: [{ id: "main", name: "Main", kind: "visual", clips: [] }],
  };
  return serializeProject(project);
}

/** Writes a Blank project into the empty folder `dir`, recording what it made in `made`. */
export async function makeGenerated(
  dir: string,
  size: { width: number; height: number },
  io: FileIo,
  made: Made,
): Promise<void> {
  const file = join(dir, "project.json");
  made.push({ kind: "file", path: file });
  await io.writeNew(file, blankProjectText(size.width, size.height));
}
