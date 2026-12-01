/**
 * BadgeGroup: the one way to show counts. A fixed row of badge slots (`null` = an empty slot), so
 * the width never depends on the counts. The words ("2 errors, 1 warning") are the tooltip, the
 * button's accessible label and a polite live region; the badges themselves are aria-hidden.
 *
 * - `onClick` and a label: a button (in the status bar, it opens something).
 * - no `onClick`: a plain span; the live region carries the words (or, with `announce={false}`, a
 *   visually hidden copy of them).
 * - an empty label: the same empty slots and no button (no project yet).
 * - `place="status"` has the status bar item's height and padding; `"inline"` sits in a panel.
 */
import type { ReactNode } from "react";
import { BadgeSlot } from "./Badge.js";
import { Tooltip } from "./Tooltip.js";
import { Announce, VisuallyHidden } from "./VisuallyHidden.js";

export interface BadgeGroupProps {
  label: string;
  badges: readonly (ReactNode | null)[];
  onClick?: () => void;
  place?: "status" | "inline";
  /** Add the live region (default true). */
  announce?: boolean;
}

export function BadgeGroup({
  label,
  badges,
  onClick,
  place = "status",
  announce = true,
}: BadgeGroupProps) {
  // Index keys are right here: a slot is its position (errors, warnings), never reordered.
  const slots = badges.map((b, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: slots never reorder
    <BadgeSlot key={i}>{b}</BadgeSlot>
  ));
  const inner = place === "status" ? "k-badge-row k-status-item" : "k-badge-row";
  let face: ReactNode;
  if (label !== "" && onClick) {
    face = (
      <Tooltip title={label}>
        <button type="button" className={inner} aria-label={label} onClick={onClick}>
          {slots}
        </button>
      </Tooltip>
    );
  } else if (label !== "") {
    face = (
      <Tooltip title={label}>
        <span className={inner}>
          {slots}
          {!announce && <VisuallyHidden>{label}</VisuallyHidden>}
        </span>
      </Tooltip>
    );
  } else {
    face = <span className={inner}>{slots}</span>;
  }
  return (
    <span className={`k-badge-group k-badge-group--${place}`} data-badge-group>
      {face}
      {announce && <Announce>{label}</Announce>}
    </span>
  );
}
