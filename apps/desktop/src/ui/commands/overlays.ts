/** Which command overlay is open: the palette or the shortcut list (never both). */
import { useSyncExternalStore } from "react";

export type Overlay = "palette" | "shortcuts" | null;

let current: Overlay = null;
const listeners = new Set<() => void>();

export function setOverlay(o: Overlay): void {
  if (o === current) return;
  current = o;
  for (const l of listeners) l();
}
export function toggleOverlay(o: Exclude<Overlay, null>): void {
  setOverlay(current === o ? null : o);
}
export function useOverlay(): Overlay {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
