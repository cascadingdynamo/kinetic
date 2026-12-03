/** The status bar's check count: how many checks fail; clicking opens Live Checks. */
import type { ExtensionModule } from "../../extension-api/index.js";
import { CheckCount } from "./CheckCount.js";

export const checkCount: ExtensionModule = {
  id: "check-count",
  title: "Check count",
  activate(api) {
    api.registerStatusItem({
      id: "check-count.status",
      side: "right",
      order: 100,
      component: CheckCount,
    });
  },
};
