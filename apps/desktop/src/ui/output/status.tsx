/**
 * The status bar's Output item: "1 new error" when errors arrived that nobody has looked at,
 * and an empty slot of the same width otherwise, so the items beside it never move. Clicking
 * opens Output.
 */
import { useSyncExternalStore } from "react";
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { AlertIcon } from "../look/icons.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { markOutputSeen, subscribeOutput, unseenErrors } from "./log.js";

function OutputStatus({ api }: { api: KineticApi }) {
  const n = useSyncExternalStore(subscribeOutput, unseenErrors);
  const shown = n > 99 ? "99+" : String(n);
  const text = `${shown} new ${n === 1 ? "error" : "errors"}`;
  return (
    <span className="k-output-status" data-status="output" data-count={n} role="status">
      {n > 0 && (
        <StatusItem
          tone="bad"
          icon={<AlertIcon />}
          tooltip="Show output"
          onClick={() => {
            void api.runCommand("window.show.output");
            markOutputSeen();
          }}
        >
          {text}
        </StatusItem>
      )}
    </span>
  );
}

/** Registers the item through `api` (owner "output"), left of the problem count. */
export function registerOutputStatus(api: KineticApi): Unregister {
  return api.registerStatusItem({
    id: "output.status",
    side: "right",
    order: 90,
    component: OutputStatus,
  });
}
