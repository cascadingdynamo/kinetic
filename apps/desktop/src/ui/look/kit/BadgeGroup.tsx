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
 * - `place="tab"` sits in a dock tab, as tall as the tab, with no padding of its own. It is never
 *   a button (a control inside a tab is a nested control; `onClick` is ignored) and never speaks
 *   (the status bar's count already does). Its words are the tooltip and go up to the tab through
 *   `BadgeWordsProvider`, which puts them in the tab's own name.
 * - `slots="icon"`: each slot as wide as a state badge (an icon, no count), for states.
 * - `slots="caption"`: a state badge with its short name (`Badge caption`), one fixed width.
 */
import { createContext, type ReactNode, useContext, useLayoutEffect } from "react";
import { BadgeSlot } from "./Badge.js";
import { Tooltip } from "./Tooltip.js";
import type { NoText, Text } from "./text.js";
import { Announce, VisuallyHidden } from "./VisuallyHidden.js";

const BadgeWordsContext = createContext<((words: string) => void) | null>(null);

/** Wraps a container that names itself after the `place="tab"` badges inside it (a dock tab):
    `onWords` gets their words, and "" when they go. Keep `onWords` stable. */
export function BadgeWordsProvider({
  onWords,
  children,
}: {
  onWords: ((words: string) => void) | null;
  children: ReactNode;
}) {
  return <BadgeWordsContext.Provider value={onWords}>{children}</BadgeWordsContext.Provider>;
}

export interface BadgeGroupProps {
  /** The words of the counts ("2 errors, 1 warning"): tooltip, accessible name, live region. */
  label: Text<"status"> | NoText;
  badges: readonly (ReactNode | null)[];
  onClick?: () => void;
  place?: "status" | "inline" | "tab";
  /** Add the live region (default true). */
  announce?: boolean;
  /** "icon": slots for state badges (an icon alone), narrower than a count's; "caption": for a
      state badge with its short name (`Badge caption`). */
  slots?: "count" | "icon" | "caption";
}

export function BadgeGroup({
  label,
  badges,
  onClick,
  place = "status",
  announce = true,
  slots: slotSize = "count",
}: BadgeGroupProps) {
  const inTab = place === "tab";
  const tell = useContext(BadgeWordsContext);
  useLayoutEffect(() => {
    if (!inTab || !tell) return;
    tell(label);
    return () => tell("");
  }, [inTab, tell, label]);
  // Index keys are right here: a slot is its position (errors, warnings), never reordered.
  const slots = badges.map((b, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: slots never reorder
    <BadgeSlot key={i} {...(slotSize === "count" ? {} : { size: slotSize })}>
      {b}
    </BadgeSlot>
  ));
  const inner = place === "status" ? "k-badge-row k-status-item" : "k-badge-row";
  let face: ReactNode;
  if (label !== "" && onClick && !inTab) {
    face = (
      <Tooltip title={label}>
        <button type="button" className={inner} aria-label={label} onClick={onClick}>
          {slots}
        </button>
      </Tooltip>
    );
  } else if (label !== "") {
    face = (
      // In a tab the words are the tab's own name: not described a second time.
      <Tooltip title={label} describe={!inTab}>
        <span className={inner}>
          {slots}
          {!announce && !inTab && <VisuallyHidden>{label}</VisuallyHidden>}
        </span>
      </Tooltip>
    );
  } else {
    face = <span className={inner}>{slots}</span>;
  }
  return (
    <span className={`k-badge-group k-badge-group--${place}`} data-badge-group>
      {face}
      {announce && !inTab && <Announce>{label}</Announce>}
    </span>
  );
}
