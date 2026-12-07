/**
 * Badge: a count (or a state) as an icon and a number, in a status tone. It is only the face:
 * the words belong in the control's tooltip and accessible label, so the badge is aria-hidden.
 * `BadgeSlot` reserves the room of the widest badge ("99+"), so a count that changes, appears or
 * goes never moves anything beside it.
 * `caption` gives a state badge a short name after its icon ("Read only"), where the icon alone
 * can't tell two look-alike things apart (the Code viewer from the Code Editor): one fixed width
 * (`--k-badge-caption-w`) whatever it says, an ellipsis past it, and kept when it is "" (the state
 * changed, the room stays). It says the group's label (a `status` text, sentence case), which is
 * what is read and the tooltip, so the words shown and the words read are the same.
 */
import type { ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";
import type { NoText, Text } from "./text.js";

export type BadgeTone = "bad" | "warn" | "ok" | "dim";

/** "7", or "99+" past 99. */
export const badgeCount = (n: number): string => (n > 99 ? "99+" : String(n));

export function Badge({
  tone,
  icon,
  count,
  caption,
  name,
}: {
  tone: BadgeTone;
  icon: ReactNode;
  /** Left out for a state badge (an icon alone). */
  count?: number;
  /** A state's short name after the icon, in one fixed width ("": its room, empty). */
  caption?: Text<"status"> | NoText;
  /** `data-badge`, for tests and styles: an id, never shown or read (the words are the
      control's), so plain text, not `Text`. */
  name: string;
}) {
  return (
    <span className={`k-badge k-badge--${tone}`} data-badge={name} aria-hidden="true">
      <IconSizeProvider size="sm">{icon}</IconSizeProvider>
      {count !== undefined && <span className="k-badge-count">{badgeCount(count)}</span>}
      {caption !== undefined && <span className="k-badge-caption">{caption}</span>}
    </span>
  );
}

/** A fixed place for one badge (or none). `size="icon"` is as wide as a state badge (an icon
    alone, `--k-badge-icon-slot-w`), for a row of states with no counts; `"caption"`, as wide
    as its captioned badge (one fixed width itself). */
export function BadgeSlot({ children, size }: { children?: ReactNode; size?: "icon" | "caption" }) {
  return (
    <span className={size ? `k-badge-slot k-badge-slot--${size}` : "k-badge-slot"} data-badge-slot>
      {children}
    </span>
  );
}
