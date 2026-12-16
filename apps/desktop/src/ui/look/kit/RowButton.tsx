/**
 * RowButton: a full-width row in a list that is one button (a recent project, a check that opens
 * its file). It has no look of its own beyond hover, press and focus: the row's content and its
 * padding come from the caller, which also passes `className` (placement only). `label` is the
 * accessible name when the visible text alone does not say it; `title` is the hover text;
 * `describedBy` names what describes it (a hidden hint of what choosing it does). A list with one
 * tab stop (arrow keys between its rows) passes `tabIndex` and `onKeyDown`; `disabled` while
 * choosing a row can do nothing: it says so (`aria-disabled`) and ignores a click, but stays
 * focusable, so the keyboard isn't dropped to the page when a row turns disabled under it.
 * `expanded`: a row that shows rows under it (a tree's group) says whether they show.
 */
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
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
  disabled?: boolean;
  expanded?: boolean;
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
  disabled,
  expanded,
}: RowButtonProps) {
  return (
    <button
      type="button"
      className={["k-rowbtn", className].filter(Boolean).join(" ")}
      aria-label={label}
      aria-describedby={describedBy}
      title={title}
      tabIndex={tabIndex}
      aria-disabled={disabled ? true : undefined}
      aria-expanded={expanded}
      onKeyDown={onKeyDown}
      onClick={disabled ? undefined : onClick}
    >
      {children}
    </button>
  );
}
