/**
 * The milestone 2 panels. Preview is the real viewer; Problems shows its empty state until its
 * own task replaces it; Timeline and Inspector are placeholders for milestone 3.
 */
import { AlertIcon } from "../look/icons.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { Placeholder } from "./Placeholder.js";
import { PreviewPanel } from "./preview/PreviewPanel.js";
import { getPanel, registerPanel } from "./registry.js";

function ProblemsEmpty() {
  return (
    <div className="k-panel" data-panel-body="problems">
      <EmptyState
        icon={<AlertIcon />}
        title="No problems"
        body="Errors in project.json and in your components show up here."
      />
    </div>
  );
}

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
    id: "problems",
    title: "Problems",
    component: ProblemsEmpty,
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
}
