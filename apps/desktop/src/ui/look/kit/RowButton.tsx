/**
 * RowButton: a full-width row in a list that is one button (a recent project, a check that opens
 * its file). It has no look of its own beyond hover, press and focus: the row's content and its
 * padding come from the caller, which also passes `className` (placement only). `label` is the
 * accessible name when the visible text alone does not say it; `title` is the hover text.
 */
import type { ReactNode } from "react";
import type { Text } from "./text.js";

export interface RowButtonProps {
  onClick: () => void;
  children: ReactNode;
  label?: Text<"aria">;
  title?: Text<"tooltip">;
  className?: string;
}

export function RowButton({ onClick, children, label, title, className }: RowButtonProps) {
  return (
    <button
      type="button"
      className={["k-rowbtn", className].filter(Boolean).join(" ")}
      aria-label={label}
      title={title}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
