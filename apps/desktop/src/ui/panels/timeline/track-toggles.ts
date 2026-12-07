/**
 * A track's Hide (or Mute) and Lock toggles (#55): each press is one change through the
 * operations (`setTrackMeta`), saved in project.json and one history entry, so Undo takes it back
 * and an agent sees it (`kinetic inspect`). Solo is not here: it is this computer's view only
 * (`ui/solo.ts`).
 */
import { applyOp } from "../../history.js";

export type TrackFlag = "locked" | "hidden" | "muted";

/** Sets `flag` on `track` (false takes it out). Resolves false when the change was refused. */
export function setTrackFlag(track: string, flag: TrackFlag, on: boolean): Promise<boolean> {
  return applyOp({ type: "setTrackMeta", payload: { track, [flag]: on } }, "you");
}
