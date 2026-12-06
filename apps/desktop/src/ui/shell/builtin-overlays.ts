/**
 * Kinetic's own command overlays, each defined and registered beside its component
 * (`commands/overlay-registry.ts`). Called once at startup, before the shell mounts.
 */
import { registerShortcutListOverlay } from "../commands/ShortcutList.js";
import { registerNewProjectOverlay } from "../new-project/NewProjectDialog.js";
import { registerPaletteOverlay } from "../palette/Palette.js";
import { registerSettingsOverlay } from "../settings/SettingsDialog.js";

/** Registers the built-in overlays; returns a function that removes them again. */
export function registerBuiltInOverlays(): () => void {
  const offs = [
    registerPaletteOverlay(),
    registerShortcutListOverlay(),
    registerSettingsOverlay(),
    registerNewProjectOverlay(),
  ];
  return () => {
    for (const off of offs.reverse()) off();
  };
}
