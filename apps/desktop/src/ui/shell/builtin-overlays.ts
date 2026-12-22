/**
 * Kinetic's own command overlays, each defined and registered beside its component
 * (`commands/overlay-registry.ts`). Called once at startup, before the shell mounts.
 */
import { registerShortcutListOverlay } from "../commands/ShortcutList.js";
import { registerDraftReviewOverlay } from "../drafts/DraftReviewDialog.js";
import { registerExportOverlay } from "../exporting/ExportDialog.js";
import { registerNewProjectOverlay } from "../new-project/NewProjectDialog.js";
import { registerPaletteOverlay } from "../palette/Palette.js";
import { registerStartPanelOverlay } from "../panels/StartPanel.js";
import { registerZoneEditorOverlay } from "../safe-zones/editor/ZoneEditorOverlay.js";
import { registerSnapshotsOverlay } from "../snapshots/SnapshotsDialog.js";
import { registerRecentRecovery } from "./RecentRecovery.js";

/** Registers the built-in overlays; returns a function that removes them again. */
export function registerBuiltInOverlays(): () => void {
  const offs = [
    registerPaletteOverlay(),
    registerStartPanelOverlay(),
    registerShortcutListOverlay(),
    registerNewProjectOverlay(),
    registerExportOverlay(),
    registerSnapshotsOverlay(),
    registerDraftReviewOverlay(),
    registerZoneEditorOverlay(),
    registerRecentRecovery(),
  ];
  return () => {
    for (const off of offs.reverse()) off();
  };
}
