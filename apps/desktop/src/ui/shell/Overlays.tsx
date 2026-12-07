/**
 * Every registered command overlay (`commands/overlay-registry.ts`), each mounted with `open` while
 * it is the open one in this window (`useOverlay`). Each app window renders this once (the shell
 * for the main window, `WindowFrame` for the others); it names no overlay itself.
 */
import { useSyncExternalStore } from "react";
import {
  getOverlays,
  getOverlaysVersion,
  subscribeOverlays,
} from "../commands/overlay-registry.js";
import { useOverlay } from "../commands/overlays.js";

export function Overlays({ windowKey }: { windowKey: string }) {
  useSyncExternalStore(subscribeOverlays, getOverlaysVersion, getOverlaysVersion);
  const open = useOverlay(windowKey);
  return (
    <>
      {getOverlays().map(({ id, component: Overlay }) => (
        <Overlay key={id} open={open === id} windowKey={windowKey} />
      ))}
    </>
  );
}
