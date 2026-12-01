/** The status bar along the bottom of the window: StatusItems, grouped left and right. */
import type { ReactNode } from "react";
import { runCommand } from "../commands/registry.js";
import { AlertIcon, CheckIcon, CloseIcon } from "../look/icons.js";
import { StatusItem } from "../look/kit/StatusItem.js";
import { allProblems, useStore } from "../store.js";

export interface StatusBarProps {
  left?: ReactNode;
  right?: ReactNode;
}

export function StatusBar({ left, right }: StatusBarProps) {
  return (
    <footer className="k-statusbar">
      <div className="k-statusbar-left">{left}</div>
      <div className="k-statusbar-right">{right}</div>
    </footer>
  );
}

/** How many problems the project has (project problems and failed clips); opens the Problems panel. */
export function ProblemsStatus() {
  const problems = useStore(allProblems);
  const clipErrors = useStore((s) => s.clipErrors);
  const open = useStore((s) => s.project !== null);
  if (!open && problems.length === 0) return null;
  const total = problems.length + clipErrors.length;
  const errors = problems.filter((p) => p.severity === "error").length + clipErrors.length;
  const tone = total === 0 ? "ok" : errors > 0 ? "bad" : "warn";
  const text = total === 0 ? "No problems" : total === 1 ? "1 problem" : `${total} problems`;
  const icon = total === 0 ? <CheckIcon /> : errors > 0 ? <CloseIcon /> : <AlertIcon />;
  return (
    <span data-status="problems" data-count={total}>
      <StatusItem
        tone={tone}
        icon={icon}
        tooltip="Show problems"
        onClick={() => void runCommand("window.show.problems")}
      >
        {text}
      </StatusItem>
    </span>
  );
}
