/**
 * Button: runs an action. Variants: "default" (most actions), "primary" (the one main action in
 * a view or dialog; at most one), "ghost" (toolbars and quiet actions), "danger" (destructive).
 * A `tooltip` (with an optional `shortcut`) wraps it in a Tooltip.
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "primary" | "ghost" | "danger";
  /** "row": the compact look at a 24px height, a WCAG 2.5.8 target in a tight row (a status
      bar, the Code Editor's tab row). */
  size?: "md" | "sm" | "row";
  icon?: ReactNode;
  /** A tooltip, or the name of the command the button runs. */
  tooltip?: Text<"tooltip" | "menu">;
  shortcut?: string;
}

export function Button({
  variant = "default",
  size = "md",
  icon,
  tooltip,
  shortcut,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  const cls = [
    "k-btn",
    variant !== "default" && `k-btn--${variant}`,
    size !== "md" && "k-btn--sm",
    size === "row" && "k-btn--row",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const button = (
    <button type={type} className={cls} {...rest}>
      {icon}
      {children}
    </button>
  );
  return tooltip ? (
    <Tooltip title={tooltip} shortcut={shortcut}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
