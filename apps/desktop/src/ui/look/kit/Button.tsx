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
  size?: "md" | "sm";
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
    size === "sm" && "k-btn--sm",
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
