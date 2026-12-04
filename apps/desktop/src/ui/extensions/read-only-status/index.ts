/**
 * The status bar's read-only state: a lock badge while the open project is from a newer Kinetic
 * (it opens read-only), beside the check count. The title bar says the same; the notice over
 * the Preview says why. A state shown in three places, not a notice repeated (docs/guide/look.md).
 *
 * Order 150: right after the check count (100), whose last slot holds the check, and before the
 * app's version, so the lock sits beside the check. Its slot is always there, empty while the
 * project can be changed, so the badge coming or going moves nothing.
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
      order: 150,
      component: ReadOnlyStatus,
    });
  },
};
