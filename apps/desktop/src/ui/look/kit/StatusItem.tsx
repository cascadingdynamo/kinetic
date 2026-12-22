/**
 * StatusItem: one fact in the status bar (frame, speed, check count). With `onClick` it is a
 * button (e.g. the check count opens Live Checks) and `tooltip` says what clicking does.
 * With `cutTip` (its whole words) it gives way when the bar is full: the words end in an ellipsis
 * and the tooltip says them whole. Without it an item keeps its width.
 */
import { type ReactNode, useRef } from "react";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";
import { useIsCut } from "./use-is-cut.js";

export interface StatusItemProps {
  children: ReactNode;
  icon?: ReactNode;
  tone?: "default" | "ok" | "warn" | "bad";
  onClick?: () => void;
  tooltip?: Text<"tooltip" | "status">;
  shortcut?: string;
  cutTip?: Text<"tooltip" | "status" | "aria">;
}

export function StatusItem({
  children,
  icon,
  tone = "default",
  onClick,
  tooltip,
  shortcut,
  cutTip,
}: StatusItemProps) {
  const text = useRef<HTMLSpanElement>(null);
  const cut = useIsCut(text, [cutTip]);
  const tip = cut ? cutTip : tooltip;
  const cls = `k-status-item${tone === "default" ? "" : ` k-status-item--${tone}`}${cutTip ? " k-status-item--shrink" : ""}`;
  const words = cutTip ? (
    <span ref={text} className="k-status-item-text">
      {children}
    </span>
  ) : (
    children
  );
  const item = onClick ? (
    <button type="button" className={cls} onClick={onClick}>
      <IconSizeProvider size="sm">
        {icon}
        {words}
      </IconSizeProvider>
    </button>
  ) : (
    <span className={cls}>
      <IconSizeProvider size="sm">
        {icon}
        {words}
      </IconSizeProvider>
    </span>
  );
  // the anchor is there whether the words are cut or not, so a cut never draws the item anew
  const title = tip ?? cutTip;
  return title ? (
    <Tooltip title={title} shortcut={shortcut} disabled={!tip}>
      {item}
    </Tooltip>
  ) : (
    item
  );
}
