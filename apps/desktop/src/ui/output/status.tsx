/**
 * The status bar's Output item: a badge (icon and count) when errors arrived that nobody has
 * looked at, and an empty slot of the same width otherwise, so the items beside it never move.
 * The words ("3 new errors") are its tooltip, its label and a polite announcement. Clicking opens
 * Output, which puts the keyboard in its log (`window.show.output` focuses the panel).
 */
import { useSyncExternalStore } from "react";
import type { KineticApi, Unregister } from "../extension-api/index.js";
import { ErrorIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { markOutputSeen, subscribeOutput, unseenErrors } from "./log.js";

function OutputStatus({ api }: { api: KineticApi }) {
  const n = useSyncExternalStore(subscribeOutput, unseenErrors);
  const words = n > 0 ? api.t("output.status.newErrors", { count: n }) : "";
  return (
    <span data-status="output" data-count={n}>
      <BadgeGroup
        label={words}
        onClick={() => {
          // showing a panel puts the keyboard in it (its log: data-autofocus)
          void api.runCommand("window.show.output");
          markOutputSeen();
        }}
        badges={[
          n > 0 ? (
            <Badge key="output" name="output" tone="bad" icon={<ErrorIcon />} count={n} />
          ) : null,
        ]}
      />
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
