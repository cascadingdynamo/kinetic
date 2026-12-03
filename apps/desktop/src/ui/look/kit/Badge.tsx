/**
 * Badge: a count (or a state) as an icon and a number, in a status tone. It is only the face:
 * the words belong in the control's tooltip and accessible label, so the badge is aria-hidden.
 * `BadgeSlot` reserves the room of the widest badge ("99+"), so a count that changes, appears or
 * goes never moves anything beside it.
 */
import type { ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";

export type BadgeTone = "bad" | "warn" | "ok" | "dim";

/** "7", or "99+" past 99. */
export const badgeCount = (n: number): string => (n > 99 ? "99+" : String(n));

export function Badge({
  tone,
  icon,
  count,
  name,
}: {
  tone: BadgeTone;
  icon: ReactNode;
  /** Left out for a state badge (an icon alone). */
  count?: number;
  /** `data-badge`, for tests and styles: an id, never shown or read (the words are the
      control's), so plain text, not `Text`. */
  name: string;
}) {
  return (
    <span className={`k-badge k-badge--${tone}`} data-badge={name} aria-hidden="true">
      <IconSizeProvider size="sm">{icon}</IconSizeProvider>
      {count !== undefined && <span className="k-badge-count">{badgeCount(count)}</span>}
    </span>
  );
}

/** A fixed place for one badge (or none). */
export function BadgeSlot({ children }: { children?: ReactNode }) {
  return (
    <span className="k-badge-slot" data-badge-slot>
      {children}
    </span>
  );
}
