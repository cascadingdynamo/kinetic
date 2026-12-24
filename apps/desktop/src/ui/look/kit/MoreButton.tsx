/**
 * MoreButton: opens the list of what a row had no room for (the dock strip's hidden tabs). Its
 * face is a badge: a chevron and the count. `label` ("2 more tabs") is its accessible name and
 * its tooltip. It is a menu button (`aria-haspopup`, `expanded`): the caller opens a kit `Menu`
 * under it in `onOpen`. Not for a fixed set of actions (that is a plain button and a Menu).
 * Keyboard: Enter, Space or Down opens. A click does not move the keyboard focus to it, so Space
 * plays again after a mouse click.
 * Its width is one badge slot ("99+"), so a changing count never moves anything. With a count of
 * 0 it keeps its place but is hidden: no Tab stop, nothing read, no tooltip.
 * Compact: under an element with the `MORE_COMPACT` attribute (a row too narrow for the count),
 * it shows the chevron alone, narrower by the count; its name and tooltip still say how many.
 * An attribute on an ancestor, so a row that measures itself can set it without a render.
 * Set it on the button's nearest holder only, never on a whole region: every MoreButton under
 * it goes compact.
 * `state`: the icon of something in the list that is on and must be seen (the Preview is muted): a
 * small mark over the lower corner, in the colour of a pressed button. It takes no room, and the
 * chevron stays, so the button still reads as a menu; `label` says it too. It reaches a little
 * below the button, so not in a strip that clips there or over a list that opens downward.
 * `className` is for placement only.
 */
import type { ReactNode, Ref } from "react";
import { ChevronDownIcon, IconSizeProvider } from "../icons.js";
import { Badge, BadgeSlot } from "./Badge.js";
import { Tooltip } from "./Tooltip.js";
import type { Text } from "./text.js";

/** The attribute on an ancestor that makes a MoreButton compact (the chevron alone). */
export const MORE_COMPACT = "data-more-compact";

export interface MoreButtonProps {
  count: number;
  /** the words: the accessible name and the tooltip ("2 more tabs") */
  label: Text<"tooltip" | "aria">;
  /** the list is open */
  expanded: boolean;
  onOpen: () => void;
  state?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
  className?: string;
}

export function MoreButton({
  count,
  label,
  expanded,
  onOpen,
  state,
  ref,
  className,
}: MoreButtonProps) {
  const empty = count === 0;
  const cls = ["k-morebtn", empty && "k-morebtn--empty", className].filter(Boolean).join(" ");
  const button = (
    <button
      ref={ref}
      type="button"
      className={cls}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={expanded}
      {...(empty ? { "aria-hidden": true, tabIndex: -1 } : {})}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" || expanded) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <BadgeSlot>
        <Badge tone="dim" icon={<ChevronDownIcon />} count={count} name="more" />
      </BadgeSlot>
      {state && (
        <span className="k-morebtn-state" aria-hidden="true">
          <IconSizeProvider size="xs">{state}</IconSizeProvider>
        </span>
      )}
    </button>
  );
  return empty ? button : <Tooltip title={label}>{button}</Tooltip>;
}
