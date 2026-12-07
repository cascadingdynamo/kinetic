import { useSyncExternalStore } from "react";
import type { KineticApi } from "../../extension-api/index.js";
import { UnsavedIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";

/**
 * One state slot (as wide as an icon badge): a floppy disk while changes are unsaved, else empty
 * with no words. The words (`unsaved.status.label`, with the count and the action) are the
 * tooltip and the button's accessible name; nothing is announced, since the toast said it once.
 * Clicking it runs Retry Save.
 */
export function UnsavedStatus({ api }: { api: KineticApi }) {
  const project = useSyncExternalStore(api.project.subscribe, api.project.get, api.project.get);
  const count = project?.unsaved ?? 0;
  return (
    <span data-status="unsaved" data-count={count > 0 ? count : undefined}>
      <BadgeGroup
        label={count > 0 ? api.t("unsaved.status.label", { count }) : ""}
        announce={false}
        slots="icon"
        onClick={() => void api.runCommand("project.retrySave")}
        badges={[
          count > 0 ? (
            <Badge key="unsaved" name="unsaved" tone="bad" icon={<UnsavedIcon />} />
          ) : null,
        ]}
      />
    </span>
  );
}
