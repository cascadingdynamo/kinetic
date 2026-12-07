/**
 * The lock as the cause (#55): when a change is refused because a track is locked (the
 * operations' one lock rule, told by the history: `onTrackLockRefused`; or a drag's preview the
 * rule refuses), that track's Lock Track toggle in the Timeline's header shows an outline once, so
 * the eye finds why. The toast that names the track and the lock is the history's; this only
 * points. One cue per refused gesture: a drag cues while it lasts, and its commit's refusal tells
 * no listener again (`history.ts`).
 *
 * Plain state, read by each header: a cue is a number that goes up, so the same track cued again
 * shows it again. It lasts `LOCK_CUE_MS`, then goes: with motion the outline fades out within that
 * time (timeline.css); under reduced motion it shows still for that time and then goes, so the
 * information stays and only the fade is dropped.
 */
import { useSyncExternalStore } from "react";

/** How long the outline over a refused track's Lock Track stays (its fade ends sooner). */
export const LOCK_CUE_MS = 1000;

let cue: { track: string | null; n: number } = { track: null, n: 0 };
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function tell(): void {
  for (const l of listeners) l();
}

/** Shows the outline over `track`'s lock toggle (if its header is on screen) for a while. */
export function cueLock(track: string): void {
  const n = cue.n + 1;
  cue = { track, n };
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (cue.n !== n) return;
    cue = { track: null, n };
    tell();
  }, LOCK_CUE_MS);
  tell();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The latest cue's number while it is `track`'s and lasts, else 0: a header keys its outline
    on it. */
export function useLockCue(track: string): number {
  return useSyncExternalStore(subscribe, () => (cue.track === track ? cue.n : 0));
}
