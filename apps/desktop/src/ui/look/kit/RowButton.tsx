/**
 * RowButton: a full-width row in a list that is one button (a recent project, a check that opens
 * its file). It has no look of its own beyond hover, press and focus: the row's content and its
 * padding come from the caller, which also passes `className` (placement only). `label` is the
 * accessible name when the visible text alone does not say it; `title` is the hover text;
 * `describedBy` names what describes it (a hidden hint of what choosing it does).
 */
import type { ReactNode } from "react";
import type { Text } from "./text.js";

export interface RowButtonProps {
  onClick: () => void;
  children: ReactNode;
  label?: Text<"aria">;
  title?: Text<"tooltip">;
  describedBy?: string;
  className?: string;
}

export function RowButton({
  onClick,
  children,
  label,
  title,
  describedBy,
  className,
}: RowButtonProps) {
  return (
    <button
      type="button"
      className={["k-rowbtn", className].filter(Boolean).join(" ")}
      aria-label={label}
      aria-describedby={describedBy}
      title={title}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
