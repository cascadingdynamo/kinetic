import { useSyncExternalStore } from "react";
import type { ApiText, KineticApi } from "../../extension-api/index.js";
import { AlertIcon, CheckIcon, ErrorIcon } from "../../look/icons.js";
import { Badge } from "../../look/kit/Badge.js";
import { BadgeGroup } from "../../look/kit/BadgeGroup.js";

/** "All checks pass", "1 error", "2 errors, 1 warning": the owner's keys (core strings en/, `check-count.*`). */
function describe(api: KineticApi, errors: number, warnings: number): ApiText {
  if (errors + warnings === 0) return api.t("check-count.status.pass");
  if (warnings === 0) return api.t("check-count.status.errors", { errors });
  if (errors === 0) return api.t("check-count.status.warnings", { warnings });
  return api.t("check-count.status.both", { errors, warnings });
}

/**
 * The check count as badges: errors, then warnings, each in its own fixed slot; a quiet tick when
 * all pass. The words are the tooltip, the button's label and a polite announcement (all from
 * `BadgeGroup`). With no project and no checks the slots stay, empty, so nothing beside them moves.
 */
export function CheckCount({ api }: { api: KineticApi }) {
  const { errors, warnings } = useSyncExternalStore(api.checks.subscribe, api.checks.counts);
  const project = useSyncExternalStore(api.project.subscribe, api.project.get);
  const total = errors + warnings;
  const shown = project !== null || total > 0;
  return (
    <span data-status="checks" data-count={shown ? total : undefined}>
      <BadgeGroup
        label={shown ? describe(api, errors, warnings) : ""}
        onClick={() => void api.runCommand("window.show.checks")}
        badges={[
          errors > 0 ? (
            <Badge key="error" name="error" tone="bad" icon={<ErrorIcon />} count={errors} />
          ) : null,
          warnings > 0 ? (
            <Badge key="warning" name="warning" tone="warn" icon={<AlertIcon />} count={warnings} />
          ) : shown && total === 0 ? (
            <Badge key="pass" name="pass" tone="dim" icon={<CheckIcon />} />
          ) : null,
        ]}
      />
    </span>
  );
}
