/**
 * The status bar's Output item: a badge (icon and count) when errors arrived that nobody has
 * looked at, and an empty slot of the same width otherwise, so the items beside it never move.
 * The words ("3 new errors") are its tooltip, its label and a polite announcement. Clicking opens
 * Output and puts the keyboard in its log.
 */
import { useSyncExternalStore } from "react";
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { AlertIcon } from "../look/icons.js";
import { Badge, BadgeSlot } from "../look/kit/Badge.js";
import { Tooltip } from "../look/kit/Tooltip.js";
import { markOutputSeen, subscribeOutput, unseenErrors } from "./log.js";

/** Focuses Output's log once it is on the page (the button that was clicked is gone by then). */
function focusLog(tries = 3): void {
  const log = document.querySelector<HTMLElement>(".k-output-scroll");
  if (log?.isConnected && log.getClientRects().length > 0) log.focus({ preventScroll: true });
  else if (tries > 0) requestAnimationFrame(() => focusLog(tries - 1));
}

function OutputStatus({ api }: { api: KineticApi }) {
  const n = useSyncExternalStore(subscribeOutput, unseenErrors);
  const words = n > 0 ? `${n > 99 ? "99+" : n} new ${n === 1 ? "error" : "errors"}` : "";
  return (
    <span className="k-output-status" data-status="output" data-count={n}>
      {n > 0 && (
        <Tooltip title={words}>
          <button
            type="button"
            className="k-status-item"
            aria-label={words}
            onClick={() => {
              void api.runCommand("window.show.output").then(() => focusLog());
              markOutputSeen();
            }}
          >
            <BadgeSlot>
              <Badge name="output" tone="bad" icon={<AlertIcon />} count={n} />
            </BadgeSlot>
          </button>
        </Tooltip>
      )}
      <span className="k-visually-hidden" role="status">
        {words}
      </span>
    </span>
  );
}

/** Registers the item through `api` (owner "output"), left of the check count. */
export function registerOutputStatus(api: KineticApi): Unregister {
  return api.registerStatusItem({
    id: "output.status",
    side: "right",
    order: 90,
    component: OutputStatus,
  });
}
