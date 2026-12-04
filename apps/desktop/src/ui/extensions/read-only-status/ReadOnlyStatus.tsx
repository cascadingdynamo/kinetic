import { useSyncExternalStore } from "react";
import type { KineticApi } from "../../extension-api/index.js";
import { LockIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";

/**
 * One state slot (as wide as an icon badge): the lock while the project is read-only, else
 * empty with no words. The words (the owner's key `read-only-status.label`) are the tooltip and
 * the accessible name only; nothing is announced, since opening the project already shows the
 * Preview's notice and the title.
 */
export function ReadOnlyStatus({ api }: { api: KineticApi }) {
  const project = useSyncExternalStore(api.project.subscribe, api.project.get, api.project.get);
  const readOnly = project?.readOnly === "newer-version";
  return (
    <span data-status="read-only">
      <BadgeGroup
        label={readOnly ? api.t("read-only-status.label") : ""}
        announce={false}
        slots="icon"
        badges={[
          readOnly ? (
            <Badge key="read-only" name="read-only" tone="warn" icon={<LockIcon />} />
          ) : null,
        ]}
      />
    </span>
  );
}
