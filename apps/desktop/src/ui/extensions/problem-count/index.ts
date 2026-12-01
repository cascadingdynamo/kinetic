/** The status bar's problem count: how many problems the project has; clicking opens Problems. */
import type { ExtensionModule } from "../../extension-api/index.js";
import { ProblemCount } from "./ProblemCount.js";

export const problemCount: ExtensionModule = {
  id: "problemCount",
  title: "Problem count",
  activate(api) {
    api.registerStatusItem({
      id: "problemCount.status",
      side: "right",
      order: 100,
      component: ProblemCount,
    });
  },
};
