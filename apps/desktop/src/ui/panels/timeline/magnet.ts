/**
 * The Timeline's magnet: while on, a dragged clip or edge snaps to frames worth landing on (the
 * playhead, clip edges, keys, the ruler's grid; `model/snap.ts`). On when the app starts; the
 * toggle (N, and the button in the Timeline's corner) lasts for the run, like Loop Playback.
 */
import { useSyncExternalStore } from "react";
import { commandStatesChanged } from "../../commands/registry.js";

let on = true;
const listeners = new Set<() => void>();

export const magnetOn = (): boolean => on;

export function setMagnet(next: boolean): void {
  if (next === on) return;
  on = next;
  for (const l of listeners) l();
  commandStatesChanged();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const useMagnet = (): boolean => useSyncExternalStore(subscribe, magnetOn);
