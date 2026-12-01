/**
 * The milestone 2 panels. Preview and Problems show their empty states until their own tasks
 * replace these components; Timeline and Inspector are placeholders for milestone 3.
 */
import { runCommand } from "../commands/registry.js";
import { AlertIcon, FolderIcon } from "../look/icons.js";
import { Button } from "../look/kit/Button.js";
import { EmptyState } from "../look/kit/EmptyState.js";
import { useStore } from "../store.js";
import { Placeholder } from "./Placeholder.js";
import { getPanel, registerPanel } from "./registry.js";

function PreviewEmpty() {
  const project = useStore((s) => s.project);
  if (project) {
    return (
      <div className="k-panel" data-panel-body="preview">
        <EmptyState
          icon={<FolderIcon />}
          title={project.name}
          body="The preview is coming soon. This project is open."
        />
      </div>
    );
  }
  return (
    <div className="k-panel" data-panel-body="preview">
      <EmptyState
        icon={<FolderIcon />}
        title="No project open"
        body="Open a project folder to preview it here. Kinetic reloads it whenever you save a file."
        actions={
          <Button
            variant="primary"
            tooltip="Open project"
            shortcut="Ctrl+O"
            onClick={() => void runCommand("file.open")}
          >
            Open project…
          </Button>
        }
      />
    </div>
  );
}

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
    component: PreviewEmpty,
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
