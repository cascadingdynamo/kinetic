/**
 * Every registered command overlay (`commands/overlay-registry.ts`), each mounted with `open` while
 * it is the open one (`useOverlay`). The shell renders this once; it names no overlay itself.
 */
import { useSyncExternalStore } from "react";
import {
  getOverlays,
  getOverlaysVersion,
  subscribeOverlays,
} from "../commands/overlay-registry.js";
import { useOverlay } from "../commands/overlays.js";

export function Overlays() {
  useSyncExternalStore(subscribeOverlays, getOverlaysVersion, getOverlaysVersion);
  const open = useOverlay();
  return (
    <>
      {getOverlays().map(({ id, component: Overlay }) => (
        <Overlay key={id} open={open === id} />
      ))}
    </>
  );
}
