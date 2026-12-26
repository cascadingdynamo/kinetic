/**
 * The built-in panels. Preview is the viewer, Live Checks lists what is wrong, Assets the files
 * the project has, the Timeline shows the tracks and clips, the Inspector the selected clips' values, Code the selected clip's
 * component code (read only). Sound measures the saved mix on request.
 */
import { t } from "../../shared/strings/index.js";
import { OutputPanel } from "../output/OutputPanel.js";
import { AssetsPanel } from "./assets/AssetsPanel.js";
import { ChecksPanel } from "./Checks.js";
import { CodeViewerPanel } from "./code/CodeViewerPanel.js";
import { HistoryPanel } from "./history/HistoryPanel.js";
import { InspectorPanel } from "./inspector/InspectorPanel.js";
import { PreviewPanel } from "./preview/PreviewPanel.js";
import { getPanel, registerPanel } from "./registry.js";
import { SoundPanel } from "./sound/SoundPanel.js";
import { TimelinePanel } from "./timeline/TimelinePanel.js";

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
    id: "assets",
    get title() {
      return t("panel.assets.title");
    },
    component: AssetsPanel,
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
    component: TimelinePanel,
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
    availableOnStart: true,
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
  registerPanel({
    id: "sound",
    get title() {
      return t("panel.sound.title");
    },
    component: SoundPanel,
    defaultPlacement: "right",
    minSize: { width: 200 },
  });
}
