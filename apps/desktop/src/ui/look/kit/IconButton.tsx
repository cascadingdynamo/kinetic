/**
 * IconButton: an action shown as an icon only. `label` is required: it is the accessible name and
 * the tooltip ("Play (Space)" with a shortcut). `pressed` makes it a toggle (aria-pressed); `on` only
 * tints it as in use (a menu button whose setting is not the default).
 * `size`: "lg" is the play button and gives its icon the "lg" size (an icon's own `size` wins); "sm" is the compact one;
 * "row" is a 24px square (WCAG 2.5.8) for a button inside a text row, such as a disclosure chevron.
 * `text` shows a short value instead of an icon ("Fit", "100%"), in mono figures; the accessible
 * name then holds it too ("Zoom: Fit", WCAG 2.5.3 Label in Name). Give `icon` or `text`, not both.
 * `tooltip={false}` drops the tooltip for a control everyone already reads, the close X (owner,
 * 2026-12-02); `label` stays required and stays the accessible name.
 * `className` is for placement only (margins, grid or flex placement); look-kit.test.ts checks it.
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";

interface IconButtonBase
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "title"> {
  label: string;
  pressed?: boolean;
  on?: boolean;
  size?: "sm" | "md" | "lg" | "row";
}

/** A shortcut shows in the tooltip, so a button without a tooltip takes no shortcut. `false`:
    no tooltip (a close X); the label is still the accessible name. */
type IconButtonTip = { tooltip?: true; shortcut?: string } | { tooltip: false; shortcut?: never };

export type IconButtonProps = IconButtonBase &
  IconButtonTip &
  ({ icon: ReactNode; text?: never } | { text: string; icon?: never });

export function IconButton({
  icon,
  text,
  label,
  shortcut,
  pressed,
  on,
  size = "md",
  tooltip = true,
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
  const button = (
    <button
      type="button"
      className={cls}
      aria-label={text === undefined ? label : `${label}: ${text}`}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      {...rest}
    >
      {text ?? <IconSizeProvider size={size === "lg" ? "lg" : undefined}>{icon}</IconSizeProvider>}
    </button>
  );
  if (!tooltip) return button;
  return (
    <Tooltip title={label} shortcut={shortcut}>
      {button}
    </Tooltip>
  );
}
