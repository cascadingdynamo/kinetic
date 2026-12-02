/**
 * IconButton: an action shown as an icon only. `label` is required: it is the accessible name and
 * the tooltip ("Play (Space)" with a shortcut). `pressed` makes it a toggle (aria-pressed); `on` only
 * tints it as in use (a menu button whose setting is not the default).
 * `size`: "lg" is the play button and gives its icon the "lg" size (an icon's own `size` wins); "sm" is the compact one;
 * "row" is a 24px square (WCAG 2.5.8) for a button inside a text row, such as a disclosure chevron.
 * `text` shows a short value instead of an icon ("Fit", "100%"), in mono figures; the accessible
 * name then holds it too ("Zoom: Fit", WCAG 2.5.3 Label in Name). Give `icon` or `text`, not both.
 * `className` is for placement only (margins, grid or flex placement); look-kit.test.ts checks it.
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";

interface IconButtonBase
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "title"> {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  on?: boolean;
  size?: "sm" | "md" | "lg" | "row";
}

export type IconButtonProps = IconButtonBase &
  ({ icon: ReactNode; text?: never } | { text: string; icon?: never });

export function IconButton({
  icon,
  text,
  label,
  shortcut,
  pressed,
  on,
  size = "md",
  className,
  ...rest
}: IconButtonProps) {
  const cls = [
    "k-iconbtn",
    size !== "md" && `k-iconbtn--${size}`,
    text !== undefined && "k-iconbtn--text",
    on && "k-iconbtn--on",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Tooltip title={label} shortcut={shortcut}>
      <button
        type="button"
        className={cls}
        aria-label={text === undefined ? label : `${label}: ${text}`}
        {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
        {...rest}
      >
        {text ?? (
          <IconSizeProvider size={size === "lg" ? "lg" : undefined}>{icon}</IconSizeProvider>
        )}
      </button>
    </Tooltip>
  );
}
