/**
 * The status bar's unsaved state (plan Task 20): a badge while changes on screen couldn't be
 * saved to project.json (a full or read-only disk, a busy file, a missing folder). Clicking it runs
 * Retry Save. The title bar says the same ("(Not Saved)"); the toast told the event once. A state
 * shown in two places, not a notice repeated (docs/guide/look.md).
 *
 * Order 2: after the read-only lock (1); the two never show together (a read-only project refuses
 * every change before any write). Its slot is always there, empty while everything is saved, so
 * the badge coming or going moves nothing.
 */
import type { ExtensionModule } from "../../extension-api/index.js";
import { UnsavedStatus } from "./UnsavedStatus.js";

export const unsavedStatus: ExtensionModule = {
  id: "unsaved",
  title: "Unsaved changes",
  activate(api) {
    api.registerStatusItem({
      id: "unsaved.status",
      side: "right",
      order: 2,
      component: UnsavedStatus,
    });
  },
};
