/**
 * Kinetic's own command overlays, each defined and registered beside its component
 * (`commands/overlay-registry.ts`). Called once at startup, before the shell mounts.
 */
import { registerShortcutListOverlay } from "../commands/ShortcutList.js";
import { registerNewProjectOverlay } from "../new-project/NewProjectDialog.js";
import { registerPaletteOverlay } from "../palette/Palette.js";
import { registerSnapshotsOverlay } from "../snapshots/SnapshotsDialog.js";

/** Registers the built-in overlays; returns a function that removes them again. */
export function registerBuiltInOverlays(): () => void {
  const offs = [
    registerPaletteOverlay(),
    registerShortcutListOverlay(),
    registerNewProjectOverlay(),
    registerSnapshotsOverlay(),
  ];
  return () => {
    for (const off of offs.reverse()) off();
  };
}
