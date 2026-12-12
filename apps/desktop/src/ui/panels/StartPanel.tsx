/** Start covers the dock. Present a project-independent panel using its normal
 * registration without opening a tab or writing the user's workspace layout. */
import { useEffect } from "react";
import { registerOverlay } from "../commands/overlay-registry.js";
import { setOverlay } from "../commands/overlays.js";
import { Dialog } from "../look/kit/Dialog.js";
import { useStore } from "../store.js";
import { panelName } from "./registry.js";
import { selectedStartPanel } from "./start-panel-command.js";

declare module "../commands/overlay-registry.js" {
  interface OverlayIds {
    startPanel: true;
  }
}

function StartPanel({ open, windowKey }: { open: boolean; windowKey: string }) {
  const panel = selectedStartPanel();
  const hasProject = useStore((s) => s.project !== null);
  useEffect(() => {
    if (open && (hasProject || !panel?.availableOnStart)) setOverlay(null, { in: windowKey });
  }, [open, hasProject, panel, windowKey]);
  if (!panel?.availableOnStart) return null;
  return (
    <Dialog
      title={panelName(panel.title)}
      open={open}
      onClose={() => setOverlay(null, { in: windowKey })}
      size="settings"
    >
      <panel.component {...panel.props} />
    </Dialog>
  );
}

export function registerStartPanelOverlay() {
  return registerOverlay({ id: "startPanel", component: StartPanel });
}
