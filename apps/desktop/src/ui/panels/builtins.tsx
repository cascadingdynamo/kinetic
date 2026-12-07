/**
 * The built-in panels. Preview is the real viewer, Live Checks lists what is wrong, Code shows the
 * selected clip's component code (read only); Timeline and Inspector are placeholders for
 * milestone 3.
 */
import { t } from "../../shared/strings/index.js";
import { OutputPanel } from "../output/OutputPanel.js";
import { ChecksPanel } from "./Checks.js";
import { CodeViewerPanel } from "./code/CodeViewerPanel.js";
import { Placeholder } from "./Placeholder.js";
import { PreviewPanel } from "./preview/PreviewPanel.js";
import { getPanel, registerPanel } from "./registry.js";

function InspectorPlaceholder() {
  return <Placeholder id="inspector" />;
}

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
    component: InspectorPlaceholder,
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
    id: "output",
    get title() {
      return t("panel.output.title");
    },
    component: OutputPanel,
    defaultPlacement: "bottom",
  });
  registerPanel({
    id: "code",
    get title() {
      return t("panel.code.title");
    },
    component: CodeViewerPanel,
    defaultPlacement: "right",
  });
}
