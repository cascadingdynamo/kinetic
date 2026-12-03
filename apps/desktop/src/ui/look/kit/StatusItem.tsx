/**
 * StatusItem: one fact in the status bar (frame, speed, check count). With `onClick` it is a
 * button (e.g. the check count opens Live Checks) and `tooltip` says what clicking does.
 */
import type { ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

export interface StatusItemProps {
  children: ReactNode;
  icon?: ReactNode;
  tone?: "default" | "ok" | "warn" | "bad";
  onClick?: () => void;
  tooltip?: Text<"tooltip" | "status">;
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
      <IconSizeProvider size="sm">
        {icon}
        {children}
      </IconSizeProvider>
    </button>
  ) : (
    <span className={cls}>
      <IconSizeProvider size="sm">
        {icon}
        {children}
      </IconSizeProvider>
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
