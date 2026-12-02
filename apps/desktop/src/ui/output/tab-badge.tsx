/**
 * The Output tab's badge: one fixed slot with the errors nobody has looked at yet (the status bar
 * item's number), else empty. Showing Output clears it, as it clears the status bar's.
 */
import { useSyncExternalStore } from "react";
import { ErrorIcon } from "../look/icons.js";
import { Badge } from "../look/kit/Badge.js";
import { BadgeGroup } from "../look/kit/BadgeGroup.js";
import { subscribeOutput, unseenErrors } from "./log.js";

/** "3 new errors", or "" for none. */
export const newErrorsWords = (n: number): string =>
  n > 0 ? `${n} new ${n === 1 ? "error" : "errors"}` : "";

export function OutputTabFace({ n }: { n: number }) {
  return (
    <BadgeGroup
      place="tab"
      label={newErrorsWords(n)}
      badges={[
        n > 0 ? (
          <Badge key="output" name="output" tone="bad" icon={<ErrorIcon />} count={n} />
        ) : null,
      ]}
    />
  );
}

export function OutputTabBadge() {
  return <OutputTabFace n={useSyncExternalStore(subscribeOutput, unseenErrors)} />;
}
