/**
 * The built-in panels. Preview is the real viewer, Live Checks lists what is wrong, the Inspector
 * shows the selected clips' values (M3 Task 31); Timeline is a placeholder until M3 builds it.
 */
import { t } from "../../shared/strings/index.js";
import { OutputPanel } from "../output/OutputPanel.js";
import { ChecksPanel } from "./Checks.js";
import { HistoryPanel } from "./history/HistoryPanel.js";
import { InspectorPanel } from "./inspector/InspectorPanel.js";
import { Placeholder } from "./Placeholder.js";
import { PreviewPanel } from "./preview/PreviewPanel.js";
import { getPanel, registerPanel } from "./registry.js";

function TimelinePlaceholder() {
  return <Placeholder id="timeline" />;
}

/** Registers the built-in panels once (safe to call again). */
export function registerBuiltInPanels(): void {
  if (getPanel("preview")) return;
  registerPanel({
    id: "preview",
    get title() {
      return t("panel.preview.title");
    },
    component: PreviewPanel,
    defaultPlacement: "centre",
  });
  registerPanel({
    id: "checks",
    get title() {
      return t("panel.checks.title");
    },
    component: ChecksPanel,
    defaultPlacement: "left",
  });
  registerPanel({
    id: "inspector",
    get title() {
      return t("panel.inspector.title");
    },
    component: InspectorPanel,
    defaultPlacement: "right",
  });
  registerPanel({
    id: "timeline",
    get title() {
      return t("panel.timeline.title");
    },
    component: TimelinePlaceholder,
    defaultPlacement: "bottom",
  });
  registerPanel({
    id: "history",
    get title() {
      return t("panel.history.title");
    },
    component: HistoryPanel,
    defaultPlacement: "right",
  });
  registerPanel({
    id: "output",
    get title() {
      return t("panel.output.title");
    },
    component: OutputPanel,
    defaultPlacement: "bottom",
  });
}
