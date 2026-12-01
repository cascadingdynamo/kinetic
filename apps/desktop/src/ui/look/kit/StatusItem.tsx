/**
 * StatusItem: one fact in the status bar (frame, speed, problem count). With `onClick` it is a
 * button (e.g. the problem count opens Problems) and `tooltip` says what clicking does.
 */
import type { ReactNode } from "react";
import { Tooltip } from "./Tooltip.js";

export interface StatusItemProps {
  children: ReactNode;
  icon?: ReactNode;
  tone?: "default" | "ok" | "warn" | "bad";
  onClick?: () => void;
  tooltip?: string;
  shortcut?: string;
}

export function StatusItem({
  children,
  icon,
  tone = "default",
  onClick,
  tooltip,
  shortcut,
}: StatusItemProps) {
  const cls = tone === "default" ? "k-status-item" : `k-status-item k-status-item--${tone}`;
  const item = onClick ? (
    <button type="button" className={cls} onClick={onClick}>
      {icon}
      {children}
    </button>
  ) : (
    <span className={cls}>
      {icon}
      {children}
    </span>
  );
  return tooltip ? (
    <Tooltip title={tooltip} shortcut={shortcut}>
      {item}
    </Tooltip>
  ) : (
    item
  );
}
