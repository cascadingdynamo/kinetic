import "./check-count.css";
import { useSyncExternalStore } from "react";
import type { KineticApi } from "../../extension-api/index.js";
import { AlertIcon, CheckIcon, CloseIcon } from "../../look/icons.js";
import { StatusItem } from "../../look/kit/StatusItem.js";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "All checks pass", "1 error", "2 errors, 1 warning". */
function describe(errors: number, warnings: number): string {
  if (errors + warnings === 0) return "All checks pass";
  if (warnings === 0) return count(errors, "error");
  if (errors === 0) return count(warnings, "warning");
  return `${count(errors, "error")}, ${count(warnings, "warning")}`;
}

/** Errors plus warnings across every check source. Hidden with no project and no checks. */
export function CheckCount({ api }: { api: KineticApi }) {
  const { errors, warnings } = useSyncExternalStore(api.checks.subscribe, api.checks.counts);
  const project = useSyncExternalStore(api.project.subscribe, api.project.get);
  const total = errors + warnings;
  if (project === null && total === 0) return null;
  const tone = total === 0 ? "ok" : errors > 0 ? "bad" : "warn";
  const icon = total === 0 ? <CheckIcon /> : errors > 0 ? <CloseIcon /> : <AlertIcon />;
  return (
    <span className="k-check-count" data-status="checks" data-count={total}>
      <StatusItem
        tone={tone}
        icon={icon}
        tooltip="Open Live Checks"
        onClick={() => void api.runCommand("window.show.checks")}
      >
        {describe(errors, warnings)}
      </StatusItem>
    </span>
  );
}
