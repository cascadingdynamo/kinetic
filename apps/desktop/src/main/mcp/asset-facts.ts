/** A file's own claims, as import, find and the command line give them. */
import { z } from "zod";
import { MAX_SOUND_SECONDS } from "../../shared/readable-sounds.js";
import type { MediaFacts } from "../media-header.js";

export const assetFields = {
  width: z.int().optional(),
  height: z.int().optional(),
  transparency: z.boolean().optional(),
  seconds: z.number().optional(),
  note: z.string().optional(),
};

export function assetFacts(f: MediaFacts) {
  if (f.kind === "font") return {};
  if (f.kind === "audio")
    return f.seconds > MAX_SOUND_SECONDS
      ? {
          seconds: MAX_SOUND_SECONDS,
          note: `Its file says it lasts more than ${MAX_SOUND_SECONDS} seconds, which may be wrong. Ask the user how long it is before you time a clip by it.`,
        }
      : { seconds: Math.round(f.seconds * 1000) / 1000 };
  const { width, height, transparency, moving } = f;
  const note = "It holds more than one picture: Kinetic shows only the first.";
  return { width, height, transparency, ...(moving ? { note } : {}) };
}
