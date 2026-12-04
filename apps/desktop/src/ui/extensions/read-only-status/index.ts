/**
 * The status bar's read-only state: a lock badge while the open project is from a newer Kinetic
 * (it opens read-only), beside the sandbox shield. The title bar says the same; the notice over
 * the Preview says why. A state shown in three places, not a notice repeated (docs/guide/look.md).
 *
 * Order 1: right after the sandbox shield (0), where the owner asked for it ("next to shield").
 * Its slot is always there, empty while the project can be changed, so the badge coming or going
 * moves nothing. (The gap to the check is the output and check counts' own held slots.)
 */
import type { ExtensionModule } from "../../extension-api/index.js";
import { ReadOnlyStatus } from "./ReadOnlyStatus.js";

export const readOnlyStatus: ExtensionModule = {
  id: "read-only-status",
  title: "Read-only status",
  activate(api) {
    api.registerStatusItem({
      id: "read-only-status.status",
      side: "right",
      order: 1,
      component: ReadOnlyStatus,
    });
  },
};
