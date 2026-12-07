/**
 * IconButton: an action shown as an icon only. `label` is required: it is the accessible name and
 * the tooltip ("Play (Space)" with a shortcut). `pressed` makes it a toggle (aria-pressed); `on` only
 * tints it as in use (a menu button whose setting is not the default).
 * `size`: "lg" is the play button and gives its icon the "lg" size (an icon's own `size` wins); "sm" is the compact one;
 * "row" is a 24px square (WCAG 2.5.8) for a button inside a text row, such as a disclosure chevron.
 * `text` shows a short value instead of an icon ("Fit", "100%"), in mono figures; the accessible
 * name then holds it too ("Zoom: Fit", WCAG 2.5.3 Label in Name). Give `icon` or `text`, not both.
 * `caption` adds a short name after the icon, at one fixed width (`--k-iconbtn-caption-w`), for a
 * button whose state is a name no icon or badge can tell apart (the Preview's Safe Zones set). A
 * long name ends in an ellipsis. The accessible name is always "label: caption" ("Safe Zones:
 * Reels"); the tooltip is the label, or "label: caption" when the caption is cut. The caption is
 * dim until `on`, like the icon.
 * `tooltip={false}` drops the tooltip for a control everyone already reads, the close X (owner,
 * 2026-12-02); `label` stays required and stays the accessible name.
 * `className` is for placement only (margins, grid or flex placement); look-kit.test.ts checks it.
 */
import {
  type ButtonHTMLAttributes,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { t } from "../../../shared/strings/index.js";
import { IconSizeProvider } from "../icons.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

interface IconButtonBase
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "title"> {
  /** A button verb, a command's name, or an accessible name. */
  label: Text<"button" | "menu" | "aria">;
  pressed?: boolean;
  on?: boolean;
  size?: "sm" | "md" | "lg" | "row";
  /** Why it can't be used now ("Add a clip to play"): it greys (`aria-disabled`, still a Tab stop
      so the reason is heard), a click does nothing, and the reason is its tooltip and description. */
  disabledReason?: Text<"tooltip" | "description">;
}

/** A shortcut shows in the tooltip, so a button without a tooltip takes no shortcut. `false`:
    no tooltip (a close X); the label is still the accessible name. */
type IconButtonTip = { tooltip?: true; shortcut?: string } | { tooltip: false; shortcut?: never };

export type IconButtonProps = IconButtonBase &
  IconButtonTip &
  (
    | { icon: ReactNode; text?: never; caption?: Text<"label"> }
    | { text: Text<"label">; icon?: never; caption?: never }
  );

export function IconButton({
  icon,
  text,
  caption,
  label,
  shortcut,
  pressed,
  on,
  size = "md",
  tooltip = true,
  disabledReason,
  className,
  ...rest
}: IconButtonProps) {
  const cls = [
    "k-iconbtn",
    size !== "md" && `k-iconbtn--${size}`,
    text !== undefined && "k-iconbtn--text",
    caption !== undefined && "k-iconbtn--caption",
    on && "k-iconbtn--on",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const captionEl = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the caption changes
  useLayoutEffect(() => {
    const c = captionEl.current;
    setCut(!!c && c.scrollWidth > c.clientWidth);
  }, [caption]);
  const value = text ?? caption;
  // "Safe Zones: Reels": one message, so a language can order or punctuate it its own way
  const named = value === undefined ? label : t("kit.iconButton.named", { label, value });
  const button = (
    <button
      type="button"
      className={cls}
      aria-label={named}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      {...rest}
      {...(disabledReason === undefined
        ? {}
        : { "aria-disabled": true, onClick: undefined, onPointerDown: undefined })}
    >
      {text ?? <IconSizeProvider size={size === "lg" ? "lg" : undefined}>{icon}</IconSizeProvider>}
      {caption !== undefined && (
        <span ref={captionEl} className="k-iconbtn-caption">
          {caption}
        </span>
      )}
    </button>
  );
  if (disabledReason !== undefined)
    return (
      <Tooltip title={disabledReason} describe>
        {button}
      </Tooltip>
    );
  if (!tooltip) return button;
  return (
    <Tooltip title={cut ? named : label} shortcut={shortcut} describe={value === undefined}>
      {button}
    </Tooltip>
  );
}
