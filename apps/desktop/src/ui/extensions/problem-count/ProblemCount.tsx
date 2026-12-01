import { useSyncExternalStore } from "react";
import type { KineticApi } from "../../extension-api/index.js";
import { AlertIcon, CheckIcon, CloseIcon } from "../../look/icons.js";
import { StatusItem } from "../../look/kit/StatusItem.js";

/** Errors plus warnings across every problem source. Hidden with no project and no problems. */
export function ProblemCount({ api }: { api: KineticApi }) {
  const { errors, warnings } = useSyncExternalStore(api.problems.subscribe, api.problems.counts);
  const project = useSyncExternalStore(api.project.subscribe, api.project.get);
  const total = errors + warnings;
  if (project === null && total === 0) return null;
  const tone = total === 0 ? "ok" : errors > 0 ? "bad" : "warn";
  const text = total === 0 ? "No problems" : total === 1 ? "1 problem" : `${total} problems`;
  const icon = total === 0 ? <CheckIcon /> : errors > 0 ? <CloseIcon /> : <AlertIcon />;
  return (
    <span data-status="problems" data-count={total}>
      <StatusItem
        tone={tone}
        icon={icon}
        tooltip="Show problems"
        onClick={() => void api.runCommand("window.show.problems")}
      >
        {text}
      </StatusItem>
    </span>
  );
}
