import "./check-count.css";
import { useSyncExternalStore } from "react";
import type { KineticApi } from "../../extension-api/index.js";
import { AlertIcon, CheckIcon, CloseIcon } from "../../look/icons.js";
import { Badge, BadgeSlot } from "../../look/kit/Badge.js";
import { Tooltip } from "../../look/kit/Tooltip.js";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "All checks pass", "1 error", "2 errors, 1 warning". */
function describe(errors: number, warnings: number): string {
  if (errors + warnings === 0) return "All checks pass";
  if (warnings === 0) return count(errors, "error");
  if (errors === 0) return count(warnings, "warning");
  return `${count(errors, "error")}, ${count(warnings, "warning")}`;
}

/**
 * The check count as badges: errors, then warnings, each in its own fixed slot; a quiet tick when
 * all pass. The words are the tooltip, the button's label and a polite announcement. With no
 * project and no checks the slot stays, empty, so nothing beside it moves.
 */
export function CheckCount({ api }: { api: KineticApi }) {
  const { errors, warnings } = useSyncExternalStore(api.checks.subscribe, api.checks.counts);
  const project = useSyncExternalStore(api.project.subscribe, api.project.get);
  const total = errors + warnings;
  const shown = project !== null || total > 0;
  const words = shown ? describe(errors, warnings) : "";
  return (
    <span className="k-check-count" data-status="checks" data-count={shown ? total : undefined}>
      {shown && (
        <Tooltip title={words}>
          <button
            type="button"
            className="k-status-item k-check-count-button"
            aria-label={words}
            onClick={() => void api.runCommand("window.show.checks")}
          >
            <BadgeSlot>
              {errors > 0 && <Badge name="error" tone="bad" icon={<CloseIcon />} count={errors} />}
            </BadgeSlot>
            <BadgeSlot>
              {warnings > 0 && (
                <Badge name="warning" tone="warn" icon={<AlertIcon />} count={warnings} />
              )}
              {total === 0 && <Badge name="pass" tone="dim" icon={<CheckIcon />} />}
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
