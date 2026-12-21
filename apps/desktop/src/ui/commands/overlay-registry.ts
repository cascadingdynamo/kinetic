/**
 * The overlay registry: every command overlay (a dialog a command opens: the palette, the shortcut
 * list, Settings) is one module registered here with its id and component. The shell mounts each
 * registered overlay (`shell/Overlays.tsx`), passing `open` while it is the open one
 * (`overlays.ts`: one at a time); `setOverlay` refuses an id no overlay registered.
 *
 * An overlay declares its id beside its component, so `setOverlay` and the rest are typed by the
 * ids there are, with no list of them anywhere:
 *
 *     declare module "../commands/overlay-registry.js" {
 *       interface OverlayIds { palette: true }
 *     }
 *
 * Kinetic's own register at startup (`registerBuiltInOverlays`, `shell/builtin-overlays.ts`). The
 * extension API has no overlays yet.
 */
import type { FC } from "react";

/** Every overlay id, each declared by its overlay's module (declaration merging, above). */
// biome-ignore lint/suspicious/noEmptyInterface: each overlay's module adds its id to it
export interface OverlayIds {}
export type OverlayId = keyof OverlayIds & string;

export interface OverlayDef {
  id: OverlayId;
  /** Mounted for as long as it is registered; `open` while it is the open overlay. */
  /** Drawn in each app window; `windowKey` is the window it is drawn in (its own overlay state). */
  component: FC<{ open: boolean; windowKey: string }>;
  /** While it is open only the shortcuts of commands marked as safe run (`Command.whileReviewing`),
      in every window: another would act behind what it shows, or open something in its place.
      Escape still closes it and works in the other windows, and fields and controls keep their
      keys. */
  noShortcuts?: true;
}

const overlays = new Map<string, OverlayDef>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  for (const l of listeners) l();
}

/** Registers an overlay; returns a function that removes it again (a no-op once the id is taken
    over by a newer registration). An id already registered throws. */
export function registerOverlay(o: OverlayDef): () => void {
  if (overlays.has(o.id)) throw new Error(`Overlay "${o.id}" is already registered`);
  overlays.set(o.id, o);
  changed();
  return () => {
    if (overlays.get(o.id) !== o) return;
    overlays.delete(o.id);
    changed();
  };
}

/** Whether an overlay with this id is registered now. */
export function isOverlay(id: string): boolean {
  return overlays.has(id);
}

/** Registered overlays, in registration order. */
export function getOverlays(): OverlayDef[] {
  return [...overlays.values()];
}

/** Subscribes to registrations and removals (for useSyncExternalStore). */
export function subscribeOverlays(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getOverlaysVersion(): number {
  return version;
}
