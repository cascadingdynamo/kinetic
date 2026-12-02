/**
 * The milestone 2 panels. Preview is the real viewer, Live Checks lists what is wrong; Timeline and Inspector are placeholders for milestone 3.
 */
import { OutputPanel } from "../output/OutputPanel.js";
import { OutputTabBadge } from "../output/tab-badge.js";
import { ChecksPanel, ChecksTabBadge } from "./Checks.js";
import { Placeholder } from "./Placeholder.js";
import { PreviewPanel } from "./preview/PreviewPanel.js";
import { getPanel, registerPanel } from "./registry.js";

function InspectorPlaceholder() {
  return <Placeholder id="inspector" body="The selected clip's settings will show here." />;
}

function TimelinePlaceholder() {
  return <Placeholder id="timeline" body="Your clips and tracks will show here." />;
}

/** Registers the built-in panels once (safe to call again). */
export function registerBuiltInPanels(): void {
  if (getPanel("preview")) return;
  registerPanel({
    id: "preview",
    title: "Preview",
    component: PreviewPanel,
    defaultPlacement: "centre",
  });
  registerPanel({
    id: "checks",
    title: "Live Checks",
    component: ChecksPanel,
    tabBadge: ChecksTabBadge,
    defaultPlacement: "left",
  });
  registerPanel({
    id: "inspector",
    title: "Inspector",
    component: InspectorPlaceholder,
    defaultPlacement: "right",
  });
  registerPanel({
    id: "timeline",
    title: "Timeline",
    component: TimelinePlaceholder,
    defaultPlacement: "bottom",
  });
  registerPanel({
    id: "output",
    title: "Output",
    component: OutputPanel,
    tabBadge: OutputTabBadge,
    defaultPlacement: "bottom",
  });
}
