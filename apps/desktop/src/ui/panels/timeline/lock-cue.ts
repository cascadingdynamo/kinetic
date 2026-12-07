/**
 * The lock as the cause (#55): when a change is refused because a track is locked (the
 * operations' one lock rule, told by the history: `onTrackLockRefused`; or a drag's preview the
 * rule refuses), that track's Lock Track toggle in the Timeline's header flashes once, so the eye
 * finds why. The toast that names the track and the lock is the history's; this only points.
 * Plain state, read by each header: a cue is a number that goes up, so the same track cued again
 * flashes again.
 */
import { useSyncExternalStore } from "react";

let cue: { track: string | null; n: number } = { track: null, n: 0 };
const listeners = new Set<() => void>();

/** Flashes `track`'s lock toggle (if its header is on screen). */
export function cueLock(track: string): void {
  cue = { track, n: cue.n + 1 };
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The latest cue's number while it is `track`'s, else 0: a header keys its flash on it. */
export function useLockCue(track: string): number {
  return useSyncExternalStore(subscribe, () => (cue.track === track ? cue.n : 0));
}
