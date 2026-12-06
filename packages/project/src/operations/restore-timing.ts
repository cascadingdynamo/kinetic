import { z } from "zod";
import { findTrack, idField, isObj, noTrack, type Obj, withClips } from "./clips.js";
import { documentResultProblem } from "./rules.js";
import type { Operation, OperationCall, ProjectDoc } from "./types.js";

export interface RestoreTimingPayload {
  /** The settings object as it was. */
  settings: Obj;
  /** Each track's clips as they were. */
  tracks: { track: string; clips: Obj[] }[];
}

/**
 * Internal (the undo of a frame rate change, #107): puts the settings and every clip of the
 * tracks named back exactly as they were, frame values and all. The inverse puts back what it
 * replaced.
 */
export const restoreTiming: Operation<RestoreTimingPayload> = {
  type: "restoreTiming",
  internal: true,
  rescalesTiming: true,
  schema: z.object({
    settings: z.record(z.string(), z.unknown()),
    tracks: z.array(
      z.object({ track: idField, clips: z.array(z.record(z.string(), z.unknown())) }),
    ),
  }) as z.ZodType<RestoreTimingPayload>,

  validate(doc, p) {
    if (!isObj(doc.settings)) return "settings in project.json is not an object";
    for (const t of p.tracks) if (!findTrack(doc, t.track)) return noTrack(doc, t.track, "tracks");
    return null;
  },

  apply(doc, p) {
    const changes = new Map<number, Obj[]>();
    for (const t of p.tracks) {
      const at = findTrack(doc, t.track);
      if (at) changes.set(at.ti, t.clips);
    }
    return { ...withClips(doc, changes), settings: p.settings };
  },

  check(before, _p, after, ctx) {
    return documentResultProblem(before, after, ctx);
  },

  invert(before, p) {
    return restoreTimingCall(
      before,
      p.tracks.map((t) => t.track),
    );
  },
};

/** The call that puts `doc`'s settings and the clips of `tracks` back as they are in it. */
export function restoreTimingCall(doc: ProjectDoc, tracks: readonly string[]): OperationCall {
  return {
    type: "restoreTiming",
    payload: {
      settings: doc.settings,
      tracks: tracks.flatMap((id) => {
        const at = findTrack(doc, id);
        return at ? [{ track: id, clips: at.track.clips as Obj[] }] : [];
      }),
    },
  };
}
