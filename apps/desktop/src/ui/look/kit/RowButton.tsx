/**
 * RowButton: a full-width row in a list that is one button (a recent project, a check that opens
 * its file). It has no look of its own beyond hover, press and focus: the row's content and its
 * padding come from the caller, which also passes `className` (placement only). `label` is the
 * accessible name when the visible text alone does not say it; `title` is the hover text;
 * `describedBy` names what describes it (a hidden hint of what choosing it does). A list with one
 * tab stop (arrow keys between its rows) passes `tabIndex` and `onKeyDown`; one whose rows can be
 * dragged, `onPointerDown`; `disabled` while
 * choosing a row can do nothing: it says so (`aria-disabled`) and ignores a click and a press, but stays
 * focusable, so the keyboard isn't dropped to the page when a row turns disabled under it.
 * `treeItem`: a row of a tree (`role="treeitem"`, its list `role="tree"`): its level, its place
 * among the rows beside it, only on a row with rows under it whether they show, and, in a list whose
 * keys act on one row, whether it is that one (`selected`).
 */
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import type { Text } from "./text.js";

export interface RowButtonProps {
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  label?: Text<"aria">;
  title?: Text<"tooltip">;
  describedBy?: string;
  className?: string;
  tabIndex?: 0 | -1;
  onKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void;
  onPointerDown?: (e: PointerEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  treeItem?: TreeItem;
}

export interface TreeItem {
  level: number;
  setSize: number;
  posInSet: number;
  expanded?: boolean;
  /** The row the list's keys act on, on the quiet band of a chosen one. */
  selected?: boolean;
  /** The id of its rows' `role="group"` while they show (it is not inside the row). */
  owns?: string;
}

export function RowButton({
  onClick,
  children,
  label,
  title,
  describedBy,
  className,
  tabIndex,
  onKeyDown,
  onPointerDown,
  disabled,
  treeItem,
}: RowButtonProps) {
  const cls = ["k-rowbtn", className].filter(Boolean).join(" ");
  const tree = treeItem && {
    role: "treeitem",
    "aria-level": treeItem.level,
    "aria-setsize": treeItem.setSize,
    "aria-posinset": treeItem.posInSet,
    "aria-expanded": treeItem.expanded,
    "aria-selected": treeItem.selected,
    "aria-owns": treeItem.owns,
  };
  return (
    <button
      type="button"
      className={cls}
      aria-label={label}
      aria-describedby={describedBy}
      title={title}
      tabIndex={tabIndex}
      aria-disabled={disabled ? true : undefined}
      {...tree}
      onKeyDown={onKeyDown}
      onPointerDown={disabled ? undefined : onPointerDown}
      onClick={disabled ? undefined : onClick}
    >
      {children}
    </button>
  );
}
