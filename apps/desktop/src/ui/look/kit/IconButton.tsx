/**
 * IconButton: an action shown as an icon only. `label` is required: it is the accessible name and
 * the tooltip ("Play (Space)" with a shortcut). `pressed` makes it a toggle (aria-pressed); `on` only
 * tints it as in use (a menu button whose setting is not the default).
 * `size`: "lg" is the play button and gives its icon the "lg" size (an icon's own `size` wins); "sm" is the compact one;
 * "row" is a 24px square (WCAG 2.5.8) for a button inside a text row, such as a disclosure chevron.
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "title"> {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  pressed?: boolean;
  on?: boolean;
  size?: "sm" | "md" | "lg" | "row";
}

export function IconButton({
  icon,
  label,
  shortcut,
  pressed,
  on,
  size = "md",
  className,
  ...rest
}: IconButtonProps) {
  const cls = ["k-iconbtn", size !== "md" && `k-iconbtn--${size}`, on && "k-iconbtn--on", className]
    .filter(Boolean)
    .join(" ");
  return (
    <Tooltip title={label} shortcut={shortcut}>
      <button
        type="button"
        className={cls}
        aria-label={label}
        {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
        {...rest}
      >
        <IconSizeProvider size={size === "lg" ? "lg" : undefined}>{icon}</IconSizeProvider>
      </button>
    </Tooltip>
  );
}
