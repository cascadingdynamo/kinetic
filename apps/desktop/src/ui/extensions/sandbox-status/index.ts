/**
 * The status bar's sandbox warning (Decision B): a badge while the app runs with Chromium's
 * sandbox off; clicking opens the packaging guide's Ubuntu-based section.
 *
 * First on the right side (order 0): that side is right-aligned and grows leftward, so the badge
 * being there or not never moves the check count or the version beside it.
 */
import type { ExtensionModule } from "../../extension-api/index.js";
import { SandboxStatus } from "./SandboxStatus.js";

export const sandboxStatus: ExtensionModule = {
  id: "sandbox-status",
  title: "Sandbox status",
  activate(api) {
    api.registerStatusItem({
      id: "sandbox-status.status",
      side: "right",
      order: 0,
      component: SandboxStatus,
    });
  },
};
